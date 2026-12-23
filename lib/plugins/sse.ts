import {stripPublicPluginLive} from "@/lib/archive-fields.mjs";
import {extractClientIp} from "@/lib/request-trust";
import {readPluginLive} from "@/lib/plugins/store";
import {PLUGIN_HEARTBEAT_MS, type PluginLiveState} from "@/lib/plugins/types";

type Subscriber = (state: PluginLiveState) => void;

const hubs = new Map<string, Set<Subscriber>>();
const DEFAULT_SSE_MAX_CONNECTIONS = 200;
const DEFAULT_SSE_MAX_PER_IP = 10;
const SSE_RETRY_AFTER_SECONDS = 5;

let openConnections = 0;
const openByIp = new Map<string, number>();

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

export function pluginLiveSseMaxConnections(env: NodeJS.ProcessEnv = process.env): number {
    return readPositiveInt(env.GROWCAST_SSE_MAX_CONNECTIONS, DEFAULT_SSE_MAX_CONNECTIONS);
}

export function pluginLiveSseMaxPerIp(env: NodeJS.ProcessEnv = process.env): number {
    return readPositiveInt(env.GROWCAST_SSE_MAX_PER_IP, DEFAULT_SSE_MAX_PER_IP);
}

export function pluginLiveSseOpenCount(): number {
    return openConnections;
}

export function _resetPluginLiveSseLimitsForTests(): void {
    openConnections = 0;
    openByIp.clear();
}

function busyResponse(status: 429 | 503): Response {
    return new Response(status === 429 ? "Too Many Requests" : "Service Unavailable", {
        status,
        headers: {
            "Cache-Control": "no-store",
            "Retry-After": String(SSE_RETRY_AFTER_SECONDS),
        },
    });
}

function tryAcquireSseSlot(request?: Request, env: NodeJS.ProcessEnv = process.env): Response | null {
    if (openConnections >= pluginLiveSseMaxConnections(env)) {
        return busyResponse(503);
    }
    const ip = request ? extractClientIp(request.headers, env) : undefined;
    if (ip) {
        const current = openByIp.get(ip) ?? 0;
        if (current >= pluginLiveSseMaxPerIp(env)) {
            return busyResponse(429);
        }
        openByIp.set(ip, current + 1);
    }
    openConnections += 1;
    return null;
}

function releaseSseSlot(ip: string | undefined): void {
    if (openConnections > 0) {
        openConnections -= 1;
    }
    if (!ip) {
        return;
    }
    const current = openByIp.get(ip) ?? 0;
    if (current <= 1) {
        openByIp.delete(ip);
        return;
    }
    openByIp.set(ip, current - 1);
}

export function subscribePluginLive(pluginId: string, fn: Subscriber): () => void {
    let set = hubs.get(pluginId);
    if (!set) {
        set = new Set();
        hubs.set(pluginId, set);
    }
    set.add(fn);
    return () => {
        set?.delete(fn);
        if (set && set.size === 0) {
            hubs.delete(pluginId);
        }
    };
}

export async function publishPluginLive(pluginId: string): Promise<void> {
    const state = await readPluginLive(pluginId);
    const set = hubs.get(pluginId);
    if (!set) {
        return;
    }
    for (const fn of set) {
        fn(state);
    }
}

export function pluginLiveSseResponse(pluginId: string, request?: Request): Response {
    const limited = tryAcquireSseSlot(request);
    if (limited) {
        return limited;
    }
    const ip = request ? extractClientIp(request.headers) : undefined;
    let released = false;
    const release = () => {
        if (released) {
            return;
        }
        released = true;
        releaseSseSlot(ip);
    };
    let unsubscribe: (() => void) | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    const closeStream = (controller?: ReadableStreamDefaultController<Uint8Array>) => {
        closed = true;
        unsubscribe?.();
        if (timer) {
            clearInterval(timer);
        }
        release();
        if (!controller) {
            return;
        }
        try {
            controller.close();
        } catch {
            /* already closed */
        }
    };
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            const send = (event: string, state: PluginLiveState) => {
                if (closed) {
                    return;
                }
                const payload = `event: ${event}\ndata: ${JSON.stringify(stripPublicPluginLive(state))}\n\n`;
                controller.enqueue(new TextEncoder().encode(payload));
            };
            void readPluginLive(pluginId).then((state) => send("snapshot", state));
            unsubscribe = subscribePluginLive(pluginId, (state) => send("snapshot", state));
            timer = setInterval(() => {
                void readPluginLive(pluginId).then((state) => send("heartbeat", state));
            }, PLUGIN_HEARTBEAT_MS);
            const onAbort = () => {
                closeStream(controller);
            };
            if (request?.signal.aborted) {
                onAbort();
            } else {
                request?.signal.addEventListener("abort", onAbort, {once: true});
            }
        },
        cancel() {
            closeStream();
        },
    });
    return new Response(stream, {
        headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-store, no-transform",
            // Proxies must not buffer the stream. (`Connection: keep-alive` is
            // invalid on HTTP/2 and was dropped.)
            "X-Accel-Buffering": "no",
        },
    });
}
