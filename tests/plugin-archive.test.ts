import assert from "node:assert/strict";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {describe, it} from "node:test";
import {parseCompleteGrowForm} from "../lib/admin/parse-grow-form.ts";
import {
    completeCurrentGrow,
    getArchivedGrow,
    getArchiveHarvestFiles,
    reopenArchivedGrow,
    type ArchiveMediaSources,
} from "../lib/archives.ts";
import {resolveArchiveView} from "../lib/archive-view.ts";
import {exportArchivedGrowZip} from "../lib/archive-export.ts";
import {getCurrentGrow, updateCurrentGrow} from "../lib/db.ts";
import {_resetGrowWriteLockForTests} from "../lib/grow-write-lock.ts";
import {normalizePluginGrowArchive} from "../lib/plugins/archive-contract.ts";
import {_resetDiscoveryCacheForTests} from "../lib/plugins/discovery.ts";
import {enablePlugin} from "../lib/plugins/registry.ts";
import {buildZipStore} from "../lib/zip-store.ts";
import {SAMPLE_MANIFEST, withPluginHarness} from "./plugins/helpers.ts";

type TempEnv = {
    root: string;
    sources: ArchiveMediaSources;
};

async function withTempEnv<T>(fn: (env: TempEnv) => Promise<T>): Promise<T> {
    const root = await mkdtemp(path.join(os.tmpdir(), "growcast-plugin-archive-"));
    const dataDir = path.join(root, "data");
    const sources: ArchiveMediaSources = {
        snapshotsDir: path.join(root, "snapshots"),
        timelapseDir: path.join(root, "timelapse"),
        picturesDir: path.join(root, "pictures"),
    };
    await mkdir(dataDir, {recursive: true});
    await mkdir(sources.snapshotsDir, {recursive: true});
    await mkdir(sources.timelapseDir, {recursive: true});
    await mkdir(sources.picturesDir, {recursive: true});
    const previous = process.env.GROWCAST_DATA_DIR;
    process.env.GROWCAST_DATA_DIR = dataDir;
    _resetGrowWriteLockForTests();
    try {
        return await fn({root, sources});
    } finally {
        _resetGrowWriteLockForTests();
        if (previous === undefined) {
            delete process.env.GROWCAST_DATA_DIR;
        } else {
            process.env.GROWCAST_DATA_DIR = previous;
        }
        await rm(root, {recursive: true, force: true});
    }
}

const ARCHIVE_HOST = `
export async function archiveGrow(ctx) {
  const {mkdir, writeFile} = await import("node:fs/promises");
  const {join} = await import("node:path");
  const dir = join(ctx.destDir, "plugins", "community.example");
  await mkdir(dir, {recursive: true});
  await writeFile(join(dir, "raw.json"), JSON.stringify({ok: true, growId: ctx.growId}));
  return {
    version: 1,
    pluginId: "community.example",
    pluginName: "Example",
    title: "Example",
    files: ["plugins/community.example/raw.json"],
    widgets: [{id: "stat", kind: "stats", title: "Example", stats: [{label: "Kept", value: "yes"}]}],
  };
}
`;

async function enableExamplePlugin(
    writePlugin: (folder: string, manifest: unknown, extra?: Record<string, string>) => Promise<string>,
): Promise<void> {
    await writePlugin("example", {
        ...SAMPLE_MANIFEST,
        hostModule: "host/index.ts",
    }, {
        "host/index.ts": ARCHIVE_HOST,
    });
    _resetDiscoveryCacheForTests();
    await enablePlugin("community.example");
}

describe("plugin archive contract", () => {
    it("drops empty widgets and untrusted plugin ids", () => {
        const normalized = normalizePluginGrowArchive({
            title: "Climate",
            files: ["plugins/community.example/raw.json", "../escape"],
            widgets: [
                {id: "empty", kind: "stats", title: "Empty", stats: []},
                {id: "ok", kind: "stats", title: "Totals", stats: [{label: "kWh", value: "12"}]},
            ],
        }, "community.example", "Example");
        assert.ok(normalized);
        assert.equal(normalized.pluginId, "community.example");
        assert.equal(normalized.widgets.length, 1);
        assert.equal(normalized.widgets[0].id, "ok");
        assert.deepEqual(normalized.files, ["plugins/community.example/raw.json"]);
        assert.equal(normalizePluginGrowArchive({widgets: []}, "not-an-id", "X"), null);
    });

    it("parses harvest fields and selected plugin ids", () => {
        const form = new FormData();
        form.set("harvestedAt", "2026-04-20");
        form.set("wetWeightGrams", "400");
        form.set("dryWeightGrams", "120");
        form.set("dryingDays", "10");
        form.set("rating", "5");
        form.set("finalNotes", "dense");
        form.set("archivePluginsSubmitted", "1");
        form.append("archivePlugin", "growcast.solar");
        form.append("archivePlugin", "../nope");
        form.append("archiveDataset", "growcast.solar::series");
        form.append("archiveDataset", "growcast.ggs::climate");
        form.append("archiveDataset", "not-a-plugin::climate");
        assert.deepEqual(parseCompleteGrowForm(form), {
            harvestedAt: "2026-04-20",
            yieldGrams: 120,
            wetWeightGrams: 400,
            dryWeightGrams: 120,
            dryingDays: 10,
            rating: 5,
            finalNotes: "dense",
            pluginIds: ["growcast.solar", "growcast.ggs"],
            pluginDatasets: {
                "growcast.solar": ["series"],
                "growcast.ggs": ["climate"],
            },
        });
    });

    it("keeps history widgets that point at listed files", () => {
        const normalized = normalizePluginGrowArchive({
            title: "Climate",
            files: ["plugins/community.example/climate.json"],
            datasets: ["climate", "nope!"],
            widgets: [{
                id: "hist",
                kind: "history",
                title: "Climate history",
                file: "plugins/community.example/climate.json",
                format: "climate-days",
                ranges: ["day", "grow"],
                series: [{key: "tempC", label: "Temperature"}],
            }],
        }, "community.example", "Example");
        assert.ok(normalized);
        assert.deepEqual(normalized.datasets, ["climate"]);
        assert.equal(normalized.widgets[0]?.kind, "history");
        if (normalized.widgets[0]?.kind === "history") {
            assert.equal(normalized.widgets[0].format, "climate-days");
            assert.deepEqual(normalized.widgets[0].ranges, ["day", "grow"]);
        }
    });

    it("stores harvest weights and plugin archives when a plugin is selected", async () => {
        await withPluginHarness(async ({dataDir, writePlugin}) => {
            await enableExamplePlugin(writePlugin);
            const sources: ArchiveMediaSources = {
                snapshotsDir: path.join(dataDir, "snapshots"),
                timelapseDir: path.join(dataDir, "timelapse"),
                picturesDir: path.join(dataDir, "pictures"),
            };
            await mkdir(sources.snapshotsDir, {recursive: true});
            await mkdir(sources.timelapseDir, {recursive: true});
            await mkdir(sources.picturesDir, {recursive: true});
            _resetGrowWriteLockForTests();
            const live = await updateCurrentGrow({name: "Plugin Run", plant: "Basil", streamUrl: ""});
            const result = await completeCurrentGrow({
                harvestedAt: "2026-04-20",
                yieldGrams: null,
                wetWeightGrams: 200,
                dryWeightGrams: 80,
                dryingDays: 8,
                rating: 4,
                finalNotes: "ok",
                expectedGrowId: live.id,
                pluginIds: ["community.example"],
                harvestPhotos: [{bytes: Buffer.from("not-an-image"), extension: "webp"}],
            }, sources);
            assert.equal(result.ok, true);
            if (!result.ok) {
                return;
            }
            assert.equal(result.archive.completion.wetWeightGrams, 200);
            assert.equal(result.archive.completion.dryWeightGrams, 80);
            assert.equal(result.archive.completion.yieldGrams, 80);
            assert.equal(result.archive.completion.dryingDays, 8);
            assert.equal(result.archive.completion.rating, 4);
            assert.equal(result.archive.media.harvestCount, 1);
            assert.equal(result.archive.pluginArchives.length, 1);
            assert.equal(result.archive.pluginArchives[0].pluginId, "community.example");
            const loaded = await getArchivedGrow(result.archive.archiveId);
            assert.equal(loaded?.pluginArchives[0]?.widgets[0]?.kind, "stats");
            const harvestFiles = await getArchiveHarvestFiles(result.archive.archiveId);
            assert.equal(harvestFiles.length, 1);
            assert.match(harvestFiles[0] ?? "", /\.webp$/);
            const raw = JSON.parse(
                await readFile(
                    path.join(dataDir, "archives", result.archive.archiveId, "plugins", "community.example", "raw.json"),
                    "utf8",
                ),
            ) as {ok: boolean; growId: string};
            assert.equal(raw.ok, true);
            assert.equal(raw.growId, live.id);
        });
    });

    it("archives only the datasets the operator selected", async () => {
        await withPluginHarness(async ({dataDir, writePlugin}) => {
            await writePlugin("example", {
                ...SAMPLE_MANIFEST,
                hostModule: "host/index.ts",
            }, {
                "host/index.ts": `
export function archiveDatasets() {
  return [
    {id: "one", label: "One", description: "First set", defaultOn: true},
    {id: "two", label: "Two", description: "Second set", defaultOn: true},
  ];
}
export async function archiveGrow(ctx) {
  const {mkdir, writeFile} = await import("node:fs/promises");
  const {join} = await import("node:path");
  const dir = join(ctx.destDir, "plugins", "community.example");
  await mkdir(dir, {recursive: true});
  await writeFile(join(dir, "raw.json"), JSON.stringify({datasets: ctx.datasets}));
  return {
    version: 1,
    pluginId: "community.example",
    pluginName: "Example",
    title: "Example",
    files: ["plugins/community.example/raw.json"],
    datasets: ctx.datasets,
    widgets: ctx.datasets.includes("one")
      ? [{id: "stat", kind: "stats", title: "One", stats: [{label: "Kept", value: "one"}]}]
      : [],
  };
}
`,
            });
            _resetDiscoveryCacheForTests();
            await enablePlugin("community.example");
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
                pluginDatasets: {"community.example": ["one"]},
            }, sources);
            assert.equal(result.ok, true);
            if (!result.ok) {
                return;
            }
            assert.deepEqual(result.archive.pluginArchives[0]?.datasets, ["one"]);
            const raw = JSON.parse(
                await readFile(
                    path.join(dataDir, "archives", result.archive.archiveId, "plugins", "community.example", "raw.json"),
                    "utf8",
                ),
            ) as {datasets: string[]};
            assert.deepEqual(raw.datasets, ["one"]);
        });
    });

    it("skips a plugin that was unchecked", async () => {
        await withPluginHarness(async ({dataDir, writePlugin}) => {
            await enableExamplePlugin(writePlugin);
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
                pluginIds: [],
            }, sources);
            assert.equal(result.ok, true);
            if (!result.ok) {
                return;
            }
            assert.deepEqual(result.archive.pluginArchives, []);
        });
    });

    it("loads a legacy archive without pluginArchives or harvest fields", async () => {
        await withTempEnv(async ({root}) => {
            const archiveId = "2026-04-20-legacy-run";
            const dir = path.join(root, "data", "archives", archiveId);
            await mkdir(path.join(dir, "snapshots"), {recursive: true});
            await writeFile(path.join(dir, "snapshots", "1000.webp"), "img");
            await writeFile(
                path.join(dir, "grow.json"),
                JSON.stringify({
                    archiveId,
                    archivedAt: "2026-04-20T12:00:00.000Z",
                    completion: {harvestedAt: "2026-04-20", yieldGrams: 50, finalNotes: "old"},
                    media: {snapshotCount: 1, hasTimelapse: false, pictureCount: 0},
                    grow: {id: "grow-001", name: "Legacy", plant: "Basil"},
                }),
            );
            await writeFile(
                path.join(dir, "climate.json"),
                JSON.stringify({
                    days: {
                        "2026-04-01": {
                            points: [{t: "2026-04-01T12:00:00.000Z", tempC: 24, humidityPct: 60, vpd: 1, co2: null, ppfd: null, isDay: true}],
                        },
                    },
                }),
            );
            const loaded = await getArchivedGrow(archiveId);
            assert.ok(loaded);
            assert.equal(loaded.completion.dryWeightGrams, 50);
            assert.equal(loaded.completion.wetWeightGrams, null);
            assert.deepEqual(loaded.pluginArchives, []);
            const view = await resolveArchiveView(loaded);
            assert.ok(view.extraWidgets.some((widget) => widget.kind === "stats"));
            assert.ok(view.extraWidgets.some((widget) => widget.kind === "gallery"));
        });
    });

    it("exports a zip and can reopen an archive as the current grow", async () => {
        await withTempEnv(async ({sources}) => {
            const live = await updateCurrentGrow({name: "Zip Run", plant: "Mint", streamUrl: ""});
            await writeFile(path.join(sources.picturesDir, "hero.jpeg"), "pic");
            const result = await completeCurrentGrow({
                harvestedAt: "2026-04-20",
                yieldGrams: 10,
                finalNotes: "zip",
                expectedGrowId: live.id,
            }, sources);
            assert.equal(result.ok, true);
            if (!result.ok) {
                return;
            }
            const zip = await exportArchivedGrowZip(result.archive.archiveId);
            assert.equal(zip.ok, true);
            if (!zip.ok) {
                return;
            }
            assert.match(zip.filename, /\.zip$/);
            assert.ok(zip.bytes.length > 30);
            const packed = buildZipStore([{name: "a.txt", data: Buffer.from("hello")}]);
            assert.equal(packed.subarray(0, 2).toString(), "PK");
            const reopened = await reopenArchivedGrow(result.archive.archiveId);
            assert.equal(reopened.ok, true);
            if (!reopened.ok) {
                return;
            }
            const current = await getCurrentGrow();
            assert.equal(current.name, "Zip Run");
            assert.equal(current.plant, "Mint");
        });
    });
});
