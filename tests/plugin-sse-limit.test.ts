import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {
    _resetPluginLiveSseLimitsForTests,
    pluginLiveSseOpenCount,
    pluginLiveSseResponse,
} from "../lib/plugins/sse.ts";

async function withSseEnv<T>(
    env: Record<string, string | undefined>,
    fn: () => Promise<T> | T,
): Promise<T> {
    const previous = new Map<string, string | undefined>();
    for (const [key, value] of Object.entries(env)) {
        previous.set(key, process.env[key]);
        if (value === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = value;
        }
    }
    try {
        return await fn();
    } finally {
        for (const [key, value] of previous) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }
    }
}

describe("plugin live connection limits", {concurrency: 1}, () => {
    it("returns 503 after the total connection limit and frees the slot on disconnect", async () => {
        await withSseEnv({
            GROWCAST_SSE_MAX_CONNECTIONS: "2",
            GROWCAST_TRUST_PROXY: undefined,
        }, async () => {
            const opened: Response[] = [];
            try {
                const first = pluginLiveSseResponse("growcast.solar");
                opened.push(first);
                const second = pluginLiveSseResponse("growcast.solar");
                opened.push(second);
                assert.equal(first.status, 200);
                assert.equal(second.status, 200);
                const blocked = pluginLiveSseResponse("growcast.solar");
                opened.push(blocked);
                assert.equal(blocked.status, 503);
                assert.equal(blocked.headers.get("retry-after"), "5");
                await first.body?.cancel();
                const again = pluginLiveSseResponse("growcast.solar");
                opened.push(again);
                assert.equal(again.status, 200);
            } finally {
                await Promise.all(opened.map((response) => response.body?.cancel()));
            }
        });
    });

    it("returns 429 after the per-IP limit when the client IP is trusted", async () => {
        await withSseEnv({
            GROWCAST_SSE_MAX_CONNECTIONS: "20",
            GROWCAST_SSE_MAX_PER_IP: "2",
            GROWCAST_TRUST_PROXY: "1",
        }, async () => {
            const headers = {"cf-connecting-ip": "203.0.113.10"};
            const opened: Response[] = [];
            try {
                const first = pluginLiveSseResponse(
                    "growcast.solar",
                    new Request("http://127.0.0.1/stream", {headers}),
                );
                opened.push(first);
                const second = pluginLiveSseResponse(
                    "growcast.solar",
                    new Request("http://127.0.0.1/stream", {headers}),
                );
                opened.push(second);
                assert.equal(first.status, 200);
                assert.equal(second.status, 200);
                const blocked = pluginLiveSseResponse(
                    "growcast.solar",
                    new Request("http://127.0.0.1/stream", {headers}),
                );
                opened.push(blocked);
                assert.equal(blocked.status, 429);
                const other = pluginLiveSseResponse(
                    "growcast.solar",
                    new Request("http://127.0.0.1/stream", {headers: {"cf-connecting-ip": "203.0.113.11"}}),
                );
                opened.push(other);
                assert.equal(other.status, 200);
            } finally {
                await Promise.all(opened.map((response) => response.body?.cancel()));
            }
        });
    });

    it("uses only the total limit when the client IP cannot be trusted", async () => {
        await withSseEnv({
            GROWCAST_SSE_MAX_CONNECTIONS: "3",
            GROWCAST_SSE_MAX_PER_IP: "1",
            GROWCAST_TRUST_PROXY: undefined,
        }, async () => {
            const headers = {"cf-connecting-ip": "203.0.113.10"};
            const opened = [0, 1, 2].map(() => pluginLiveSseResponse(
                "growcast.solar",
                new Request("http://127.0.0.1/stream", {headers}),
            ));
            try {
                assert.deepEqual(opened.map((response) => response.status), [200, 200, 200]);
                const blocked = pluginLiveSseResponse(
                    "growcast.solar",
                    new Request("http://127.0.0.1/stream", {headers}),
                );
                opened.push(blocked);
                assert.equal(blocked.status, 503);
            } finally {
                await Promise.all(opened.map((response) => response.body?.cancel()));
            }
        });
    });

    it("does not keep a slot for an already aborted live connection", async () => {
        await withSseEnv({
            GROWCAST_SSE_MAX_CONNECTIONS: "1",
            GROWCAST_TRUST_PROXY: undefined,
        }, async () => {
            _resetPluginLiveSseLimitsForTests();
            const abort = new AbortController();
            abort.abort();
            const aborted = pluginLiveSseResponse(
                "growcast.solar",
                new Request("http://127.0.0.1/stream", {signal: abort.signal}),
            );
            try {
                assert.equal(pluginLiveSseOpenCount(), 0);
                const next = pluginLiveSseResponse("growcast.solar");
                try {
                    assert.equal(next.status, 200);
                } finally {
                    await next.body?.cancel();
                }
            } finally {
                await aborted.body?.cancel();
                _resetPluginLiveSseLimitsForTests();
            }
        });
    });
});
