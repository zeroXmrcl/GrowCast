/**
 * One shared live feed per plugin id for the whole page.
 *
 * Every widget and page mount used to open its own `fetch` + `EventSource`, so
 * the dashboard held several identical SSE connections per plugin. Mounts now
 * subscribe to this store instead: the first subscriber opens the feed, later
 * ones share it, and it closes shortly after the last one leaves (so a route
 * change that unmounts one view and mounts another keeps the connection).
 */

export type PluginLiveView = {
    pluginId: string;
    observedAt: string | null;
    stale: boolean;
    metrics: Record<string, {value: number | null; unit: string; kind: string; stale: boolean}>;
    state: Record<string, unknown> | null;
    v: (key: string) => number | null;
    updatedAt: string | null;
};

export type GrowCycle = {
    active: boolean;
    startedAt: string | null;
    endedAt: string | null;
};

export function emptyLive(pluginId: string): PluginLiveView {
    return {
        pluginId,
        observedAt: null,
        stale: true,
        metrics: {},
        state: null,
        v: () => null,
        updatedAt: null,
    };
}

export function asLiveView(pluginId: string, raw: Record<string, unknown>): PluginLiveView {
    const metrics = (raw.metrics ?? {}) as PluginLiveView["metrics"];
    return {
        pluginId,
        observedAt: typeof raw.observedAt === "string" ? raw.observedAt : null,
        stale: raw.stale === true,
        metrics,
        state: (raw.state as Record<string, unknown> | null) ?? null,
        v: (key: string) => metrics[key]?.value ?? null,
        updatedAt: typeof raw.observedAt === "string" ? raw.observedAt : null,
    };
}

export function parseGrowCycle(raw: unknown): GrowCycle {
    if (!raw || typeof raw !== "object") {
        return {active: false, startedAt: null, endedAt: null};
    }
    const value = raw as {active?: unknown; startedAt?: unknown; endedAt?: unknown};
    return {
        active: value.active === true,
        startedAt: typeof value.startedAt === "string" ? value.startedAt : null,
        endedAt: typeof value.endedAt === "string" ? value.endedAt : null,
    };
}

type EventSourceLike = {
    addEventListener(type: string, listener: (event: MessageEvent) => void): void;
    close(): void;
};

export type LiveStoreEnv = {
    fetch: (url: string, init?: {cache?: "no-store"}) => Promise<{ok?: boolean; json(): Promise<unknown>}>;
    createEventSource: (url: string) => EventSourceLike;
    setTimeout: (fn: () => void, ms: number) => unknown;
    clearTimeout: (handle: unknown) => void;
    now: () => number;
};

type Entry = {
    view: PluginLiveView;
    listeners: Set<() => void>;
    source: EventSourceLike | null;
    closeTimer: unknown;
    generation: number;
};

export const LIVE_CLOSE_DELAY_MS = 1500;
export const GROW_CYCLE_TTL_MS = 10_000;

export function createLiveStore(env: LiveStoreEnv) {
    const entries = new Map<string, Entry>();
    let growCycle: {at: number; promise: Promise<GrowCycle | null>} | null = null;

    function entryFor(pluginId: string): Entry {
        let entry = entries.get(pluginId);
        if (!entry) {
            entry = {
                view: emptyLive(pluginId),
                listeners: new Set(),
                source: null,
                closeTimer: null,
                generation: 0,
            };
            entries.set(pluginId, entry);
        }
        return entry;
    }

    function open(pluginId: string, entry: Entry): void {
        const generation = ++entry.generation;
        const apply = (raw: Record<string, unknown>) => {
            if (entry.generation !== generation) {
                return;
            }
            entry.view = asLiveView(pluginId, raw);
            for (const listener of entry.listeners) {
                listener();
            }
        };
        void env.fetch(`/api/data/plugins/${pluginId}`, {cache: "no-store"})
            .then((res) => (res.ok === false ? null : res.json()))
            .then((raw) => {
                if (raw && typeof raw === "object") {
                    apply(raw as Record<string, unknown>);
                }
            })
            .catch(() => undefined);
        const source = env.createEventSource(`/api/data/plugins/${pluginId}/stream`);
        const onEvent = (event: MessageEvent) => {
            try {
                apply(JSON.parse(event.data as string) as Record<string, unknown>);
            } catch {
                /* ignore */
            }
        };
        source.addEventListener("snapshot", onEvent);
        source.addEventListener("heartbeat", onEvent);
        entry.source = source;
    }

    function close(entry: Entry): void {
        entry.generation += 1;
        entry.source?.close();
        entry.source = null;
    }

    return {
        subscribe(pluginId: string, listener: () => void): () => void {
            const entry = entryFor(pluginId);
            if (entry.closeTimer !== null) {
                env.clearTimeout(entry.closeTimer);
                entry.closeTimer = null;
            }
            entry.listeners.add(listener);
            if (!entry.source) {
                open(pluginId, entry);
            }
            return () => {
                entry.listeners.delete(listener);
                if (entry.listeners.size === 0 && entry.closeTimer === null) {
                    entry.closeTimer = env.setTimeout(() => {
                        entry.closeTimer = null;
                        if (entry.listeners.size === 0) {
                            close(entry);
                        }
                    }, LIVE_CLOSE_DELAY_MS);
                }
            };
        },
        snapshot(pluginId: string): PluginLiveView {
            return entryFor(pluginId).view;
        },
        /** Shared, briefly cached read of /api/data/grow-cycle. */
        fetchGrowCycle(): Promise<GrowCycle | null> {
            const now = env.now();
            if (growCycle && now - growCycle.at < GROW_CYCLE_TTL_MS) {
                return growCycle.promise;
            }
            const promise = env.fetch("/api/data/grow-cycle", {cache: "no-store"})
                .then((res) => (res.ok === false ? null : res.json()))
                .then((raw) => (raw ? parseGrowCycle(raw) : null))
                .catch(() => null);
            growCycle = {at: now, promise};
            return promise;
        },
        _openCount(): number {
            let count = 0;
            for (const entry of entries.values()) {
                if (entry.source) {
                    count += 1;
                }
            }
            return count;
        },
    };
}

let browserStore: ReturnType<typeof createLiveStore> | null = null;

/** The page-wide store. Created on first use so server rendering never touches EventSource. */
export function liveStore(): ReturnType<typeof createLiveStore> {
    if (!browserStore) {
        browserStore = createLiveStore({
            fetch: (url, init) => fetch(url, init),
            createEventSource: (url) => new EventSource(url) as unknown as EventSourceLike,
            setTimeout: (fn, ms) => window.setTimeout(fn, ms),
            clearTimeout: (handle) => window.clearTimeout(handle as number),
            now: () => Date.now(),
        });
    }
    return browserStore;
}
