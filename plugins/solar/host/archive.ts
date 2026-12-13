import {readFile} from "node:fs/promises";
import {isUsableSeededAt} from "@/lib/ai-summary/stage";
import {isDateOnly} from "@/lib/date-only";
import {writePluginArchiveFile} from "@/lib/plugins/archive-contract";
import {readPluginConfig} from "@/lib/plugins/config";
import {pluginStateFile} from "@/lib/plugins/paths";
import {listSeriesDayFiles, readPluginSeries} from "@/lib/plugins/store";
import type {
    ArchiveHistoryRange,
    PluginArchiveContext,
    PluginArchiveDataset,
    PluginGrowArchive,
} from "@/lib/plugins/types";
import {daysInMsRange, tentSavings, zonedMidnightMs} from "./ranges";
import {buildSolarView, growCycleFromCurrent} from "./view";

const PLUGIN_ID = "growcast.solar";
const SERIES_KEYS = [
    "pv.power",
    "battery.power",
    "battery.soc",
    "grid.power",
    "house.power",
    "tent.power",
    "tent.from_solar",
    "tent.from_pv",
    "tent.from_battery",
    "tent.from_grid",
];

export function archiveDatasets(): PluginArchiveDataset[] {
    return [
        {
            id: "totals",
            label: "Solar totals",
            description: "Tent, PV and grid energy totals and savings for the grow.",
            defaultOn: true,
        },
        {
            id: "series",
            label: "Power history",
            description: "Hourly and daily tent power split (PV, battery, grid) with day, week and whole-grow ranges.",
            defaultOn: true,
        },
    ];
}

function wants(ctx: PluginArchiveContext, id: string): boolean {
    return ctx.datasets.includes(id);
}

function formatKwh(value: number | null): string | null {
    if (value === null || !Number.isFinite(value)) {
        return null;
    }
    return `${value.toFixed(1)} kWh`;
}

function formatEur(value: number | null): string | null {
    if (value === null || !Number.isFinite(value)) {
        return null;
    }
    return `${value.toFixed(2)} €`;
}

function growDays(ctx: PluginArchiveContext, timezone: string): string[] {
    const harvested = isDateOnly(ctx.harvestedAt) ? ctx.harvestedAt : ctx.archivedAt.slice(0, 10);
    const seeded = isUsableSeededAt(ctx.seededAt) ? ctx.seededAt : harvested;
    const startMs = zonedMidnightMs(seeded, timezone);
    const endMs = zonedMidnightMs(harvested, timezone) + 24 * 3_600_000;
    return daysInMsRange(startMs, endMs, timezone);
}

export async function archiveGrow(ctx: PluginArchiveContext): Promise<PluginGrowArchive | null> {
    const keepTotals = wants(ctx, "totals");
    const keepSeries = wants(ctx, "series");
    if (!keepTotals && !keepSeries) {
        return null;
    }
    const config = await readPluginConfig(PLUGIN_ID);
    const timezone = String(config.timezone || "Europe/Berlin");
    const days = growDays(ctx, timezone);
    const daySet = new Set(days);
    const files: string[] = [];
    const seriesFiles = await listSeriesDayFiles(PLUGIN_ID);
    for (const file of seriesFiles) {
        if (!daySet.has(file.day)) {
            continue;
        }
        files.push(
            await writePluginArchiveFile(
                ctx.destDir,
                PLUGIN_ID,
                `series/${file.fileName}`,
                await readFile(file.absPath),
            ),
        );
    }
    try {
        files.push(
            await writePluginArchiveFile(
                ctx.destDir,
                PLUGIN_ID,
                "state.json",
                await readFile(pluginStateFile(PLUGIN_ID)),
            ),
        );
    } catch {
        /* live state is optional */
    }
    if (files.length === 0) {
        return null;
    }

    const series = days.length === 0
        ? {}
        : await readPluginSeries(PLUGIN_ID, SERIES_KEYS, days);
    const nowMs = Date.parse(ctx.archivedAt);
    const resolvedNow = Number.isFinite(nowMs) ? nowMs : Date.now();
    const grow = {
        ...growCycleFromCurrent(ctx.seededAt, isUsableSeededAt(ctx.seededAt)),
        endedAt: isDateOnly(ctx.harvestedAt) ? ctx.harvestedAt : ctx.archivedAt.slice(0, 10),
    };
    const viewInput = {
        nowMs: resolvedNow,
        timezone,
        grow,
        config,
        liveMetrics: {},
        liveState: null,
        observedAt: ctx.archivedAt,
        stale: false,
        series,
    };
    const view = buildSolarView({...viewInput, range: "grow"});
    const dayView = buildSolarView({...viewInput, range: "24h"});
    const weekView = buildSolarView({...viewInput, range: "7d"});
    const viewsPath = await writePluginArchiveFile(
        ctx.destDir,
        PLUGIN_ID,
        "views.json",
        JSON.stringify({
            day: {buckets: dayView.buckets},
            week: {buckets: weekView.buckets},
            grow: {buckets: view.buckets},
        }),
    );
    files.push(viewsPath);

    const savings = tentSavings({
        tentFromSolarKwh: view.totals.tentFromSolarKwh,
        tentFromGridKwh: view.totals.tentFromGridKwh,
        solarKwhValueEur: view.savings.solarKwhValueEur,
        gridTariffEurPerKwh: view.savings.gridTariffEurPerKwh,
    });
    const stats = [
        formatKwh(view.totals.tentKwh) ? {label: "Tent energy", value: formatKwh(view.totals.tentKwh) as string} : null,
        formatKwh(view.totals.tentFromSolarKwh)
            ? {label: "Tent from solar", value: formatKwh(view.totals.tentFromSolarKwh) as string}
            : null,
        formatKwh(view.totals.tentFromGridKwh)
            ? {label: "Tent from grid", value: formatKwh(view.totals.tentFromGridKwh) as string}
            : null,
        formatKwh(view.totals.pvKwh) ? {label: "PV", value: formatKwh(view.totals.pvKwh) as string} : null,
        formatEur(savings.savingsEur) ? {label: "Tent savings", value: formatEur(savings.savingsEur) as string} : null,
        {label: "Series days", value: String(files.filter((name) => name.includes("/series/")).length)},
    ].filter((item): item is {label: string; value: string} => item !== null);

    return {
        version: 1,
        pluginId: PLUGIN_ID,
        pluginName: "GrowCast Solar",
        title: "Solar",
        files,
        datasets: ctx.datasets,
        widgets: [
            ...(keepTotals
                ? [{id: "solar-totals", kind: "stats" as const, title: "Solar totals", order: 1, stats}]
                : []),
            ...(keepSeries
                ? [{
                    id: "solar-history",
                    kind: "history" as const,
                    title: "Tent power split",
                    order: 2,
                    file: viewsPath,
                    format: "solar-split" as const,
                    ranges: ["day", "week", "grow"] as ArchiveHistoryRange[],
                    stacked: true,
                    unit: "W",
                    series: [
                        {key: "tentFromPvW", label: "Tent from PV", color: "#16a34a"},
                        {key: "tentFromBatteryW", label: "Tent from battery", color: "#0c7700"},
                        {key: "tentFromGridW", label: "Tent from grid", color: "#0369a1"},
                    ],
                }]
                : []),
        ],
    };
}
