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

export async function archiveGrow(ctx: {
    destDir: string;
    growId?: string;
    seededAt?: string;
    harvestedAt?: string;
    archivedAt?: string;
    archiveId?: string;
}): Promise<{
    version: 1;
    pluginId: string;
    pluginName: string;
    title: string;
    files: string[];
    widgets: Array<Record<string, unknown>>;
} | null> {
    const climateDays = await readDayFiles(climateDir());
    const energyDays = await readDayFiles(energyDir());
    const files: string[] = [];
    const days: Record<string, unknown> = {};
    const temps: number[] = [];
    const humidity: number[] = [];
    const dailyTemp: Array<{t: string; value: number | null}> = [];

    if (climateDays.length > 0) {
        const destClimate = path.join(ctx.destDir, "plugins", "growcast.ggs", "climate", "current");
        await mkdir(destClimate, {recursive: true});
        for (const day of climateDays) {
            days[day.date] = day.json;
            await writeFile(path.join(destClimate, day.name), JSON.stringify(day.json));
            files.push(`plugins/growcast.ggs/climate/current/${day.name}`);
            const points = day.json && typeof day.json === "object" && Array.isArray((day.json as {points?: unknown}).points)
                ? (day.json as {points: Array<{tempC?: unknown; humidityPct?: unknown}>}).points
                : [];
            const dayTemps: number[] = [];
            for (const point of points) {
                if (typeof point.tempC === "number" && Number.isFinite(point.tempC)) {
                    temps.push(point.tempC);
                    dayTemps.push(point.tempC);
                }
                if (typeof point.humidityPct === "number" && Number.isFinite(point.humidityPct)) {
                    humidity.push(point.humidityPct);
                }
            }
            dailyTemp.push({t: day.date, value: average(dayTemps)});
        }
        await writeFile(path.join(ctx.destDir, "climate.json"), JSON.stringify({days}));
        files.push("climate.json");
    }

    if (energyDays.length > 0) {
        const destEnergy = path.join(ctx.destDir, "plugins", "growcast.ggs", "energy", "current");
        await mkdir(destEnergy, {recursive: true});
        for (const day of energyDays) {
            await writeFile(path.join(destEnergy, day.name), JSON.stringify(day.json));
            files.push(`plugins/growcast.ggs/energy/current/${day.name}`);
        }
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
    stats.push({label: "Climate days", value: String(climateDays.length)});
    if (energyDays.length > 0) {
        stats.push({label: "Energy days", value: String(energyDays.length)});
    }

    return {
        version: 1,
        pluginId: "growcast.ggs",
        pluginName: "GrowCast GGS",
        title: "Climate",
        files,
        widgets: [
            {id: "ggs-climate-stats", kind: "stats", title: "Climate", order: 1, stats},
            ...(dailyTemp.some((point) => point.value !== null)
                ? [{
                    id: "ggs-climate-series",
                    kind: "series",
                    title: "Daily temperature",
                    order: 2,
                    unit: "°C",
                    series: [{key: "tempC", label: "Temperature", color: "#ea580c", points: dailyTemp}],
                }]
                : []),
        ],
    };
}

export async function onGrowArchived(ctx: {destDir: string}): Promise<unknown> {
    return archiveGrow(ctx);
}

export async function onGrowReset(): Promise<void> {
    await rm(climateDir(), {recursive: true, force: true});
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
