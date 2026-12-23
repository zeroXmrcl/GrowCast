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
    let interrupted = false;
    let interruptError: Error | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const onAbort = () => {
        interrupt("aborted");
    };
    const cleanup = () => {
        if (released) {
            return;
        }
        released = true;
        clearTimeout(timer);
        clearTimeout(idleTimer);
        request.signal.removeEventListener("abort", onAbort);
        releaseArchiveExport(ip);
    };
    const failController = (error: unknown) => {
        if (!controller) {
            return;
        }
        try {
            controller.error(error);
        } catch {
            /* stream already closed or cancelled */
        }
    };
    const interrupt = (reason: string) => {
        if (released || interrupted) {
            return;
        }
        interrupted = true;
        interruptError = new Error(reason);
        cleanup();
        void reader.cancel(reason).catch(() => undefined);
        failController(interruptError);
    };
    const armIdle = () => {
        if (released || interrupted) {
            return;
        }
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            interrupt("idle");
        }, idleMs);
    };
    return new ReadableStream<Uint8Array>({
        start(streamController) {
            controller = streamController;
            timer = setTimeout(() => {
                interrupt("timeout");
            }, timeoutMs);
            armIdle();
            if (request.signal.aborted) {
                onAbort();
            } else {
                request.signal.addEventListener("abort", onAbort, {once: true});
            }
        },
        async pull(streamController) {
            clearTimeout(idleTimer);
            try {
                const {done, value} = await reader.read();
                if (interrupted) {
                    failController(interruptError ?? new Error("aborted"));
                    return;
                }
                if (done) {
                    cleanup();
                    streamController.close();
                    return;
                }
                streamController.enqueue(value);
                armIdle();
            } catch (error) {
                if (interrupted) {
                    failController(interruptError ?? error);
                    return;
                }
                cleanup();
                streamController.error(error);
            }
        },
        async cancel() {
            try {
                await reader.cancel();
            } finally {
                cleanup();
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
