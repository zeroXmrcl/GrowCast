import assert from "node:assert/strict";
import {mkdir, readdir, readFile, writeFile} from "node:fs/promises";
import path from "node:path";
import {describe, it} from "node:test";
import {completeCurrentGrow, listArchivedGrows, type ArchiveMediaSources} from "../lib/archives.ts";
import {exportArchivedGrowZip} from "../lib/archive-export.ts";
import {getCurrentGrow, updateCurrentGrow} from "../lib/db.ts";
import {_resetGrowWriteLockForTests} from "../lib/grow-write-lock.ts";
import {_resetDiscoveryCacheForTests} from "../lib/plugins/discovery.ts";
import {
    pluginProxyResponse,
    pluginPublicDispatch,
    pluginPublicGetResponse,
    pluginPublicStreamResponse,
} from "../lib/plugins/http.ts";
import {pluginStateFile} from "../lib/plugins/paths.ts";
import {enablePlugin} from "../lib/plugins/registry.ts";
import {readPluginLive} from "../lib/plugins/store.ts";
import {_resetPluginLiveSseLimitsForTests} from "../lib/plugins/sse.ts";
import {SAMPLE_MANIFEST, withPluginHarness} from "./plugins/helpers.ts";

const SERIAL_A = "AABBCCDDEEFF";
const SERIAL_B = "112233445566";
const SERIAL_A_COLONS = "AA:BB:CC:DD:EE:FF";

const LIVE_STATE = {
    houseSelfSufficiencyPct: 42,
    devices: [
        {name: "light", serial: SERIAL_A, on: true, watts: 120},
        {name: "fan", deviceSerial: SERIAL_B, on: false, watts: 18},
    ],
    nested: {
        controller: {SerialNumber: SERIAL_A_COLONS, label: "main"},
        deviceSerialnum: SERIAL_B,
    },
};

function ggsKey(value: string): string {
    return value.replace(/:/g, "").toUpperCase();
}

async function writeLiveState(pluginId: string, state: unknown): Promise<void> {
    const file = pluginStateFile(pluginId);
    await mkdir(path.dirname(file), {recursive: true});
    await writeFile(file, `${JSON.stringify({
        pluginId,
        observedAt: new Date().toISOString(),
        metrics: {},
        state,
    })}\n`);
}

async function readSseSnapshot(response: Response): Promise<unknown> {
    assert.equal(response.status, 200);
    assert.ok(response.body);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
        while (!buffer.includes("\n\n")) {
            const chunk = await reader.read();
            if (chunk.done) {
                break;
            }
            buffer += decoder.decode(chunk.value, {stream: true});
        }
    } finally {
        await reader.cancel();
    }
    const dataLine = buffer.split("\n").find((line) => line.startsWith("data: "));
    assert.ok(dataLine);
    return JSON.parse(dataLine.slice(6));
}

function assertNoSerialFields(value: unknown): void {
    if (Array.isArray(value)) {
        for (const item of value) {
            assertNoSerialFields(item);
        }
        return;
    }
    if (!value || typeof value !== "object") {
        return;
    }
    for (const [key, child] of Object.entries(value)) {
        assert.equal(
            ["serial", "deviceserial", "deviceserialnum", "serialnumber"].includes(key.toLowerCase()),
            false,
            key,
        );
        assertNoSerialFields(child);
    }
}

async function walkFiles(root: string): Promise<string[]> {
    const out: string[] = [];
    async function walk(dir: string): Promise<void> {
        for (const entry of await readdir(dir, {withFileTypes: true})) {
            const abs = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                await walk(abs);
                continue;
            }
            if (entry.isFile()) {
                out.push(abs);
            }
        }
    }
    await walk(root);
    return out;
}

function archiveHost(pluginId: string, files: Record<string, string>): string {
    return `
export async function archiveGrow(ctx) {
  const {mkdir, writeFile} = await import("node:fs/promises");
  const {dirname, join} = await import("node:path");
  const files = ${JSON.stringify(files)};
  const listed = [];
  for (const [rel, contents] of Object.entries(files)) {
    const abs = join(ctx.destDir, rel);
    await mkdir(dirname(abs), {recursive: true});
    await writeFile(abs, contents);
    listed.push(rel);
  }
  return {
    version: 1,
    pluginId: ${JSON.stringify(pluginId)},
    pluginName: "Example",
    title: "Example",
    files: listed.filter((rel) => rel.startsWith("plugins/")),
    widgets: [{id: "stat", kind: "stats", title: "Example", stats: [{label: "Kept", value: "yes"}]}],
  };
}
`;
}

async function enableArchivePlugin(
    writePlugin: (folder: string, manifest: unknown, extra?: Record<string, string>) => Promise<string>,
    pluginId: string,
    files: Record<string, string>,
    manifestExtra: Record<string, unknown> = {},
): Promise<void> {
    await writePlugin("example", {
        ...SAMPLE_MANIFEST,
        id: pluginId,
        hostModule: "host/index.ts",
        ...manifestExtra,
    }, {
        "host/index.ts": archiveHost(pluginId, files),
    });
    _resetDiscoveryCacheForTests();
    await enablePlugin(pluginId);
}

describe("public plugin fields", {concurrency: 1}, () => {
    it("omits serial fields from public GET and stream while internal reads keep them", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            await writePlugin("example", {
                ...SAMPLE_MANIFEST,
                hostModule: "host/index.ts",
            }, {
                "host/index.ts": `
export async function handlePublic() {
  return Response.json({
    devices: [{name: "light", serial: "${SERIAL_A}", watts: 9}],
    nested: {deviceSerialnum: "${SERIAL_B}"},
  });
}
export async function handleAction() {
  return Response.json({devices: [{serial: "${SERIAL_A}"}]});
}
`,
            });
            _resetDiscoveryCacheForTests();
            await enablePlugin("community.example");
            await writeLiveState("community.example", LIVE_STATE);

            const publicGet = await pluginPublicGetResponse("community.example");
            assert.equal(publicGet.status, 200);
            const publicBody = await publicGet.json() as {state: typeof LIVE_STATE};
            assertNoSerialFields(publicBody);
            assert.equal(publicBody.state.houseSelfSufficiencyPct, 42);
            assert.equal(publicBody.state.devices[0]?.name, "light");
            assert.equal(publicBody.state.devices[0]?.watts, 120);
            assert.equal("serial" in (publicBody.state.devices[0] ?? {}), false);

            _resetPluginLiveSseLimitsForTests();
            const stream = await pluginPublicStreamResponse(
                new Request("http://127.0.0.1/api/data/plugins/community.example/stream"),
                "community.example",
            );
            try {
                const snapshot = await readSseSnapshot(stream) as {state: typeof LIVE_STATE};
                assertNoSerialFields(snapshot);
                assert.equal(snapshot.state.houseSelfSufficiencyPct, 42);
            } finally {
                _resetPluginLiveSseLimitsForTests();
            }

            const dispatched = await pluginPublicDispatch(
                new Request("http://127.0.0.1/api/data/plugins/community.example/energy"),
                "community.example",
                "energy",
            );
            const dispatchedBody = await dispatched.json();
            assertNoSerialFields(dispatchedBody);

            const internal = await readPluginLive("community.example");
            assert.equal((internal.state as typeof LIVE_STATE).devices[0]?.serial, SERIAL_A);
            assert.equal((internal.state as typeof LIVE_STATE).nested.controller.SerialNumber, SERIAL_A_COLONS);
            const stored = JSON.parse(await readFile(pluginStateFile("community.example"), "utf8")) as {
                state: typeof LIVE_STATE;
            };
            assert.equal(stored.state.devices[0]?.serial, SERIAL_A);

            const admin = await pluginProxyResponse(
                new Request("http://127.0.0.1/api/plugins/v1/community.example/x/devices"),
                "community.example",
                "devices",
                async () => true,
            );
            const adminBody = await admin.json() as {devices: Array<{serial: string}>};
            assert.equal(adminBody.devices[0]?.serial, SERIAL_A);
        });
    });

    it("aliases two device serials across archive files and the zip export", async () => {
        await withPluginHarness(async ({dataDir, writePlugin}) => {
            const energy = {
                devices: [
                    {serial: SERIAL_A, name: "light"},
                    {serial: SERIAL_B, name: "fan"},
                ],
                samples: {
                    [`${SERIAL_A}:light`]: 120,
                    [`${SERIAL_A_COLONS}:fan`]: 18,
                    [`${SERIAL_B}:pump`]: 9,
                },
            };
            await enableArchivePlugin(writePlugin, "community.example", {
                "energy.json": JSON.stringify(energy),
                "plugins/community.example/energy.json": JSON.stringify({
                    devices: energy.devices,
                    samples: {
                        [`${SERIAL_A.toLowerCase()}:light`]: 120,
                        [`${SERIAL_B}:pump`]: 9,
                    },
                }),
                "plugins/community.example/days.jsonl": `${JSON.stringify({
                    serial: SERIAL_A,
                    key: `${SERIAL_A}:light`,
                    watts: 120,
                })}\n`,
            });
            const sources: ArchiveMediaSources = {
                snapshotsDir: path.join(dataDir, "snapshots"),
                timelapseDir: path.join(dataDir, "timelapse"),
                picturesDir: path.join(dataDir, "pictures"),
            };
            await mkdir(sources.snapshotsDir, {recursive: true});
            await mkdir(sources.timelapseDir, {recursive: true});
            await mkdir(sources.picturesDir, {recursive: true});
            _resetGrowWriteLockForTests();
            const live = await updateCurrentGrow({name: "Device Run", plant: "Basil", streamUrl: ""});
            const result = await completeCurrentGrow({
                harvestedAt: "2026-04-20",
                yieldGrams: null,
                finalNotes: "",
                expectedGrowId: live.id,
                pluginIds: ["community.example"],
            }, sources);
            assert.equal(result.ok, true);
            if (!result.ok) {
                return;
            }
            const archiveRoot = path.join(dataDir, "archives", result.archive.archiveId);
            const top = JSON.parse(await readFile(path.join(archiveRoot, "energy.json"), "utf8")) as {
                devices: Array<{serial: string; name: string}>;
                samples: Record<string, number>;
            };
            const pluginCopy = JSON.parse(
                await readFile(path.join(archiveRoot, "plugins", "community.example", "energy.json"), "utf8"),
            ) as typeof top;
            assert.equal(top.devices[0]?.serial, pluginCopy.devices[0]?.serial);
            assert.equal(top.devices[1]?.serial, pluginCopy.devices[1]?.serial);
            assert.match(top.devices[0]?.serial ?? "", /^DEVICE[12]$/);
            assert.match(top.devices[1]?.serial ?? "", /^DEVICE[12]$/);
            assert.notEqual(top.devices[0]?.serial, top.devices[1]?.serial);
            const lightAlias = top.devices[0]?.serial ?? "";
            const fanAlias = top.devices[1]?.serial ?? "";
            assert.equal(top.samples[`${lightAlias}:light`], 120);
            assert.equal(top.samples[`${lightAlias}:fan`], 18);
            assert.equal(top.samples[`${fanAlias}:pump`], 9);
            assert.equal(ggsKey(top.devices[0]?.serial ?? ""), ggsKey(`${lightAlias}:light`.split(":")[0] ?? ""));
            assert.equal(
                ggsKey(pluginCopy.devices[0]?.serial ?? ""),
                ggsKey(Object.keys(pluginCopy.samples)[0]?.split(":")[0] ?? ""),
            );

            for (const file of await walkFiles(archiveRoot)) {
                const bytes = await readFile(file);
                const text = bytes.toString("utf8").toUpperCase().replace(/:/g, "");
                assert.equal(text.includes(SERIAL_A), false, file);
                assert.equal(text.includes(SERIAL_B), false, file);
            }
            const zip = await exportArchivedGrowZip(result.archive.archiveId);
            assert.equal(zip.ok, true);
            if (!zip.ok) {
                return;
            }
            const packed = zip.bytes.toString("utf8").toUpperCase().replace(/:/g, "");
            assert.equal(packed.includes(SERIAL_A), false);
            assert.equal(packed.includes(SERIAL_B), false);
        });
    });

    it("keeps only declared public metrics in archived series and state", async () => {
        await withPluginHarness(async ({dataDir, writePlugin}) => {
            await enableArchivePlugin(writePlugin, "community.example", {
                "plugins/community.example/state.json": JSON.stringify({
                    pluginId: "community.example",
                    metrics: {
                        "pv.power": {value: 4100, observedAt: "2026-04-20T12:00:00.000Z"},
                        "battery.soc": {value: 55, observedAt: "2026-04-20T12:00:00.000Z"},
                        "grid.power": {value: -200, observedAt: "2026-04-20T12:00:00.000Z"},
                        "house.power": {value: 1800, observedAt: "2026-04-20T12:00:00.000Z"},
                        "tent.power": {value: 600, observedAt: "2026-04-20T12:00:00.000Z"},
                    },
                    state: {
                        houseSelfSufficiencyPct: 61,
                        tentPower: 600,
                    },
                }, null, 2),
                "plugins/community.example/series/2026-04-20.jsonl": [
                    JSON.stringify({
                        t: "2026-04-20T12:00:00.000Z",
                        metrics: {
                            "pv.power": 4100,
                            "battery.soc": 55,
                            "grid.power": -200,
                            "house.power": 1800,
                            "flow.house.import": 12,
                            "tent.power": 600,
                        },
                    }),
                    JSON.stringify({
                        t: "2026-04-20T12:01:00.000Z",
                        metrics: {
                            "house.power": 1700,
                            "grid.power": 40,
                        },
                    }),
                    "",
                ].join("\n"),
            }, {
                publicLive: {metrics: ["pv.power", "battery.soc", "tent.power"]},
            });
            const sources: ArchiveMediaSources = {
                snapshotsDir: path.join(dataDir, "snapshots"),
                timelapseDir: path.join(dataDir, "timelapse"),
                picturesDir: path.join(dataDir, "pictures"),
            };
            await mkdir(sources.snapshotsDir, {recursive: true});
            await mkdir(sources.timelapseDir, {recursive: true});
            await mkdir(sources.picturesDir, {recursive: true});
            _resetGrowWriteLockForTests();
            const live = await getCurrentGrow();
            const result = await completeCurrentGrow({
                harvestedAt: "2026-04-20",
                yieldGrams: null,
                finalNotes: "",
                expectedGrowId: live.id,
                pluginIds: ["community.example"],
            }, sources);
            assert.equal(result.ok, true);
            if (!result.ok) {
                return;
            }
            const state = JSON.parse(await readFile(
                path.join(dataDir, "archives", result.archive.archiveId, "plugins", "community.example", "state.json"),
                "utf8",
            )) as {metrics: Record<string, {value: number}>; state: Record<string, unknown>};
            assert.deepEqual(Object.keys(state.metrics).sort(), ["battery.soc", "pv.power", "tent.power"]);
            assert.equal(state.metrics["pv.power"]?.value, 4100);
            assert.equal(state.metrics["battery.soc"]?.value, 55);
            assert.equal(state.metrics["tent.power"]?.value, 600);
            assert.equal("houseSelfSufficiencyPct" in state.state, false);
            assert.equal(state.state.tentPower, 600);

            const series = (await readFile(
                path.join(dataDir, "archives", result.archive.archiveId, "plugins", "community.example", "series", "2026-04-20.jsonl"),
                "utf8",
            )).trim().split("\n").map((line) => JSON.parse(line) as {t: string; metrics: Record<string, number>});
            assert.equal(series.length, 1);
            assert.deepEqual(series[0]?.metrics, {
                "pv.power": 4100,
                "battery.soc": 55,
                "tent.power": 600,
            });
        });
    });

    it("drops only household keys when a plugin has no publicLive declaration", async () => {
        await withPluginHarness(async ({dataDir, writePlugin}) => {
            await enableArchivePlugin(writePlugin, "community.example", {
                "plugins/community.example/state.json": JSON.stringify({
                    metrics: {
                        "pv.power": {value: 1000},
                        "grid.power": {value: 50},
                        "house.power": {value: 900},
                        "house.energy": {value: 12},
                    },
                    state: {houseSelfSufficiencyPct: 10, label: "kept"},
                }),
                "plugins/community.example/series/2026-04-20.jsonl": `${JSON.stringify({
                    t: "2026-04-20T12:00:00.000Z",
                    metrics: {"pv.power": 1000, "grid.power": 50, "house.power": 900, "flow.grid.house": 3},
                })}\n`,
            });
            const sources: ArchiveMediaSources = {
                snapshotsDir: path.join(dataDir, "snapshots"),
                timelapseDir: path.join(dataDir, "timelapse"),
                picturesDir: path.join(dataDir, "pictures"),
            };
            await mkdir(sources.snapshotsDir, {recursive: true});
            await mkdir(sources.timelapseDir, {recursive: true});
            await mkdir(sources.picturesDir, {recursive: true});
            _resetGrowWriteLockForTests();
            const live = await getCurrentGrow();
            const result = await completeCurrentGrow({
                harvestedAt: "2026-04-20",
                yieldGrams: null,
                finalNotes: "",
                expectedGrowId: live.id,
                pluginIds: ["community.example"],
            }, sources);
            assert.equal(result.ok, true);
            if (!result.ok) {
                return;
            }
            const state = JSON.parse(await readFile(
                path.join(dataDir, "archives", result.archive.archiveId, "plugins", "community.example", "state.json"),
                "utf8",
            )) as {metrics: Record<string, {value: number}>; state: Record<string, unknown>};
            assert.equal(state.metrics["pv.power"]?.value, 1000);
            assert.equal(state.metrics["grid.power"]?.value, 50);
            assert.equal("house.power" in state.metrics, false);
            assert.equal("house.energy" in state.metrics, false);
            assert.equal(state.state.label, "kept");
            const series = JSON.parse((await readFile(
                path.join(dataDir, "archives", result.archive.archiveId, "plugins", "community.example", "series", "2026-04-20.jsonl"),
                "utf8",
            )).trim()) as {metrics: Record<string, number>};
            assert.deepEqual(series.metrics, {"pv.power": 1000, "grid.power": 50});
        });
    });

    it("repairs damaged JSONL lines when a grow is finished", async () => {
        await withPluginHarness(async ({dataDir, writePlugin}) => {
            const valid = JSON.stringify({
                t: "2026-04-20T12:00:00.000Z",
                serial: SERIAL_A,
                metrics: {"pv.power": 11},
            });
            await enableArchivePlugin(writePlugin, "community.example", {
                "plugins/community.example/series/2026-04-20.jsonl": `\0\0${valid}\n{"t":"partial"`,
            });
            const sources: ArchiveMediaSources = {
                snapshotsDir: path.join(dataDir, "snapshots"),
                timelapseDir: path.join(dataDir, "timelapse"),
                picturesDir: path.join(dataDir, "pictures"),
            };
            await mkdir(sources.snapshotsDir, {recursive: true});
            await mkdir(sources.timelapseDir, {recursive: true});
            await mkdir(sources.picturesDir, {recursive: true});
            _resetGrowWriteLockForTests();
            const live = await updateCurrentGrow({name: "Jsonl Run", plant: "Basil", streamUrl: ""});
            const result = await completeCurrentGrow({
                harvestedAt: "2026-04-20",
                yieldGrams: null,
                finalNotes: "",
                expectedGrowId: live.id,
                pluginIds: ["community.example"],
            }, sources);
            assert.equal(result.ok, true);
            if (!result.ok) {
                return;
            }
            const series = await readFile(
                path.join(dataDir, "archives", result.archive.archiveId, "plugins", "community.example", "series", "2026-04-20.jsonl"),
                "utf8",
            );
            assert.equal(series.includes("\0"), false);
            assert.equal(series.includes("partial"), false);
            assert.equal(series.toUpperCase().includes(SERIAL_A), false);
            const row = JSON.parse(series.trim()) as {serial: string; metrics: Record<string, number>};
            assert.equal(row.serial, "DEVICE1");
            assert.equal(row.metrics["pv.power"], 11);
        });
    });

    it("fails finishing a grow when a broken plugin manifest has archive data", async () => {
        await withPluginHarness(async ({dataDir, pluginsDir, writePlugin}) => {
            await enableArchivePlugin(writePlugin, "community.example", {
                "plugins/community.broken/state.json": JSON.stringify({
                    metrics: {"pv.power": {value: 4}},
                }),
            });
            await mkdir(path.join(pluginsDir, "broken"), {recursive: true});
            await writeFile(path.join(pluginsDir, "broken", "plugin.json"), "{");
            const sources: ArchiveMediaSources = {
                snapshotsDir: path.join(dataDir, "snapshots"),
                timelapseDir: path.join(dataDir, "timelapse"),
                picturesDir: path.join(dataDir, "pictures"),
            };
            await mkdir(sources.snapshotsDir, {recursive: true});
            await mkdir(sources.timelapseDir, {recursive: true});
            await mkdir(sources.picturesDir, {recursive: true});
            _resetGrowWriteLockForTests();
            const live = await updateCurrentGrow({name: "Broken Manifest", plant: "Basil", streamUrl: ""});
            const result = await completeCurrentGrow({
                harvestedAt: "2026-04-20",
                yieldGrams: null,
                finalNotes: "",
                expectedGrowId: live.id,
                pluginIds: ["community.example"],
            }, sources);
            assert.equal(result.ok, false);
            assert.deepEqual(await listArchivedGrows(), []);
            assert.equal((await getCurrentGrow()).id, live.id);
        });
    });

    it("finishes a grow when a broken plugin manifest has no archive data", async () => {
        await withPluginHarness(async ({dataDir, pluginsDir, writePlugin}) => {
            await enableArchivePlugin(writePlugin, "community.example", {
                "plugins/community.example/raw.json": JSON.stringify({ok: true}),
            });
            await mkdir(path.join(pluginsDir, "broken"), {recursive: true});
            await writeFile(path.join(pluginsDir, "broken", "plugin.json"), "{");
            const sources: ArchiveMediaSources = {
                snapshotsDir: path.join(dataDir, "snapshots"),
                timelapseDir: path.join(dataDir, "timelapse"),
                picturesDir: path.join(dataDir, "pictures"),
            };
            await mkdir(sources.snapshotsDir, {recursive: true});
            await mkdir(sources.timelapseDir, {recursive: true});
            await mkdir(sources.picturesDir, {recursive: true});
            _resetGrowWriteLockForTests();
            const live = await updateCurrentGrow({name: "Unused Broken", plant: "Basil", streamUrl: ""});
            const result = await completeCurrentGrow({
                harvestedAt: "2026-04-20",
                yieldGrams: null,
                finalNotes: "",
                expectedGrowId: live.id,
                pluginIds: ["community.example"],
            }, sources);
            assert.equal(result.ok, true);
            if (!result.ok) {
                return;
            }
            assert.equal((await listArchivedGrows()).length, 1);
        });
    });

    it("leaves no visible archive and keeps live data when cleaning fails", async () => {
        await withPluginHarness(async ({dataDir, writePlugin}) => {
            await enableArchivePlugin(writePlugin, "community.example", {
                "plugins/community.example/raw.json": "{",
            });
            await writeLiveState("community.example", LIVE_STATE);
            const sources: ArchiveMediaSources = {
                snapshotsDir: path.join(dataDir, "snapshots"),
                timelapseDir: path.join(dataDir, "timelapse"),
                picturesDir: path.join(dataDir, "pictures"),
            };
            await mkdir(sources.snapshotsDir, {recursive: true});
            await mkdir(sources.timelapseDir, {recursive: true});
            await mkdir(sources.picturesDir, {recursive: true});
            await writeFile(path.join(sources.snapshotsDir, "1000.webp"), "snap");
            _resetGrowWriteLockForTests();
            const live = await updateCurrentGrow({name: "Keep Live", plant: "Basil", streamUrl: ""});
            const result = await completeCurrentGrow({
                harvestedAt: "2026-04-20",
                yieldGrams: null,
                finalNotes: "",
                expectedGrowId: live.id,
                pluginIds: ["community.example"],
            }, sources);
            assert.equal(result.ok, false);
            assert.deepEqual(await listArchivedGrows(), []);
            const archivesRoot = path.join(dataDir, "archives");
            const leftover = await readdir(archivesRoot).catch(() => []);
            assert.deepEqual(leftover.filter((name) => !name.startsWith(".")), []);
            assert.equal((await getCurrentGrow()).id, live.id);
            assert.equal((await getCurrentGrow()).name, "Keep Live");
            const stored = JSON.parse(await readFile(pluginStateFile("community.example"), "utf8")) as {
                state: typeof LIVE_STATE;
            };
            assert.equal(stored.state.devices[0]?.serial, SERIAL_A);
            assert.equal(await readFile(path.join(sources.snapshotsDir, "1000.webp"), "utf8"), "snap");
        });
    });
});
