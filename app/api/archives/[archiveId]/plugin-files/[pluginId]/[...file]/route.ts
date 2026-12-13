import {readArchivePluginFile} from "@/lib/archive-plugin-files";
import {isValidArchiveId} from "@/lib/archives";
import {logHttpPathTraversalBlocked, withRequestLog} from "@/lib/logging";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(
    request: Request,
    context: {params: Promise<{archiveId: string; pluginId: string; file: string[]}>},
) {
    return withRequestLog(request, "/api/archives/:archiveId/plugin-files/:pluginId/*file", async () => {
        const {archiveId, pluginId, file} = await context.params;
        const relative = (file ?? []).join("/");
        if (!isValidArchiveId(archiveId) || !pluginId || pluginId.includes("..") || pluginId.includes("/")) {
            logHttpPathTraversalBlocked({reason: "invalid_archive_path"});
            return new Response("Not found", {status: 404, headers: {"Cache-Control": "no-store"}});
        }
        const result = await readArchivePluginFile(archiveId, pluginId, relative);
        if (!result.ok) {
            if (result.status === 400) {
                logHttpPathTraversalBlocked({reason: "invalid_filename"});
            }
            return new Response(result.status === 400 ? "Bad request" : "Not found", {
                status: result.status,
                headers: {"Cache-Control": "no-store"},
            });
        }
        return new Response(new Uint8Array(result.bytes), {
            status: 200,
            headers: {
                "Content-Type": result.contentType,
                "Cache-Control": "public, max-age=3600",
            },
        });
    });
}
