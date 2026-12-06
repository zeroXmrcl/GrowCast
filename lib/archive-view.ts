import {readFile} from "node:fs/promises";
import path from "node:path";
import {
    archiveMediaUrl,
    archivesDir,
    getArchiveHarvestFiles,
    getArchivePictureFiles,
    getArchiveSnapshotFiles,
    getArchiveTimelapseFile,
    isArchiveMediaKind,
    type ArchivedGrow,
} from "@/lib/archives";
import {asNumber, asString, isRecord} from "@/lib/coerce";
import type {AiSummaryArchiveFile} from "@/lib/ai-summary/archive";
import {parseAiSummaryRecord} from "@/lib/ai-summary/archive";
import type {
    ArchiveAiDay,
    ArchiveWidget,
    PluginGrowArchive,
} from "@/lib/plugins/types";
import {IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, isSafeMediaFilename} from "@/lib/safe-media-filename";

const MEDIA_EXT = {
    snapshots: IMAGE_EXTENSIONS,
    pictures: IMAGE_EXTENSIONS,
    harvest: IMAGE_EXTENSIONS,
    timelapse: VIDEO_EXTENSIONS,
} as const;

export function archiveRelativePublicUrl(archiveId: string, relativePath: string): string | null {
    const src = relativePath.trim().replace(/^\/+/, "");
    if (!src || src.includes("..") || src.includes("\\")) {
        return null;
    }
    const slash = src.indexOf("/");
    if (slash <= 0) {
        return null;
    }
    const kind = src.slice(0, slash);
    const filename = src.slice(slash + 1);
    if (!isArchiveMediaKind(kind) || filename.includes("/")) {
        return null;
    }
    const allowed = MEDIA_EXT[kind];
    if (!isSafeMediaFilename(filename, allowed)) {
        return null;
    }
    return archiveMediaUrl(archiveId, kind, filename);
}

export type ArchiveMediaItem = {
    name: string;
    url: string;
};

export type ResolvedArchiveView = {
    archive: ArchivedGrow;
    pluginSections: PluginGrowArchive[];
    extraWidgets: ArchiveWidget[];
    snapshots: ArchiveMediaItem[];
    pictures: ArchiveMediaItem[];
    harvestPhotos: ArchiveMediaItem[];
    videoUrl: string | null;
};

function widgetCoversKind(sections: PluginGrowArchive[], kind: "gallery" | "video", prefix: string): boolean {
    return sections.some((section) =>
        section.widgets.some((widget) => {
            if (kind === "video" && widget.kind === "video") {
                return widget.src.startsWith(prefix);
            }
            if (kind === "gallery" && widget.kind === "gallery") {
                return widget.items.some((item) => item.src.startsWith(prefix));
            }
            return false;
        }),
    );
}

function average(values: number[]): number | null {
    if (values.length === 0) {
        return null;
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function formatFixed(value: number | null, digits: number, unit: string): string | null {
    if (value === null) {
        return null;
    }
    return `${value.toFixed(digits)}${unit}`;
}

async function readJsonFile(filePath: string): Promise<unknown | null> {
    try {
        return JSON.parse(await readFile(filePath, "utf8")) as unknown;
    } catch {
        return null;
    }
}

function climateWidgetsFromFile(raw: unknown): ArchiveWidget[] {
    if (!isRecord(raw) || !isRecord(raw.days)) {
        return [];
    }
    const temps: number[] = [];
    const humidity: number[] = [];
    const vpd: number[] = [];
    const dailyTemp: Array<{t: string; value: number | null}> = [];
    const dailyRh: Array<{t: string; value: number | null}> = [];
    let pointCount = 0;
    for (const [date, day] of Object.entries(raw.days).sort(([a], [b]) => a.localeCompare(b))) {
        if (!isRecord(day) || !Array.isArray(day.points)) {
            continue;
        }
        const dayTemps: number[] = [];
        const dayRh: number[] = [];
        for (const point of day.points) {
            if (!isRecord(point)) {
                continue;
            }
            pointCount += 1;
            const temp = asNumber(point.tempC, Number.NaN);
            const rh = asNumber(point.humidityPct, Number.NaN);
            const v = asNumber(point.vpd, Number.NaN);
            if (Number.isFinite(temp)) {
                temps.push(temp);
                dayTemps.push(temp);
            }
            if (Number.isFinite(rh)) {
                humidity.push(rh);
                dayRh.push(rh);
            }
            if (Number.isFinite(v)) {
                vpd.push(v);
            }
        }
        dailyTemp.push({t: date, value: average(dayTemps)});
        dailyRh.push({t: date, value: average(dayRh)});
    }
    if (pointCount === 0) {
        return [];
    }
    const stats = [
        formatFixed(average(temps), 1, " °C")
            ? {label: "Avg temperature", value: formatFixed(average(temps), 1, " °C") as string}
            : null,
        formatFixed(average(humidity), 0, "%")
            ? {label: "Avg humidity", value: formatFixed(average(humidity), 0, "%") as string}
            : null,
        formatFixed(average(vpd), 2, " kPa")
            ? {label: "Avg VPD", value: formatFixed(average(vpd), 2, " kPa") as string}
            : null,
        {label: "Samples", value: String(pointCount)},
    ].filter((item): item is {label: string; value: string} => item !== null);
    const widgets: ArchiveWidget[] = [
        {id: "legacy-climate-stats", kind: "stats", title: "Climate", order: 10, stats},
    ];
    if (dailyTemp.some((point) => point.value !== null)) {
        widgets.push({
            id: "legacy-climate-series",
            kind: "series",
            title: "Daily climate",
            order: 11,
            series: [
                {key: "tempC", label: "Temperature", color: "#ea580c", unit: "°C", points: dailyTemp},
                {key: "humidityPct", label: "Humidity", color: "#0284c7", unit: "%", points: dailyRh},
            ],
        });
    }
    return widgets;
}

function aiWidgetsFromFile(raw: unknown): ArchiveWidget[] {
    if (!isRecord(raw) || !isRecord(raw.days)) {
        return [];
    }
    const days: ArchiveAiDay[] = [];
    for (const [date, value] of Object.entries(raw.days).sort(([a], [b]) => a.localeCompare(b))) {
        const record = parseAiSummaryRecord(value);
        if (!record) {
            continue;
        }
        days.push({
            date: record.date || date,
            score: record.ai.score,
            rating: record.ai.rating,
            headline: record.ai.headline,
            summary: record.ai.summary,
            recommendations: record.ai.recommendations.slice(0, 3),
        });
    }
    if (days.length === 0) {
        return [];
    }
    return [{id: "core-ai-days", kind: "ai-days", title: "AI assessments", order: 40, days}];
}

function mediaWidgets(
    archiveId: string,
    snapshots: string[],
    pictures: string[],
    harvest: string[],
    timelapse: string | null,
    pluginSections: PluginGrowArchive[],
): ArchiveWidget[] {
    const widgets: ArchiveWidget[] = [];
    if (timelapse && !widgetCoversKind(pluginSections, "video", "timelapse/")) {
        widgets.push({
            id: "core-timelapse",
            kind: "video",
            title: "Timelapse",
            order: 50,
            src: `timelapse/${timelapse}`,
        });
    }
    if (snapshots.length > 0 && !widgetCoversKind(pluginSections, "gallery", "snapshots/")) {
        widgets.push({
            id: "core-snapshots",
            kind: "gallery",
            title: "Snapshots",
            order: 51,
            items: snapshots.map((name) => ({src: `snapshots/${name}`})),
        });
    }
    if (pictures.length > 0 && !widgetCoversKind(pluginSections, "gallery", "pictures/")) {
        widgets.push({
            id: "core-pictures",
            kind: "gallery",
            title: "Pictures",
            order: 52,
            items: pictures.map((name) => ({src: `pictures/${name}`})),
        });
    }
    if (harvest.length > 0 && !widgetCoversKind(pluginSections, "gallery", "harvest/")) {
        widgets.push({
            id: "core-harvest",
            kind: "gallery",
            title: "Harvest photos",
            order: 20,
            items: harvest.map((name) => ({src: `harvest/${name}`})),
        });
    }
    void archiveId;
    return widgets;
}

export async function resolveArchiveView(archive: ArchivedGrow): Promise<ResolvedArchiveView> {
    const archiveId = archive.archiveId;
    const [snapshotFiles, pictureFiles, harvestFiles, timelapseFile] = await Promise.all([
        getArchiveSnapshotFiles(archiveId),
        getArchivePictureFiles(archiveId),
        getArchiveHarvestFiles(archiveId),
        getArchiveTimelapseFile(archiveId),
    ]);
    const extraWidgets: ArchiveWidget[] = [];
    const aiRaw = await readJsonFile(path.join(archivesDir(), archiveId, "ai-summary.json"));
    extraWidgets.push(...aiWidgetsFromFile(aiRaw as AiSummaryArchiveFile | unknown));
    if (archive.pluginArchives.length === 0) {
        const climateRaw = await readJsonFile(path.join(archivesDir(), archiveId, "climate.json"));
        extraWidgets.push(...climateWidgetsFromFile(climateRaw));
    }
    extraWidgets.push(
        ...mediaWidgets(
            archiveId,
            snapshotFiles,
            pictureFiles,
            harvestFiles,
            timelapseFile,
            archive.pluginArchives,
        ),
    );
    extraWidgets.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return {
        archive,
        pluginSections: archive.pluginArchives.filter((section) => section.widgets.length > 0),
        extraWidgets,
        snapshots: snapshotFiles.map((name) => ({
            name,
            url: archiveMediaUrl(archiveId, "snapshots", name),
        })),
        pictures: pictureFiles.map((name) => ({
            name,
            url: archiveMediaUrl(archiveId, "pictures", name),
        })),
        harvestPhotos: harvestFiles.map((name) => ({
            name,
            url: archiveMediaUrl(archiveId, "harvest", name),
        })),
        videoUrl: timelapseFile ? archiveMediaUrl(archiveId, "timelapse", timelapseFile) : null,
    };
}
