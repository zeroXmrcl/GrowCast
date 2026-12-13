import {exportArchivedGrowZip} from "@/lib/archive-export";
import {isValidArchiveId} from "@/lib/archives";
import {logHttpPathTraversalBlocked, withRequestLog} from "@/lib/logging";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(
    request: Request,
    context: {params: Promise<{archiveId: string}>},
) {
    return withRequestLog(request, "/api/archives/:archiveId/export", async () => {
        const {archiveId} = await context.params;
        if (!isValidArchiveId(archiveId)) {
            logHttpPathTraversalBlocked({reason: "invalid_archive_path"});
            return new Response("Not found", {status: 404, headers: {"Cache-Control": "no-store"}});
        }
        const result = await exportArchivedGrowZip(archiveId);
        if (!result.ok) {
            return new Response("Not found", {
                status: result.error === "not_found" ? 404 : 500,
                headers: {"Cache-Control": "no-store"},
            });
        }
        return new Response(new Uint8Array(result.bytes), {
            status: 200,
            headers: {
                "Content-Type": "application/zip",
                "Content-Disposition": `attachment; filename="${result.filename}"`,
                "Cache-Control": "no-store",
            },
        });
    });
}
