import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {pluginPublicGetResponse, pluginPublicStreamResponse} from "../../lib/plugins/http.ts";
import {parsePluginManifest} from "../../lib/plugins/manifest.ts";
import {filterPublicLive} from "../../lib/plugins/public-live.ts";
import {enablePlugin} from "../../lib/plugins/registry.ts";
import {ingestPluginPayload} from "../../lib/plugins/ingest.ts";
import {readPluginLive} from "../../lib/plugins/store.ts";
import {SAMPLE_MANIFEST, withPluginHarness} from "./helpers.ts";

function ingestBody(metrics: Record<string, number>, state?: Record<string, unknown>) {
    return {
        apiVersion: 1,
        observedAt: "2026-11-17T09:59:50.000Z",
        metrics: Object.fromEntries(Object.entries(metrics).map(([key, value]) => [key, {value}])),
        ...(state ? {state} : {}),
    };
}

async function firstSseJson(response: Response, abort: AbortController): Promise<unknown> {
    assert.ok(response.body);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    const timer = setTimeout(() => abort.abort(), 5000);
    try {
        while (true) {
            const {value, done} = await reader.read();
            if (done) {
                break;
            }
            buf += decoder.decode(value, {stream: true});
            const match = /data: ({[\s\S]*?})\n\n/.exec(buf);
            if (match) {
                return JSON.parse(match[1]) as unknown;
            }
        }
    } finally {
        clearTimeout(timer);
        abort.abort();
        try {
            await reader.cancel();
        } catch {
            /* already closed */
        }
    }
    throw new Error(`no SSE data in: ${buf}`);
}

describe("plugin public live allowlist", {concurrency: 1}, () => {
    it("treats omitted publicLive as empty", () => {
        const parsed = parsePluginManifest(SAMPLE_MANIFEST);
        assert.equal(parsed.ok, true);
        if (parsed.ok) {
            assert.deepEqual(parsed.value.publicLive, {metrics: [], state: []});
        }
    });

    it("rejects a publicLive metric that is not declared", () => {
        const parsed = parsePluginManifest({
            ...SAMPLE_MANIFEST,
            publicLive: {metrics: ["nope"], state: []},
        });
        assert.equal(parsed.ok, false);
    });

    it("strips undeclared metrics and non-primitive state", () => {
        const parsed = parsePluginManifest({
            ...SAMPLE_MANIFEST,
            publicLive: {metrics: ["battery.soc"], state: ["status", "blob"]},
        });
        assert.equal(parsed.ok, true);
        if (!parsed.ok) {
            throw new Error(parsed.error);
        }
        const filtered = filterPublicLive(parsed.value, {
            pluginId: "community.example",
            observedAt: "2026-11-17T09:59:50.000Z",
            stale: false,
            metrics: {
                "battery.soc": {value: 71, unit: "%", kind: "gauge", stale: false},
                "pv.power": {value: 1000, unit: "W", kind: "gauge", stale: false},
            },
            state: {
                status: "ok",
                blob: {secret: true},
                leftover: 1,
            },
        });
        assert.deepEqual(Object.keys(filtered.metrics), ["battery.soc"]);
        assert.deepEqual(filtered.state, {status: "ok"});
        assert.equal("pv.power" in filtered.metrics, false);
        assert.equal(filtered.state && "blob" in filtered.state, false);
    });

    it("does not dump full live on unauthenticated GET or stream when publicLive is omitted", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            await writePlugin("example", SAMPLE_MANIFEST);
            await enablePlugin("community.example");
            const ingested = await ingestPluginPayload(
                "community.example",
                ingestBody({"battery.soc": 71, "pv.power": 1200}, {hidden: 1}),
            );
            assert.equal(ingested.ok, true);
            const stored = await readPluginLive("community.example");
            assert.equal(stored.metrics["battery.soc"]?.value, 71);
            assert.equal(stored.metrics["pv.power"]?.value, 1200);
            assert.equal(stored.state?.hidden, 1);

            const get = await pluginPublicGetResponse("community.example");
            assert.equal(get.status, 200);
            const body = await get.json() as {metrics: Record<string, unknown>; state: unknown};
            assert.deepEqual(body.metrics, {});
            assert.equal(body.state, null);

            const abort = new AbortController();
            const stream = await pluginPublicStreamResponse(
                new Request("http://127.0.0.1/api/data/plugins/community.example/stream", {signal: abort.signal}),
                "community.example",
            );
            assert.equal(stream.status, 200);
            const snapshot = await firstSseJson(stream, abort) as {metrics: Record<string, unknown>; state: unknown};
            assert.deepEqual(snapshot.metrics, {});
            assert.equal(snapshot.state, null);
        });
    });

    it("publishes only declared publicLive keys", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            await writePlugin("example", {
                ...SAMPLE_MANIFEST,
                publicLive: {metrics: ["battery.soc"], state: ["status"]},
            });
            await enablePlugin("community.example");
            const ingested = await ingestPluginPayload(
                "community.example",
                ingestBody({"battery.soc": 40, "pv.power": 900}, {status: "ok", extra: "nope"}),
            );
            assert.equal(ingested.ok, true);
            const get = await pluginPublicGetResponse("community.example");
            const body = await get.json() as {
                metrics: Record<string, {value: number | null}>;
                state: Record<string, unknown> | null;
            };
            assert.deepEqual(Object.keys(body.metrics).sort(), ["battery.soc"]);
            assert.equal(body.metrics["battery.soc"]?.value, 40);
            assert.deepEqual(body.state, {status: "ok"});
        });
    });
});
