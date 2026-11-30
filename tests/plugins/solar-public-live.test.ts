import assert from "node:assert/strict";
import {cp, mkdir, readFile} from "node:fs/promises";
import path from "node:path";
import {describe, it} from "node:test";
import {
    pluginProxyResponse,
    pluginPublicDispatch,
    pluginPublicGetResponse,
    pluginPublicStreamResponse,
} from "../../lib/plugins/http.ts";
import {ingestPluginPayload} from "../../lib/plugins/ingest.ts";
import {enablePlugin} from "../../lib/plugins/registry.ts";
import {readPluginLive} from "../../lib/plugins/store.ts";
import {withPluginHarness} from "./helpers.ts";

const SOLAR_ROOT = process.env.GROWCAST_SOLAR_PLUGIN
    ?? path.join(process.cwd(), "plugins", "solar");

const LIVE_KEYS = new Set([
    "pluginId",
    "observedAt",
    "stale",
    "metrics",
    "state",
    "value",
    "unit",
    "kind",
    "pv.power",
    "battery.soc",
    "tent.power",
    "tent.from_pv",
    "tent.from_battery",
    "tent.from_grid",
    "batteryCharge",
    "houseSelfSufficiencyPct",
    "status",
]);

const RANGE_KEYS = new Set([
    "range",
    "sample",
    "timezone",
    "updatedAt",
    "stale",
    "status",
    "growRangeAvailable",
    "growDisabledHint",
    "live",
    "today",
    "totals",
    "buckets",
    "pvW",
    "batterySoc",
    "batteryCharge",
    "tentW",
    "tentFromPvW",
    "tentFromBatteryW",
    "tentFromGridW",
    "houseSelfSufficiencyPct",
    "pvKwh",
    "tentKwh",
    "t",
]);

function jsonKeys(value: unknown, into = new Set<string>()): Set<string> {
    if (Array.isArray(value)) {
        for (const item of value) {
            jsonKeys(item, into);
        }
        return into;
    }
    if (value && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) {
            into.add(key);
            jsonKeys(child, into);
        }
    }
    return into;
}

function assertOnlyKeys(body: unknown, allowed: Set<string>, label: string): void {
    for (const key of jsonKeys(body)) {
        assert.ok(allowed.has(key), `${label} leaked key ${key}`);
    }
}

function ingestBody(observedAt: string) {
    const metrics: Record<string, number> = {
        "pv.power": 4200,
        "battery.power": -800,
        "grid.power": 120,
        "house.power": 1800,
        "tent.power": 600,
        "grid.mode": 1,
        "battery.soc": 55,
        "pv.energy": 9_000_000,
        "grid.import": 400_000,
        "house.energy": 8_000_000,
    };
    return {
        apiVersion: 1,
        observedAt,
        metrics: Object.fromEntries(Object.entries(metrics).map(([key, value]) => [key, {value}])),
        state: {
            health: {detail: "inverter hot"},
            costs: {eur: 12.5},
        },
    };
}

async function installSolar(
    writePlugin: (folder: string, manifest: unknown) => Promise<string>,
): Promise<void> {
    const manifest = JSON.parse(await readFile(path.join(SOLAR_ROOT, "plugin.json"), "utf8")) as unknown;
    const folder = await writePlugin("solar", manifest);
    await mkdir(path.join(folder, "host"), {recursive: true});
    await cp(path.join(SOLAR_ROOT, "host"), path.join(folder, "host"), {recursive: true});
    await enablePlugin("growcast.solar");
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

describe("solar unauthenticated public JSON", {concurrency: 1}, () => {
    it("keeps GET, stream, and /range on the approved Solar allowlist", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            await installSolar(writePlugin);
            const observedAt = new Date().toISOString();
            const result = await ingestPluginPayload("growcast.solar", ingestBody(observedAt), Date.now());
            assert.equal(result.ok, true, JSON.stringify(result));

            const stored = await readPluginLive("growcast.solar");
            assert.equal(stored.metrics["house.power"]?.value, 1800);
            assert.equal(stored.metrics["battery.power"]?.value, -800);
            assert.equal(stored.metrics["grid.power"]?.value, 120);
            assert.ok(stored.state && "allocation" in stored.state);
            assert.ok(stored.state && "tentEnergy" in stored.state);

            const get = await pluginPublicGetResponse("growcast.solar");
            assert.equal(get.status, 200);
            const live = await get.json() as {
                metrics: Record<string, {value: number | null}>;
                state: Record<string, unknown> | null;
            };
            assertOnlyKeys(live, LIVE_KEYS, "live GET");
            assert.deepEqual(Object.keys(live.metrics).sort(), [
                "battery.soc",
                "pv.power",
                "tent.from_battery",
                "tent.from_grid",
                "tent.from_pv",
                "tent.power",
            ]);
            assert.equal(live.metrics["pv.power"]?.value, 4200);
            assert.equal(live.metrics["battery.soc"]?.value, 55);
            assert.equal(live.metrics["tent.power"]?.value, 600);
            assert.equal("house.power" in live.metrics, false);
            assert.equal("battery.power" in live.metrics, false);
            assert.equal("grid.power" in live.metrics, false);
            assert.equal("pv.energy" in live.metrics, false);
            assert.equal(live.state?.batteryCharge, "charging");
            assert.equal(typeof live.state?.houseSelfSufficiencyPct, "number");
            assert.equal(live.state?.status, "ok");
            assert.equal(live.state && "allocation" in live.state, false);
            assert.equal(live.state && "tentEnergy" in live.state, false);
            assert.equal(live.state && "tentDevices" in live.state, false);
            assert.equal(live.state && "growCycle" in live.state, false);
            assert.equal(live.state && "health" in live.state, false);

            const abort = new AbortController();
            const stream = await pluginPublicStreamResponse(
                new Request("http://127.0.0.1/api/data/plugins/growcast.solar/stream", {signal: abort.signal}),
                "growcast.solar",
            );
            assert.equal(stream.status, 200);
            const snapshot = await firstSseJson(stream, abort);
            assertOnlyKeys(snapshot, LIVE_KEYS, "live stream");

            for (const window of ["live", "24h"] as const) {
                const response = await pluginPublicDispatch(
                    new Request(`http://127.0.0.1/api/data/plugins/growcast.solar/range?window=${window}`),
                    "growcast.solar",
                    "range",
                );
                assert.equal(response.status, 200);
                const view = await response.json() as {
                    live: Record<string, unknown>;
                    today: Record<string, unknown>;
                    totals: Record<string, unknown>;
                    sample?: boolean;
                };
                assert.notEqual(view.sample, true);
                assertOnlyKeys(view, RANGE_KEYS, `/range ${window}`);
                assert.equal("houseW" in view.live, false);
                assert.equal("gridW" in view.live, false);
                assert.equal("batteryW" in view.live, false);
                assert.equal("tentDevices" in view.live, false);
                assert.equal("allocation" in view.live, false);
                assert.equal("system" in view.live, false);
                assert.equal("houseKwh" in view.today, false);
                assert.equal("gridImportKwh" in view.today, false);
                assert.equal("savings" in view, false);
                assert.equal("grow" in view, false);
                assert.equal(typeof view.live.houseSelfSufficiencyPct, "number");
                assert.equal(view.live.batteryCharge, "charging");
            }

            const sample = await pluginPublicDispatch(
                new Request("http://127.0.0.1/api/data/plugins/growcast.solar/range?window=24h&sample=1"),
                "growcast.solar",
                "range",
            );
            assert.equal(sample.status, 200);
            const sampleView = await sample.json() as {sample?: boolean};
            assert.equal(sampleView.sample, true);
            assertOnlyKeys(sampleView, RANGE_KEYS, "/range sample");
        });
    });

    it("keeps connection settings behind admin auth", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            await installSolar(writePlugin);
            const denied = await pluginProxyResponse(
                new Request("http://127.0.0.1/api/plugins/v1/growcast.solar/x/admin-state"),
                "growcast.solar",
                "admin-state",
                async () => false,
            );
            assert.equal(denied.status, 401);
            const host = await readFile(path.join(SOLAR_ROOT, "host", "index.ts"), "utf8");
            assert.match(host, /isAdminAuthenticated/);
            assert.match(host, /handleAction/);
        });
    });
});
