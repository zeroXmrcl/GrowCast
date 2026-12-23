import {
    archiveExportIdleMs,
    archiveExportRetryAfterSeconds,
    archiveExportTimeoutMs,
    openArchivedGrowZipStream,
    releaseArchiveExport,
    tryAcquireArchiveExport,
} from "@/lib/archive-export";
import {getArchivedGrow, isValidArchiveId} from "@/lib/archives";
import {logHttpPathTraversalBlocked, withRequestLog} from "@/lib/logging";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function busyResponse(): Response {
    return new Response("Too Many Requests", {
        status: 429,
        headers: {
            "Cache-Control": "no-store",
            "Retry-After": String(archiveExportRetryAfterSeconds()),
        },
    });
}

function attachExportLifecycle(
    source: ReadableStream<Uint8Array>,
    request: Request,
    timeoutMs: number,
    idleMs: number,
    ip?: string,
): ReadableStream<Uint8Array> {
    const reader = source.getReader();
    let released = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
        if (released) {
            return;
        }
        released = true;
        clearTimeout(timer);
        clearTimeout(idleTimer);
        releaseArchiveExport(ip);
    };
    const armIdle = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            void reader.cancel("idle").finally(finish);
        }, idleMs);
    };
    const timer = setTimeout(() => {
        void reader.cancel("timeout").finally(finish);
    }, timeoutMs);
    armIdle();
    const onAbort = () => {
        void reader.cancel("aborted").finally(finish);
    };
    if (request.signal.aborted) {
        onAbort();
    } else {
        request.signal.addEventListener("abort", onAbort, {once: true});
    }
    return new ReadableStream<Uint8Array>({
        async pull(controller) {
            clearTimeout(idleTimer);
            try {
                const {done, value} = await reader.read();
                if (done) {
                    finish();
                    controller.close();
                    return;
                }
                controller.enqueue(value);
                armIdle();
            } catch (error) {
                finish();
                controller.error(error);
            }
        },
        async cancel() {
            try {
                await reader.cancel();
            } finally {
                finish();
            }
        },
    });
}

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
        if (!(await getArchivedGrow(archiveId))) {
            return new Response("Not found", {status: 404, headers: {"Cache-Control": "no-store"}});
        }
        const slot = tryAcquireArchiveExport(request);
        if (!slot.ok) {
            return busyResponse();
        }
        let handedOff = false;
        try {
            const result = await openArchivedGrowZipStream(archiveId, {signal: request.signal});
            if (!result.ok) {
                return new Response("Not found", {
                    status: result.error === "not_found" ? 404 : 500,
                    headers: {"Cache-Control": "no-store"},
                });
            }
            const stream = attachExportLifecycle(
                result.stream,
                request,
                archiveExportTimeoutMs(),
                archiveExportIdleMs(),
                slot.ip,
            );
            handedOff = true;
            return new Response(stream, {
                status: 200,
                headers: {
                    "Content-Type": "application/zip",
                    "Content-Disposition": `attachment; filename="${result.filename}"`,
                    "Cache-Control": "no-store",
                },
            });
        } finally {
            if (!handedOff) {
                releaseArchiveExport(slot.ip);
            }
        }
    });
}
