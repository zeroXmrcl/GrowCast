import {constants} from "node:fs";
import {lstat, open, readdir, stat} from "node:fs/promises";
import path from "node:path";
import {crc32} from "node:zlib";
import {archivesDir, getArchivedGrow, isValidArchiveId} from "@/lib/archives";
import {extractClientIp} from "@/lib/request-trust";
import {
    zipStoreCentralHeader,
    zipStoreDosDateTime,
    zipStoreEnd,
    zipStoreLocalHeader,
    zipStoreName,
} from "@/lib/zip-store";

const SKIP_DIR_PREFIX = ".";
const READ_CHUNK_BYTES = 64 * 1024;
const DEFAULT_EXPORT_CONCURRENCY = 3;
const DEFAULT_EXPORT_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_EXPORT_IDLE_MS = 30_000;
const EXPORT_RETRY_AFTER_SECONDS = 5;
const EXPORT_MAX_PER_IP = 1;

const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

let activeExports = 0;
const activeByIp = new Map<string, number>();

function readPositiveInt(raw: string | undefined, fallback: number): number {
    if (raw == null || raw.trim() === "") {
        return fallback;
    }
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1) {
        return fallback;
    }
    return value;
}

export function archiveExportConcurrency(env: NodeJS.ProcessEnv = process.env): number {
    return readPositiveInt(env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY, DEFAULT_EXPORT_CONCURRENCY);
}

export function archiveExportTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
    return readPositiveInt(env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS, DEFAULT_EXPORT_TIMEOUT_MS);
}

export function archiveExportIdleMs(env: NodeJS.ProcessEnv = process.env): number {
    return readPositiveInt(env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS, DEFAULT_EXPORT_IDLE_MS);
}

export function archiveExportRetryAfterSeconds(): number {
    return EXPORT_RETRY_AFTER_SECONDS;
}

export function tryAcquireArchiveExport(
    request?: Request,
    env: NodeJS.ProcessEnv = process.env,
): {ok: true; ip?: string} | {ok: false} {
    if (activeExports >= archiveExportConcurrency(env)) {
        return {ok: false};
    }
    const ip = request ? extractClientIp(request.headers, env) : undefined;
    if (ip && (activeByIp.get(ip) ?? 0) >= EXPORT_MAX_PER_IP) {
        return {ok: false};
    }
    activeExports += 1;
    if (ip) {
        activeByIp.set(ip, (activeByIp.get(ip) ?? 0) + 1);
    }
    return {ok: true, ip};
}

export function releaseArchiveExport(ip?: string): void {
    if (activeExports > 0) {
        activeExports -= 1;
    }
    if (!ip) {
        return;
    }
    const current = activeByIp.get(ip) ?? 0;
    if (current <= 1) {
        activeByIp.delete(ip);
        return;
    }
    activeByIp.set(ip, current - 1);
}

export function activeArchiveExportCount(): number {
    return activeExports;
}

export function _resetArchiveExportGateForTests(): void {
    activeExports = 0;
    activeByIp.clear();
}

function isNotFound(error: unknown): boolean {
    return Boolean(error && typeof error === "object" && "code" in error && (error as {code?: string}).code === "ENOENT");
}

function isSkippedOpen(error: unknown): boolean {
    if (!error || typeof error !== "object" || !("code" in error)) {
        return false;
    }
    const code = (error as {code?: string}).code;
    return code === "ENOENT" || code === "ELOOP" || code === "EPERM" || code === "EACCES" || code === "ENXIO";
}

function containedArchivePath(root: string, relative: string): string | null {
    if (!relative || relative.includes("\0")) {
        return null;
    }
    const normalized = relative.replace(/\\/g, "/");
    if (normalized.startsWith("/") || normalized.split("/").includes("..")) {
        return null;
    }
    const resolvedRoot = path.resolve(root);
    const candidate = path.resolve(resolvedRoot, normalized);
    const rel = path.relative(resolvedRoot, candidate);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
        return null;
    }
    return candidate;
}

async function listArchiveFiles(root: string, relative = ""): Promise<string[]> {
    const dir = relative ? path.join(root, relative) : root;
    let entries;
    try {
        entries = await readdir(dir, {withFileTypes: true});
    } catch {
        return [];
    }
    const files: string[] = [];
    for (const entry of entries) {
        if (entry.name.startsWith(SKIP_DIR_PREFIX)) {
            continue;
        }
        const child = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isSymbolicLink()) {
            continue;
        }
        if (entry.isDirectory()) {
            files.push(...await listArchiveFiles(root, child));
            continue;
        }
        if (entry.isFile()) {
            files.push(child);
        }
    }
    return files;
}

type HashedFile = {
    name: string;
    absPath: string;
    crc: number;
    size: number;
};

async function hashArchiveFile(absPath: string, signal?: AbortSignal): Promise<{crc: number; size: number} | null> {
    let handle;
    try {
        const listed = await lstat(absPath);
        if (listed.isSymbolicLink() || !listed.isFile()) {
            return null;
        }
        handle = await open(absPath, OPEN_FLAGS);
        const info = await handle.stat();
        if (!info.isFile()) {
            return null;
        }
        const buf = Buffer.alloc(READ_CHUNK_BYTES);
        let crc = 0;
        let size = 0;
        for (;;) {
            if (signal?.aborted) {
                throw new Error("export aborted");
            }
            const {bytesRead} = await handle.read(buf, 0, buf.length, null);
            if (bytesRead === 0) {
                break;
            }
            crc = crc32(buf.subarray(0, bytesRead), crc);
            size += bytesRead;
        }
        return {crc: crc >>> 0, size};
    } catch (error) {
        if (isSkippedOpen(error) || isNotFound(error)) {
            return null;
        }
        throw error;
    } finally {
        await handle?.close().catch(() => undefined);
    }
}

async function* readArchiveFileChunks(
    absPath: string,
    expectedSize: number,
    signal?: AbortSignal,
): AsyncGenerator<Uint8Array> {
    let handle;
    try {
        handle = await open(absPath, OPEN_FLAGS);
        const info = await handle.stat();
        if (!info.isFile()) {
            throw new Error("archive file changed");
        }
        const buf = Buffer.alloc(READ_CHUNK_BYTES);
        let size = 0;
        for (;;) {
            if (signal?.aborted) {
                throw new Error("export aborted");
            }
            const {bytesRead} = await handle.read(buf, 0, buf.length, null);
            if (bytesRead === 0) {
                break;
            }
            size += bytesRead;
            if (size > expectedSize) {
                throw new Error("archive file changed");
            }
            yield Buffer.from(buf.subarray(0, bytesRead));
        }
        if (size !== expectedSize) {
            throw new Error("archive file changed");
        }
    } finally {
        await handle?.close().catch(() => undefined);
    }
}

async function collectHashedFiles(
    root: string,
    archiveId: string,
    relativePaths: string[],
    signal?: AbortSignal,
): Promise<HashedFile[]> {
    const files: HashedFile[] = [];
    for (const rel of relativePaths) {
        if (signal?.aborted) {
            throw new Error("export aborted");
        }
        const absPath = containedArchivePath(root, rel);
        if (!absPath) {
            continue;
        }
        const hashed = await hashArchiveFile(absPath, signal);
        if (!hashed) {
            continue;
        }
        files.push({
            name: `${archiveId}/${rel}`,
            absPath,
            crc: hashed.crc,
            size: hashed.size,
        });
    }
    return files;
}

function zipByteStream(files: HashedFile[], signal?: AbortSignal): ReadableStream<Uint8Array> {
    const {time, date} = zipStoreDosDateTime();
    const iterator = (async function* () {
        const centrals: Buffer[] = [];
        let offset = 0;
        for (const file of files) {
            if (signal?.aborted) {
                throw new Error("export aborted");
            }
            const name = zipStoreName(file.name);
            const local = zipStoreLocalHeader(name, file.crc, file.size, time, date);
            yield local;
            try {
                for await (const chunk of readArchiveFileChunks(file.absPath, file.size, signal)) {
                    yield chunk;
                }
            } catch (error) {
                if (isNotFound(error) || isSkippedOpen(error)) {
                    throw new Error("archive file changed");
                }
                throw error;
            }
            centrals.push(zipStoreCentralHeader(name, file.crc, file.size, offset, time, date));
            offset += local.length + file.size;
        }
        const centralDir = Buffer.concat(centrals);
        yield centralDir;
        yield zipStoreEnd(files.length, centralDir.length, offset);
    })();

    return new ReadableStream<Uint8Array>({
        async pull(controller) {
            try {
                const next = await iterator.next();
                if (next.done) {
                    controller.close();
                    return;
                }
                controller.enqueue(next.value);
            } catch (error) {
                controller.error(error);
            }
        },
        async cancel() {
            await iterator.return?.(undefined);
        },
    });
}

export type ArchiveExportStreamResult =
    | {ok: true; filename: string; stream: ReadableStream<Uint8Array>}
    | {ok: false; error: "not_found" | "export_failed"};

export async function openArchivedGrowZipStream(
    archiveId: string,
    options: {signal?: AbortSignal} = {},
): Promise<ArchiveExportStreamResult> {
    if (!isValidArchiveId(archiveId)) {
        return {ok: false, error: "not_found"};
    }
    const archive = await getArchivedGrow(archiveId);
    if (!archive) {
        return {ok: false, error: "not_found"};
    }
    const root = path.join(archivesDir(), archiveId);
    try {
        const info = await stat(root);
        if (!info.isDirectory()) {
            return {ok: false, error: "not_found"};
        }
        const relativePaths = await listArchiveFiles(root);
        const files = await collectHashedFiles(root, archiveId, relativePaths, options.signal);
        return {
            ok: true,
            filename: `${archiveId}.zip`,
            stream: zipByteStream(files, options.signal),
        };
    } catch {
        return {ok: false, error: "export_failed"};
    }
}

export async function readArchivedGrowZipBytes(archiveId: string): Promise<
    | {ok: true; filename: string; bytes: Buffer}
    | {ok: false; error: "not_found" | "export_failed"}
> {
    const opened = await openArchivedGrowZipStream(archiveId);
    if (!opened.ok) {
        return opened;
    }
    const reader = opened.stream.getReader();
    const chunks: Buffer[] = [];
    for (;;) {
        const {done, value} = await reader.read();
        if (done) {
            break;
        }
        chunks.push(Buffer.from(value));
    }
    return {ok: true, filename: opened.filename, bytes: Buffer.concat(chunks)};
}

export async function exportArchivedGrowZip(archiveId: string): Promise<
    | {ok: true; filename: string; bytes: Buffer}
    | {ok: false; error: "not_found" | "export_failed"}
> {
    return readArchivedGrowZipBytes(archiveId);
}
