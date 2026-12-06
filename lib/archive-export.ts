import {readdir, readFile, stat} from "node:fs/promises";
import path from "node:path";
import {archivesDir, getArchivedGrow, isValidArchiveId} from "@/lib/archives";
import {buildZipStore} from "@/lib/zip-store";

const SKIP_DIR_PREFIX = ".";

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

export type ArchiveExportResult =
    | {ok: true; filename: string; bytes: Buffer}
    | {ok: false; error: "not_found" | "export_failed"};

export async function exportArchivedGrowZip(archiveId: string): Promise<ArchiveExportResult> {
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
        const entries = await Promise.all(
            relativePaths.map(async (rel) => ({
                name: `${archiveId}/${rel}`,
                data: await readFile(path.join(root, rel)),
            })),
        );
        return {
            ok: true,
            filename: `${archiveId}.zip`,
            bytes: buildZipStore(entries),
        };
    } catch {
        return {ok: false, error: "export_failed"};
    }
}
