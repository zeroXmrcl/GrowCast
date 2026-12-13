import {readFile, stat} from "node:fs/promises";
import path from "node:path";
import {archivesDir, getArchivedGrow, isValidArchiveId} from "@/lib/archives";
import {pluginIdMatchesParam} from "@/lib/plugins/ids";

export {archivePluginFilePublicUrl} from "@/lib/archive-plugin-file-url";

const ALLOWED_EXT = new Set([".json", ".jsonl"]);
const MAX_BYTES = 32 * 1024 * 1024;

export async function readArchivePluginFile(
    archiveId: string,
    pluginParam: string,
    relativePath: string,
): Promise<{ok: true; bytes: Buffer; contentType: string} | {ok: false; status: 400 | 404}> {
    if (!isValidArchiveId(archiveId) || relativePath.includes("..") || relativePath.includes("\\")) {
        return {ok: false, status: 400};
    }
    const archive = await getArchivedGrow(archiveId);
    if (!archive) {
        return {ok: false, status: 404};
    }
    const section = archive.pluginArchives.find((item) => pluginIdMatchesParam(item.pluginId, pluginParam));
    if (!section) {
        return {ok: false, status: 404};
    }
    const pluginId = section.pluginId;
    const prefix = `plugins/${pluginId}/`;
    const normalized = relativePath.replace(/^\/+/, "").split(path.sep).join("/");
    const archiveRelative = normalized.startsWith(prefix) ? normalized : `${prefix}${normalized}`;
    const listed = section.files.some((file) => file === archiveRelative || file === normalized);
    if (!listed) {
        return {ok: false, status: 404};
    }
    const ext = path.posix.extname(archiveRelative).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
        return {ok: false, status: 404};
    }
    const abs = path.resolve(archivesDir(), archiveId, archiveRelative);
    const root = path.resolve(archivesDir(), archiveId, "plugins", pluginId);
    if (abs !== root && !abs.startsWith(`${root}${path.sep}`)) {
        return {ok: false, status: 400};
    }
    try {
        const info = await stat(abs);
        if (!info.isFile() || info.size > MAX_BYTES) {
            return {ok: false, status: 404};
        }
        const bytes = await readFile(abs);
        return {
            ok: true,
            bytes,
            contentType: ext === ".jsonl" ? "application/jsonl; charset=utf-8" : "application/json; charset=utf-8",
        };
    } catch {
        return {ok: false, status: 404};
    }
}
