import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {
    GROW_CYCLE_TTL_MS,
    LIVE_CLOSE_DELAY_MS,
    createLiveStore,
    type LiveStoreEnv,
} from "../packages/plugin-sdk/src/ui/live-store.ts";

type FakeSource = {
    url: string;
    closed: boolean;
    listeners: Map<string, Array<(event: MessageEvent) => void>>;
    addEventListener(type: string, fn: (event: MessageEvent) => void): void;
    close(): void;
    emit(type: string, data: unknown): void;
};

function harness() {
    const fetches: string[] = [];
    const sources: FakeSource[] = [];
    const timers: Array<{fn: () => void; at: number; id: number; live: boolean}> = [];
    let now = 1_000;
    let nextTimer = 1;
    const env: LiveStoreEnv = {
        fetch: async (url) => {
            fetches.push(url);
            return {ok: true, json: async () => (url.includes("grow-cycle")
                ? {active: true, startedAt: "2026-01-01"}
                : {observedAt: "2026-12-02T10:00:00Z", metrics: {"pv.power": {value: 100, unit: "W", kind: "gauge", stale: false}}})};
        },
        createEventSource: (url) => {
            const source: FakeSource = {
                url,
                closed: false,
                listeners: new Map(),
                addEventListener(type, fn) {
                    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
                },
                close() {
                    this.closed = true;
                },
                emit(type, data) {
                    for (const fn of this.listeners.get(type) ?? []) {
                        fn({data: JSON.stringify(data)} as MessageEvent);
                    }
                },
            };
            sources.push(source);
            return source;
        },
        setTimeout: (fn, ms) => {
            const id = nextTimer++;
            timers.push({fn, at: now + ms, id, live: true});
            return id;
        },
        clearTimeout: (handle) => {
            const timer = timers.find((item) => item.id === handle);
            if (timer) {
                timer.live = false;
            }
        },
        now: () => now,
    };
    return {
        env,
        fetches,
        sources,
        advance(ms: number) {
            now += ms;
            for (const timer of timers) {
                if (timer.live && timer.at <= now) {
                    timer.live = false;
                    timer.fn();
                }
            }
        },
    };
}

describe("shared plugin live store", () => {
    it("opens one fetch and one stream for any number of subscribers", () => {
        const h = harness();
        const store = createLiveStore(h.env);
        const offA = store.subscribe("growcast.solar", () => undefined);
        const offB = store.subscribe("growcast.solar", () => undefined);
        const offC = store.subscribe("growcast.solar", () => undefined);
        assert.equal(h.sources.length, 1);
        assert.equal(h.fetches.filter((url) => url.endsWith("/api/data/plugins/growcast.solar")).length, 1);
        assert.equal(h.sources[0]?.url, "/api/data/plugins/growcast.solar/stream");
        offA();
        offB();
        offC();
    });

    it("keeps separate feeds per plugin", () => {
        const h = harness();
        const store = createLiveStore(h.env);
        store.subscribe("growcast.solar", () => undefined);
        store.subscribe("growcast.ggs", () => undefined);
        assert.equal(h.sources.length, 2);
    });

    it("pushes stream events to every subscriber and replaces the snapshot", () => {
        const h = harness();
        const store = createLiveStore(h.env);
        let a = 0;
        let b = 0;
        store.subscribe("growcast.solar", () => { a += 1; });
        store.subscribe("growcast.solar", () => { b += 1; });
        h.sources[0]?.emit("snapshot", {observedAt: "2026-12-02T10:01:00Z", metrics: {"pv.power": {value: 250, unit: "W", kind: "gauge", stale: false}}});
        assert.equal(a, 1);
        assert.equal(b, 1);
        const view = store.snapshot("growcast.solar");
        assert.equal(view.v("pv.power"), 250);
        assert.equal(view.stale, false);
        h.sources[0]?.emit("heartbeat", {observedAt: "2026-12-02T10:01:15Z", metrics: {}});
        assert.equal(a, 2);
    });

    it("closes the stream only after the last subscriber has been gone for a moment", () => {
        const h = harness();
        const store = createLiveStore(h.env);
        const off = store.subscribe("growcast.solar", () => undefined);
        off();
        assert.equal(h.sources[0]?.closed, false);
        // A new view mounts during the route change: the feed is reused.
        const again = store.subscribe("growcast.solar", () => undefined);
        h.advance(LIVE_CLOSE_DELAY_MS + 10);
        assert.equal(h.sources.length, 1);
        assert.equal(h.sources[0]?.closed, false);
        again();
        h.advance(LIVE_CLOSE_DELAY_MS + 10);
        assert.equal(h.sources[0]?.closed, true);
        assert.equal(store._openCount(), 0);
        // And a later subscriber reopens it.
        store.subscribe("growcast.solar", () => undefined);
        assert.equal(h.sources.length, 2);
    });

    it("ignores events from a closed feed", () => {
        const h = harness();
        const store = createLiveStore(h.env);
        const off = store.subscribe("growcast.solar", () => undefined);
        off();
        h.advance(LIVE_CLOSE_DELAY_MS + 10);
        const before = store.snapshot("growcast.solar");
        h.sources[0]?.emit("snapshot", {observedAt: "x", metrics: {"pv.power": {value: 9, unit: "W", kind: "gauge", stale: false}}});
        assert.equal(store.snapshot("growcast.solar"), before);
    });

    it("shares one grow-cycle request per ttl window", async () => {
        const h = harness();
        const store = createLiveStore(h.env);
        const [a, b] = await Promise.all([store.fetchGrowCycle(), store.fetchGrowCycle()]);
        assert.equal(h.fetches.filter((url) => url.includes("grow-cycle")).length, 1);
        assert.equal(a?.active, true);
        assert.equal(b?.startedAt, "2026-01-01");
        h.advance(GROW_CYCLE_TTL_MS + 1);
        await store.fetchGrowCycle();
        assert.equal(h.fetches.filter((url) => url.includes("grow-cycle")).length, 2);
    });
});
