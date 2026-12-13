import {mkdir, readdir, readFile, rm, writeFile} from "node:fs/promises";
import path from "node:path";

function pluginDataRoot(): string {
    const dataDir = process.env.GROWCAST_DATA_DIR ?? path.join(process.cwd(), "data");
    return path.join(dataDir, "plugins", "growcast.ggs");
}

function climateDir(): string {
    return path.join(pluginDataRoot(), "climate", "current");
}

function energyDir(): string {
    return path.join(pluginDataRoot(), "energy", "current");
}

async function readDayFiles(dir: string): Promise<Array<{name: string; date: string; json: unknown}>> {
    let names: string[] = [];
    try {
        names = await readdir(dir);
    } catch {
        return [];
    }
    const days: Array<{name: string; date: string; json: unknown}> = [];
    for (const name of names) {
        if (!name.endsWith(".json")) {
            continue;
        }
        days.push({
            name,
            date: name.slice(0, -5),
            json: JSON.parse(await readFile(path.join(dir, name), "utf8")) as unknown,
        });
    }
    return days;
}

function average(values: number[]): number | null {
    if (values.length === 0) {
        return null;
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function wants(datasets: string[] | undefined, id: string): boolean {
    return !datasets || datasets.includes(id);
}

export function archiveDatasets() {
    return [
        {
            id: "climate",
            label: "Climate",
            description: "Temperature, humidity and VPD at native 5-minute resolution.",
            defaultOn: true,
        },
        {
            id: "energy",
            label: "Energy",
            description: "Per-device kWh, cost, runtime, power series and duty grid including alerts.",
            defaultOn: true,
        },
        {
            id: "water",
            label: "Water",
            description: "Humidifier liters and tank-empty markers.",
            defaultOn: true,
        },
    ];
}

export async function archiveGrow(ctx: {
    destDir: string;
    growId?: string;
    seededAt?: string;
    harvestedAt?: string;
    archivedAt?: string;
    archiveId?: string;
    datasets?: string[];
}): Promise<{
    version: 1;
    pluginId: string;
    pluginName: string;
    title: string;
    files: string[];
    datasets?: string[];
    widgets: Array<Record<string, unknown>>;
} | null> {
    const keepClimate = wants(ctx.datasets, "climate");
    const keepEnergy = wants(ctx.datasets, "energy");
    const keepWater = wants(ctx.datasets, "water");
    const climateDays = keepClimate ? await readDayFiles(climateDir()) : [];
    const energyDays = keepEnergy || keepWater ? await readDayFiles(energyDir()) : [];
    const files: string[] = [];
    const days: Record<string, unknown> = {};
    const temps: number[] = [];
    const humidity: number[] = [];
    const pluginDir = path.join(ctx.destDir, "plugins", "growcast.ggs");

    if (climateDays.length > 0) {
        const destClimate = path.join(pluginDir, "climate", "current");
        await mkdir(destClimate, {recursive: true});
        for (const day of climateDays) {
            days[day.date] = day.json;
            await writeFile(path.join(destClimate, day.name), JSON.stringify(day.json));
            files.push(`plugins/growcast.ggs/climate/current/${day.name}`);
            const points = day.json && typeof day.json === "object" && Array.isArray((day.json as {points?: unknown}).points)
                ? (day.json as {points: Array<{tempC?: unknown; humidityPct?: unknown}>}).points
                : [];
            for (const point of points) {
                if (typeof point.tempC === "number" && Number.isFinite(point.tempC)) {
                    temps.push(point.tempC);
                }
                if (typeof point.humidityPct === "number" && Number.isFinite(point.humidityPct)) {
                    humidity.push(point.humidityPct);
                }
            }
        }
        await mkdir(pluginDir, {recursive: true});
        await writeFile(path.join(pluginDir, "climate.json"), JSON.stringify({
            version: 1,
            growId: ctx.growId ?? "",
            days,
        }));
        files.push("plugins/growcast.ggs/climate.json");
        await writeFile(path.join(ctx.destDir, "climate.json"), JSON.stringify({days}));
        files.push("climate.json");
    }

    if (energyDays.length > 0) {
        const destEnergy = path.join(pluginDir, "energy", "current");
        await mkdir(destEnergy, {recursive: true});
        const energyDaysMap: Record<string, unknown> = {};
        for (const day of energyDays) {
            await writeFile(path.join(destEnergy, day.name), JSON.stringify(day.json));
            files.push(`plugins/growcast.ggs/energy/current/${day.name}`);
            energyDaysMap[day.date] = day.json;
        }
        const energyPayload = {
            version: 1,
            growId: ctx.growId ?? "",
            days: energyDaysMap,
        };
        await mkdir(pluginDir, {recursive: true});
        await writeFile(path.join(pluginDir, "energy.json"), JSON.stringify(energyPayload));
        files.push("plugins/growcast.ggs/energy.json");
        await writeFile(path.join(ctx.destDir, "energy.json"), JSON.stringify(energyPayload));
        const views = {
            series: {
                day: {kind: "hour", points: [] as unknown[]},
                week: {kind: "slot6h", points: [] as unknown[]},
                grow: {kind: "day", points: [] as unknown[]},
            },
            flow: {day: {columns: [], rows: []}, week: {columns: [], rows: []}, grow: {columns: [], rows: []}},
            water: {
                day: {kind: "hour", liters: 0, columns: [], cells: []},
                week: {kind: "slot6h", liters: 0, columns: [], cells: []},
                grow: {kind: "day", liters: 0, columns: [], cells: []},
            },
        };
        await writeFile(path.join(pluginDir, "views.json"), JSON.stringify(views));
        files.push("plugins/growcast.ggs/views.json");
    }

    if (files.length === 0) {
        return null;
    }

    const stats: Array<{label: string; value: string}> = [];
    const avgTemp = average(temps);
    const avgRh = average(humidity);
    if (avgTemp !== null) {
        stats.push({label: "Avg temperature", value: `${avgTemp.toFixed(1)} °C`});
    }
    if (avgRh !== null) {
        stats.push({label: "Avg humidity", value: `${avgRh.toFixed(0)}%`});
    }
    if (climateDays.length > 0) {
        stats.push({label: "Climate days", value: String(climateDays.length)});
    }
    if (energyDays.length > 0) {
        stats.push({label: "Energy days", value: String(energyDays.length)});
    }

    return {
        version: 1,
        pluginId: "growcast.ggs",
        pluginName: "GrowCast GGS",
        title: "Climate",
        files,
        datasets: ctx.datasets,
        widgets: [
            ...(keepClimate && stats.length > 0
                ? [{id: "ggs-climate-stats", kind: "stats", title: "Climate", order: 1, stats}]
                : []),
            ...(keepClimate && climateDays.length > 0
                ? [{
                    id: "ggs-climate-history",
                    kind: "history",
                    title: "Climate history",
                    order: 2,
                    file: "plugins/growcast.ggs/climate.json",
                    format: "climate-days",
                    ranges: ["day", "week", "grow"],
                    series: [
                        {key: "tempC", label: "Temperature", color: "#ea580c", unit: "C"},
                        {key: "humidityPct", label: "Humidity", color: "#0284c7", unit: "%"},
                        {key: "vpd", label: "VPD", color: "#7c3aed", unit: "kPa"},
                    ],
                }]
                : []),
            ...(keepEnergy && energyDays.length > 0
                ? [{
                    id: "ggs-energy-series",
                    kind: "history",
                    title: "Power",
                    order: 3,
                    file: "plugins/growcast.ggs/views.json",
                    format: "energy-series",
                    path: "series",
                    ranges: ["day", "week", "grow"],
                    unit: "W",
                }, {
                    id: "ggs-energy-flow",
                    kind: "history",
                    title: "Device runtime",
                    order: 4,
                    file: "plugins/growcast.ggs/views.json",
                    format: "duty-grid",
                    path: "flow",
                    ranges: ["day", "week", "grow"],
                }]
                : []),
            ...(keepWater && energyDays.length > 0
                ? [{
                    id: "ggs-water",
                    kind: "history",
                    title: "Humidifier water",
                    order: 5,
                    file: "plugins/growcast.ggs/views.json",
                    format: "water-bars",
                    path: "water",
                    ranges: ["day", "week", "grow"],
                }]
                : []),
        ],
    };
}

export async function onGrowArchived(ctx: {destDir: string}): Promise<unknown> {
    return archiveGrow(ctx);
}

export async function onGrowReset(ctx?: {datasets?: string[]}): Promise<void> {
    if (wants(ctx?.datasets, "climate")) {
        await rm(climateDir(), {recursive: true, force: true});
    }
    if (wants(ctx?.datasets, "energy") || wants(ctx?.datasets, "water")) {
        await rm(energyDir(), {recursive: true, force: true});
    }
}

export async function climatePointsForWindow(): Promise<unknown[]> {
    let names: string[] = [];
    try {
        names = await readdir(climateDir());
    } catch {
        return [];
    }
    const points: unknown[] = [];
    for (const name of names) {
        if (!name.endsWith(".json")) {
            continue;
        }
        const raw = JSON.parse(await readFile(path.join(climateDir(), name), "utf8")) as {points?: unknown};
        if (Array.isArray(raw.points)) {
            points.push(...raw.points);
        }
    }
    return points;
}
