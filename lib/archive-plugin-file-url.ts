import {isPluginId} from "@/lib/plugins/ids";

const ARCHIVE_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;

export function archivePluginFilePublicUrl(
    archiveId: string,
    pluginId: string,
    relativePath: string,
): string | null {
    const file = relativePath.trim().replace(/^\/+/, "").split("\\").join("/");
    if (!ARCHIVE_ID.test(archiveId) || !isPluginId(pluginId) || !file || file.includes("..")) {
        return null;
    }
    const prefix = `plugins/${pluginId}/`;
    const rest = file.startsWith(prefix) ? file.slice(prefix.length) : file;
    if (!rest || rest.includes("..")) {
        return null;
    }
    return `/api/archives/${encodeURIComponent(archiveId)}/plugin-files/${encodeURIComponent(pluginId)}/${rest
        .split("/")
        .map((part) => encodeURIComponent(part))
        .join("/")}`;
}
