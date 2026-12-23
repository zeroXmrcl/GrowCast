import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {once} from "node:events";
import {createServer} from "node:http";
import {connect} from "node:net";
import {mkdir, mkdtemp, rm, symlink, writeFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {describe, it} from "node:test";
import {GET} from "../app/api/archives/[archiveId]/export/route.ts";
import {
    _resetArchiveExportGateForTests,
    activeArchiveExportCount,
    exportArchivedGrowZip,
} from "../lib/archive-export.ts";

async function withTempDataDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "growcast-archive-export-"));
    const previous = process.env.GROWCAST_DATA_DIR;
    process.env.GROWCAST_DATA_DIR = dir;
    try {
        return await fn(dir);
    } finally {
        if (previous === undefined) {
            delete process.env.GROWCAST_DATA_DIR;
        } else {
            process.env.GROWCAST_DATA_DIR = previous;
        }
        await rm(dir, {recursive: true, force: true});
    }
}

async function writeArchive(dir: string, archiveId: string, files: Record<string, string | Buffer>): Promise<string> {
    const root = path.join(dir, "archives", archiveId);
    await mkdir(root, {recursive: true});
    await writeFile(
        path.join(root, "grow.json"),
        JSON.stringify({
            archivedAt: "2026-04-20T12:00:00.000Z",
            completion: {harvestedAt: "2026-04-20", yieldGrams: 10, finalNotes: "zip"},
            media: {snapshotCount: 1, hasTimelapse: false, pictureCount: 0, harvestCount: 0},
            grow: {id: "grow-zip", name: "Zip Run", plant: "Mint"},
            pluginArchives: [],
        }),
    );
    for (const [rel, contents] of Object.entries(files)) {
        const dest = path.join(root, rel);
        await mkdir(path.dirname(dest), {recursive: true});
        await writeFile(dest, contents);
    }
    return root;
}

function unzipNamesAndContents(zipPath: string): Record<string, string> {
    const py = spawnSync(
        "python3",
        [
            "-c",
            "import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({n:z.read(n).decode('utf-8','replace') for n in z.namelist()}))",
            zipPath,
        ],
        {encoding: "utf8"},
    );
    assert.equal(py.status, 0, py.stderr);
    return JSON.parse(py.stdout) as Record<string, string>;
}

async function exportParams(archiveId: string) {
    return {params: Promise.resolve({archiveId})};
}

async function readExportOutcome(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<"complete" | "failed"> {
    try {
        for (;;) {
            const {done} = await reader.read();
            if (done) {
                return "complete";
            }
        }
    } catch {
        return "failed";
    }
}

async function startExport(archiveId: string, init?: RequestInit) {
    return GET(
        new Request(`http://127.0.0.1/api/archives/${archiveId}/export`, init),
        await exportParams(archiveId),
    );
}

async function cancelExportBody(body: ReadableStream<Uint8Array> | null | undefined) {
    try {
        await body?.cancel();
    } catch {
        // Interrupted exports error the body, so cancel can reject.
    }
}

function httpTransferEndedNormally(raw: Buffer): boolean {
    const split = raw.indexOf("\r\n\r\n");
    if (split < 0) {
        return false;
    }
    const headers = raw.subarray(0, split).toString("latin1");
    if (!/^HTTP\/1\.[01] 200/m.test(headers) || !/transfer-encoding:\s*chunked/i.test(headers)) {
        return false;
    }
    const body = raw.subarray(split + 4);
    let offset = 0;
    while (offset < body.length) {
        const lineEnd = body.indexOf("\r\n", offset);
        if (lineEnd < 0) {
            return false;
        }
        const size = Number.parseInt(body.subarray(offset, lineEnd).toString("ascii"), 16);
        if (!Number.isFinite(size) || size < 0) {
            return false;
        }
        offset = lineEnd + 2;
        if (size === 0) {
            return true;
        }
        offset += size + 2;
        if (offset > body.length) {
            return false;
        }
    }
    return false;
}

async function assertNextExportStarts(archiveId: string) {
    const next = await startExport(archiveId);
    assert.equal(next.status, 200);
    await cancelExportBody(next.body);
    assert.equal(activeArchiveExportCount(), 0);
}

describe("archive zip export stream", {concurrency: 1}, () => {
    it("streams a zip larger than one read chunk without changing file bytes", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-chunks";
            const payload = Buffer.alloc(200_000, 0x5a);
            await writeArchive(dir, archiveId, {"snapshots/hero.jpg": payload});
            const response = await GET(
                new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                await exportParams(archiveId),
            );
            assert.equal(response.status, 200);
            const reader = response.body?.getReader();
            assert.ok(reader);
            const held: Uint8Array[] = [];
            for (;;) {
                const {done, value} = await reader.read();
                if (done) {
                    break;
                }
                held.push(value);
            }
            const zipPath = path.join(dir, "chunks.zip");
            await writeFile(zipPath, Buffer.concat(held.map((chunk) => Buffer.from(chunk))));
            const unzip = spawnSync("unzip", ["-t", zipPath], {encoding: "utf8"});
            assert.equal(unzip.status, 0, unzip.stderr || unzip.stdout);
            const py = spawnSync(
                "python3",
                [
                    "-c",
                    "import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\ndata=z.read(sys.argv[2])\nprint(len(data), data[:1].hex(), data[-1:].hex(), data.count(bytes([0x5a])))",
                    zipPath,
                    `${archiveId}/snapshots/hero.jpg`,
                ],
                {encoding: "utf8"},
            );
            assert.equal(py.status, 0, py.stderr);
            assert.equal(py.stdout.trim(), "200000 5a 5a 200000");
        });
    });

    it("builds a zip that unzip and zipfile can open with the same names and contents", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-stream";
            await writeArchive(dir, archiveId, {
                "snapshots/hero.jpg": "pic-bytes",
                "notes.txt": "hello-archive",
            });
            const exported = await exportArchivedGrowZip(archiveId);
            assert.equal(exported.ok, true);
            if (!exported.ok) {
                return;
            }
            const zipPath = path.join(dir, "out.zip");
            await writeFile(zipPath, exported.bytes);

            const unzip = spawnSync("unzip", ["-t", zipPath], {encoding: "utf8"});
            assert.equal(unzip.status, 0, unzip.stderr || unzip.stdout);

            const extracted = unzipNamesAndContents(zipPath);
            assert.equal(extracted[`${archiveId}/snapshots/hero.jpg`], "pic-bytes");
            assert.equal(extracted[`${archiveId}/notes.txt`], "hello-archive");
            assert.equal(extracted[`${archiveId}/grow.json`]?.includes("Zip Run"), true);
        });
    });

    it("skips symlinks and paths outside the archive", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-skip";
            const root = await writeArchive(dir, archiveId, {"keep.txt": "keep-me"});
            const outside = path.join(dir, "outside-secret.txt");
            await writeFile(outside, "outside-secret");
            try {
                await symlink(outside, path.join(root, "link-out.txt"));
            } catch {
                return;
            }
            const exported = await exportArchivedGrowZip(archiveId);
            assert.equal(exported.ok, true);
            if (!exported.ok) {
                return;
            }
            const zipPath = path.join(dir, "skip.zip");
            await writeFile(zipPath, exported.bytes);
            const extracted = unzipNamesAndContents(zipPath);
            assert.equal(extracted[`${archiveId}/keep.txt`], "keep-me");
            assert.equal(extracted[`${archiveId}/link-out.txt`], undefined);
            assert.equal(Object.values(extracted).includes("outside-secret"), false);
        });
    });

    it("does not hang when a listed file disappears during export", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-gone";
            const root = await writeArchive(dir, archiveId, {"gone.txt": "soon-gone", "stay.txt": "stay"});
            const pending = exportArchivedGrowZip(archiveId);
            await rm(path.join(root, "gone.txt"), {force: true});
            const finished = await Promise.race([
                pending.then(() => "done", () => "done"),
                new Promise<string>((resolve) => setTimeout(() => resolve("hung"), 2000)),
            ]);
            assert.equal(finished, "done");
        });
    });

    it("allows three exports at a time by default and returns 429 with Retry-After", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-limit";
            await writeArchive(dir, archiveId, {"a.txt": "a"});
            const opened: Response[] = [];
            try {
                for (let index = 0; index < 3; index += 1) {
                    const response = await GET(
                        new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                        await exportParams(archiveId),
                    );
                    opened.push(response);
                    assert.equal(response.status, 200);
                }
                const busy = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                opened.push(busy);
                assert.equal(busy.status, 429);
                assert.equal(busy.headers.get("retry-after"), "5");
            } finally {
                await Promise.all(opened.map((response) => cancelExportBody(response.body)));
            }
        });
    });

    it("releases the export slot when the client disconnects", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-abort";
            await writeArchive(dir, archiveId, {"a.txt": "a"});
            const previousConcurrency = process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
            process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = "1";
            const abort = new AbortController();
            try {
                const first = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`, {signal: abort.signal}),
                    await exportParams(archiveId),
                );
                assert.equal(first.status, 200);
                const held = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                try {
                    assert.equal(held.status, 429);
                } finally {
                    await cancelExportBody(held.body);
                }
                abort.abort();
                await cancelExportBody(first.body);
                const second = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                assert.equal(second.status, 200);
                await cancelExportBody(second.body);
            } finally {
                if (previousConcurrency === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = previousConcurrency;
                }
            }
        });
    });

    it("releases the export slot when a client reads too slowly", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-slow";
            await writeArchive(dir, archiveId, {"a.txt": "a"});
            const previous = process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS;
            const previousConcurrency = process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
            process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS = "40";
            process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = "1";
            try {
                const first = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                assert.equal(first.status, 200);
                const held = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                try {
                    assert.equal(held.status, 429);
                } finally {
                    await cancelExportBody(held.body);
                }
                await new Promise((resolve) => setTimeout(resolve, 80));
                const second = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                assert.equal(second.status, 200);
                await cancelExportBody(first.body);
                await cancelExportBody(second.body);
            } finally {
                if (previous === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS = previous;
                }
                if (previousConcurrency === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = previousConcurrency;
                }
            }
        });
    });

    it("releases an export slot when the client stops reading", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-idle";
            await writeArchive(dir, archiveId, {"a.txt": "a", "b.txt": Buffer.alloc(80_000, 0x62)});
            const previousIdle = process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS;
            const previousConcurrency = process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
            process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS = "60";
            process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = "1";
            _resetArchiveExportGateForTests();
            const opened: Response[] = [];
            try {
                const first = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                opened.push(first);
                assert.equal(first.status, 200);
                const held = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                opened.push(held);
                assert.equal(held.status, 429);
                await new Promise((resolve) => setTimeout(resolve, 150));
                const second = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                opened.push(second);
                assert.equal(second.status, 200);
            } finally {
                await Promise.all(opened.map((response) => cancelExportBody(response.body)));
                if (previousIdle === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS = previousIdle;
                }
                if (previousConcurrency === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = previousConcurrency;
                }
                _resetArchiveExportGateForTests();
            }
        });
    });

    it("lets a slow export client finish", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-slow-read";
            await writeArchive(dir, archiveId, {"payload.bin": Buffer.alloc(180_000, 0x63)});
            const previousIdle = process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS;
            process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS = "80";
            _resetArchiveExportGateForTests();
            try {
                const response = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                    await exportParams(archiveId),
                );
                assert.equal(response.status, 200);
                const reader = response.body?.getReader();
                assert.ok(reader);
                const held: Uint8Array[] = [];
                const started = Date.now();
                for (;;) {
                    const {done, value} = await reader.read();
                    if (done) {
                        break;
                    }
                    held.push(value);
                    await new Promise((resolve) => setTimeout(resolve, 30));
                }
                assert.ok(Date.now() - started > 80);
                assert.ok(held.length > 1);
                const zipPath = path.join(dir, "slow-read.zip");
                await writeFile(zipPath, Buffer.concat(held.map((chunk) => Buffer.from(chunk))));
                const unzip = spawnSync("unzip", ["-t", zipPath], {encoding: "utf8"});
                assert.equal(unzip.status, 0, unzip.stderr || unzip.stdout);
            } finally {
                if (previousIdle === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS = previousIdle;
                }
                _resetArchiveExportGateForTests();
            }
        });
    });

    it("allows exports from different client addresses at the same time", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-ip";
            await writeArchive(dir, archiveId, {"a.txt": "a"});
            const previousTrust = process.env.GROWCAST_TRUST_PROXY;
            const previousConcurrency = process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
            process.env.GROWCAST_TRUST_PROXY = "1";
            delete process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
            _resetArchiveExportGateForTests();
            const opened: Response[] = [];
            try {
                const first = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`, {
                        headers: {"cf-connecting-ip": "203.0.113.10"},
                    }),
                    await exportParams(archiveId),
                );
                opened.push(first);
                const other = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`, {
                        headers: {"cf-connecting-ip": "203.0.113.11"},
                    }),
                    await exportParams(archiveId),
                );
                opened.push(other);
                assert.equal(first.status, 200);
                assert.equal(other.status, 200);
                const again = await GET(
                    new Request(`http://127.0.0.1/api/archives/${archiveId}/export`, {
                        headers: {"cf-connecting-ip": "203.0.113.10"},
                    }),
                    await exportParams(archiveId),
                );
                opened.push(again);
                assert.equal(again.status, 429);
                assert.equal(again.headers.get("retry-after"), "5");
            } finally {
                await Promise.all(opened.map((response) => cancelExportBody(response.body)));
                if (previousTrust === undefined) {
                    delete process.env.GROWCAST_TRUST_PROXY;
                } else {
                    process.env.GROWCAST_TRUST_PROXY = previousTrust;
                }
                if (previousConcurrency === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = previousConcurrency;
                }
                _resetArchiveExportGateForTests();
            }
        });
    });

    it("does not keep an export slot for an already aborted request", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-preabort";
            await writeArchive(dir, archiveId, {"a.txt": "a"});
            _resetArchiveExportGateForTests();
            const abort = new AbortController();
            abort.abort();
            const response = await GET(
                new Request(`http://127.0.0.1/api/archives/${archiveId}/export`, {signal: abort.signal}),
                await exportParams(archiveId),
            );
            await cancelExportBody(response.body);
            assert.equal(activeArchiveExportCount(), 0);
            const next = await GET(
                new Request(`http://127.0.0.1/api/archives/${archiveId}/export`),
                await exportParams(archiveId),
            );
            assert.equal(next.status, 200);
            await cancelExportBody(next.body);
            _resetArchiveExportGateForTests();
        });
    });

    it("ends a complete export normally with a valid zip", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-complete";
            await writeArchive(dir, archiveId, {"notes.txt": "complete-export"});
            _resetArchiveExportGateForTests();
            const response = await startExport(archiveId);
            assert.equal(response.status, 200);
            const reader = response.body?.getReader();
            assert.ok(reader);
            const held: Uint8Array[] = [];
            for (;;) {
                const {done, value} = await reader.read();
                if (done) {
                    break;
                }
                held.push(value);
            }
            const zipPath = path.join(dir, "complete.zip");
            await writeFile(zipPath, Buffer.concat(held.map((chunk) => Buffer.from(chunk))));
            const unzip = spawnSync("unzip", ["-t", zipPath], {encoding: "utf8"});
            assert.equal(unzip.status, 0, unzip.stderr || unzip.stdout);
            assert.equal(activeArchiveExportCount(), 0);
        });
    });

    it("fails the export read after the idle limit", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-idle-fail";
            await writeArchive(dir, archiveId, {"payload.bin": Buffer.alloc(180_000, 0x64)});
            const previousIdle = process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS;
            const previousConcurrency = process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
            process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS = "60";
            process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = "1";
            _resetArchiveExportGateForTests();
            try {
                const response = await startExport(archiveId);
                assert.equal(response.status, 200);
                const reader = response.body?.getReader();
                assert.ok(reader);
                await new Promise((resolve) => setTimeout(resolve, 150));
                const outcome = await readExportOutcome(reader);
                assert.equal(outcome, "failed");
                await assertNextExportStarts(archiveId);
            } finally {
                if (previousIdle === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS = previousIdle;
                }
                if (previousConcurrency === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = previousConcurrency;
                }
                _resetArchiveExportGateForTests();
            }
        });
    });

    it("fails the export read after the total time limit", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-timeout-fail";
            await writeArchive(dir, archiveId, {"payload.bin": Buffer.alloc(180_000, 0x65)});
            const previousTimeout = process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS;
            const previousIdle = process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS;
            const previousConcurrency = process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
            process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS = "40";
            process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS = "5000";
            process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = "1";
            _resetArchiveExportGateForTests();
            try {
                const response = await startExport(archiveId);
                assert.equal(response.status, 200);
                const reader = response.body?.getReader();
                assert.ok(reader);
                const first = await reader.read();
                assert.equal(first.done, false);
                await new Promise((resolve) => setTimeout(resolve, 80));
                const outcome = await readExportOutcome(reader);
                assert.equal(outcome, "failed");
                await assertNextExportStarts(archiveId);
            } finally {
                if (previousTimeout === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_TIMEOUT_MS = previousTimeout;
                }
                if (previousIdle === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS = previousIdle;
                }
                if (previousConcurrency === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = previousConcurrency;
                }
                _resetArchiveExportGateForTests();
            }
        });
    });

    it("does not end an aborted export as complete", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-abort-fail";
            await writeArchive(dir, archiveId, {"payload.bin": Buffer.alloc(180_000, 0x66)});
            const previousConcurrency = process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
            process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = "1";
            _resetArchiveExportGateForTests();
            const abort = new AbortController();
            try {
                const response = await startExport(archiveId, {signal: abort.signal});
                assert.equal(response.status, 200);
                const reader = response.body?.getReader();
                assert.ok(reader);
                const first = await reader.read();
                assert.equal(first.done, false);
                abort.abort();
                const outcome = await readExportOutcome(reader);
                assert.notEqual(outcome, "complete");
                await assertNextExportStarts(archiveId);
            } finally {
                if (previousConcurrency === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = previousConcurrency;
                }
                _resetArchiveExportGateForTests();
            }
        });
    });

    it("fails an HTTP export that pauses past the idle limit", async () => {
        await withTempDataDir(async (dir) => {
            const archiveId = "2026-04-20-zip-idle-http";
            await writeArchive(dir, archiveId, {"payload.bin": Buffer.alloc(8_000_000, 0x67)});
            const previousIdle = process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS;
            const previousConcurrency = process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
            process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS = "80";
            process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = "1";
            _resetArchiveExportGateForTests();
            const server = createServer(async (req, res) => {
                const host = req.headers.host ?? "127.0.0.1";
                const response = await GET(
                    new Request(`http://${host}${req.url ?? "/"}`),
                    await exportParams(archiveId),
                );
                res.statusCode = response.status;
                response.headers.forEach((value, key) => {
                    res.setHeader(key, value);
                });
                if (!response.body) {
                    res.end();
                    return;
                }
                const reader = response.body.getReader();
                try {
                    for (;;) {
                        const {done, value} = await reader.read();
                        if (done) {
                            break;
                        }
                        if (!res.write(Buffer.from(value))) {
                            await once(res, "drain");
                        }
                    }
                    res.end();
                } catch {
                    res.destroy();
                }
            });
            try {
                server.listen(0, "127.0.0.1");
                await once(server, "listening");
                const address = server.address();
                assert.ok(address && typeof address === "object");
                const socket = connect({port: address.port, host: "127.0.0.1"});
                const chunks: Buffer[] = [];
                let socketFailed = false;
                let holdReads = true;
                socket.on("data", (chunk) => {
                    chunks.push(Buffer.from(chunk));
                    if (holdReads) {
                        socket.pause();
                    }
                });
                socket.on("error", () => {
                    socketFailed = true;
                });
                await once(socket, "connect");
                socket.write(
                    `GET /api/archives/${archiveId}/export HTTP/1.1\r\nHost: 127.0.0.1:${address.port}\r\nConnection: close\r\n\r\n`,
                );
                await Promise.race([
                    once(socket, "data"),
                    once(socket, "error").then(() => {
                        throw new Error("export socket failed");
                    }),
                    new Promise((_, reject) => setTimeout(() => reject(new Error("export socket timed out")), 2000)),
                ]);
                const initial = Buffer.concat(chunks);
                assert.match(initial.subarray(0, 16).toString("utf8"), /^HTTP\/1\.[01] 200/);
                await new Promise((resolve) => setTimeout(resolve, 200));
                holdReads = false;
                socket.resume();
                if (!socket.closed) {
                    let timer: ReturnType<typeof setTimeout> | undefined;
                    await Promise.race([
                        once(socket, "close"),
                        once(socket, "error").catch(() => undefined),
                        new Promise((resolve) => {
                            timer = setTimeout(resolve, 5000);
                        }),
                    ]);
                    clearTimeout(timer);
                }
                socket.destroy();
                const outcome = !socketFailed && httpTransferEndedNormally(Buffer.concat(chunks)) ? "complete" : "failed";
                assert.equal(outcome, "failed");
                await assertNextExportStarts(archiveId);
            } finally {
                server.closeAllConnections();
                server.close();
                await once(server, "close").catch(() => undefined);
                if (previousIdle === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_IDLE_MS = previousIdle;
                }
                if (previousConcurrency === undefined) {
                    delete process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY;
                } else {
                    process.env.GROWCAST_ARCHIVE_EXPORT_CONCURRENCY = previousConcurrency;
                }
                _resetArchiveExportGateForTests();
            }
        });
    });
});
