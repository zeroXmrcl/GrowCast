import {mkdir, writeFile} from "node:fs/promises";
import path from "node:path";
import {asBoolean, asNumber, asString, isRecord} from "@/lib/coerce";
import {isArchiveDatasetId} from "@/lib/plugins/archive-datasets";
import {isPluginId} from "@/lib/plugins/ids";
import type {
    ArchiveAiDay,
    ArchiveGalleryItem,
    ArchiveHistoryFormat,
    ArchiveHistoryRange,
    ArchiveHistorySeries,
    ArchiveSeriesLine,
    ArchiveStat,
    ArchiveTableColumn,
    ArchiveTableRow,
    ArchiveWidget,
    PluginGrowArchive,
} from "@/lib/plugins/types";
import {PLUGIN_GROW_ARCHIVE_VERSION} from "@/lib/plugins/types";

const MAX_WIDGETS = 32;
const MAX_STATS = 24;
const MAX_SERIES_LINES = 12;
const MAX_SERIES_POINTS = 400;
const MAX_GALLERY_ITEMS = 400;
const MAX_AI_DAYS = 400;
const MAX_FILES = 2000;
const MAX_TEXT = 20_000;

export {PLUGIN_GROW_ARCHIVE_VERSION};

export function pluginArchiveDir(destDir: string, pluginId: string): string {
    return path.join(destDir, "plugins", pluginId);
}

export function pluginArchiveRelative(pluginId: string, relativePath: string): string {
    return path.posix.join("plugins", pluginId, relativePath.split(path.sep).join("/"));
}

function containedUnder(root: string, candidate: string): boolean {
    const resolvedRoot = path.resolve(root);
    const resolved = path.resolve(candidate);
    return resolved === resolvedRoot || resolved.startsWith(`${resolvedRoot}${path.sep}`);
}

export async function writePluginArchiveFile(
    destDir: string,
    pluginId: string,
    relativePath: string,
    contents: string | Buffer,
): Promise<string> {
    if (!isPluginId(pluginId)) {
        throw new Error("invalid_plugin_id");
    }
    const root = pluginArchiveDir(destDir, pluginId);
    const dest = path.resolve(root, relativePath);
    if (!containedUnder(root, dest)) {
        throw new Error("archive_path_escape");
    }
    await mkdir(path.dirname(dest), {recursive: true});
    await writeFile(dest, contents);
    return pluginArchiveRelative(pluginId, path.relative(root, dest).split(path.sep).join("/"));
}

function finiteNumber(value: unknown): number | null {
    if (typeof value === "number" && Number.isFinite(value)) {
        return value;
    }
    return null;
}

function clipText(value: string, max = MAX_TEXT): string {
    return value.length > max ? value.slice(0, max) : value;
}

function normalizeStat(raw: unknown): ArchiveStat | null {
    if (!isRecord(raw)) {
        return null;
    }
    const label = asString(raw.label).trim();
    const value = asString(raw.value).trim();
    if (!label || !value) {
        return null;
    }
    const hint = asString(raw.hint).trim();
    return hint ? {label, value, hint} : {label, value};
}

function normalizeSeriesLine(raw: unknown): ArchiveSeriesLine | null {
    if (!isRecord(raw) || !Array.isArray(raw.points)) {
        return null;
    }
    const key = asString(raw.key).trim() || asString(raw.label).trim();
    const label = asString(raw.label).trim() || key;
    if (!key || !label) {
        return null;
    }
    const points = raw.points
        .slice(0, MAX_SERIES_POINTS)
        .map((point) => {
            if (!isRecord(point) || typeof point.t !== "string") {
                return null;
            }
            return {t: point.t, value: finiteNumber(point.value)};
        })
        .filter((point): point is ArchiveSeriesLine["points"][number] => point !== null);
    if (points.length === 0) {
        return null;
    }
    const line: ArchiveSeriesLine = {key, label, points};
    const color = asString(raw.color).trim();
    const unit = asString(raw.unit).trim();
    if (color) {
        line.color = color;
    }
    if (unit) {
        line.unit = unit;
    }
    return line;
}

function normalizeGalleryItem(raw: unknown): ArchiveGalleryItem | null {
    if (!isRecord(raw)) {
        return null;
    }
    const src = asString(raw.src).trim().replace(/^\/+/, "");
    if (!src || src.includes("..") || src.includes("\\") || src.startsWith("/")) {
        return null;
    }
    const alt = asString(raw.alt).trim();
    return alt ? {src, alt} : {src};
}

const HISTORY_FORMATS = new Set<ArchiveHistoryFormat>([
    "climate-days",
    "energy-series",
    "solar-split",
    "duty-grid",
    "water-bars",
]);

const HISTORY_RANGES = new Set<ArchiveHistoryRange>(["day", "week", "grow"]);

function normalizeHistoryRanges(raw: unknown): ArchiveHistoryRange[] {
    if (!Array.isArray(raw)) {
        return ["day", "week", "grow"];
    }
    const out: ArchiveHistoryRange[] = [];
    for (const item of raw) {
        const value = asString(item).trim() as ArchiveHistoryRange;
        if (HISTORY_RANGES.has(value) && !out.includes(value)) {
            out.push(value);
        }
    }
    return out;
}

function normalizeHistorySeries(raw: unknown): ArchiveHistorySeries | null {
    if (!isRecord(raw)) {
        return null;
    }
    const key = asString(raw.key).trim() || asString(raw.label).trim();
    const label = asString(raw.label).trim() || key;
    if (!key || !label) {
        return null;
    }
    const line: ArchiveHistorySeries = {key, label};
    const color = asString(raw.color).trim();
    const unit = asString(raw.unit).trim();
    if (color) {
        line.color = color;
    }
    if (unit) {
        line.unit = unit;
    }
    return line;
}

function normalizeTableColumn(raw: unknown): ArchiveTableColumn | null {
    if (typeof raw === "string") {
        const label = raw.trim();
        return label ? {key: label, label} : null;
    }
    if (!isRecord(raw)) {
        return null;
    }
    const key = asString(raw.key).trim() || asString(raw.label).trim();
    const label = asString(raw.label).trim() || key;
    return key && label ? {key, label} : null;
}

function normalizeTableRow(raw: unknown, columns: ArchiveTableColumn[]): ArchiveTableRow | null {
    if (!isRecord(raw)) {
        return null;
    }
    const source = isRecord(raw.cells) ? raw.cells : raw;
    const cells: Record<string, string> = {};
    for (const column of columns) {
        const value = asString(source[column.key]).trim();
        if (value) {
            cells[column.key] = value;
        }
    }
    return Object.keys(cells).length > 0 ? {cells} : null;
}

function normalizeAiDay(raw: unknown): ArchiveAiDay | null {
    if (!isRecord(raw)) {
        return null;
    }
    const date = asString(raw.date).trim();
    const headline = asString(raw.headline).trim();
    if (!date) {
        return null;
    }
    const recommendations = Array.isArray(raw.recommendations)
        ? raw.recommendations
              .map((item) => asString(item).trim())
              .filter(Boolean)
              .slice(0, 8)
        : [];
    return {
        date,
        score: asNumber(raw.score, 0),
        rating: asString(raw.rating).trim(),
        headline,
        summary: clipText(asString(raw.summary)),
        recommendations,
    };
}

function widgetHasContent(widget: ArchiveWidget): boolean {
    switch (widget.kind) {
        case "stats":
            return widget.stats.length > 0;
        case "note":
            return widget.text.trim().length > 0;
        case "markdown":
            return widget.markdown.trim().length > 0;
        case "series":
            return widget.series.length > 0;
        case "gallery":
            return widget.items.length > 0;
        case "video":
            return widget.src.trim().length > 0;
        case "ai-days":
            return widget.days.length > 0;
        case "history":
            return widget.file.trim().length > 0;
        case "table":
            return widget.columns.length > 0 && widget.rows.length > 0;
        default:
            return false;
    }
}

function normalizeWidget(raw: unknown, index: number): ArchiveWidget | null {
    if (!isRecord(raw)) {
        return null;
    }
    const kind = asString(raw.kind).trim();
    const title = asString(raw.title).trim() || "Archive";
    const id = asString(raw.id).trim() || `widget-${index}`;
    const order = typeof raw.order === "number" && Number.isFinite(raw.order) ? raw.order : index;
    if (kind === "stats") {
        const stats = Array.isArray(raw.stats)
            ? raw.stats.map(normalizeStat).filter((item): item is ArchiveStat => item !== null).slice(0, MAX_STATS)
            : [];
        return {id, kind: "stats", title, order, stats};
    }
    if (kind === "note") {
        return {id, kind: "note", title, order, text: clipText(asString(raw.text))};
    }
    if (kind === "markdown") {
        return {id, kind: "markdown", title, order, markdown: clipText(asString(raw.markdown))};
    }
    if (kind === "series") {
        const series = Array.isArray(raw.series)
            ? raw.series
                  .map(normalizeSeriesLine)
                  .filter((item): item is ArchiveSeriesLine => item !== null)
                  .slice(0, MAX_SERIES_LINES)
            : [];
        const unit = asString(raw.unit).trim();
        return {
            id,
            kind: "series",
            title,
            order,
            stacked: asBoolean(raw.stacked, false) || undefined,
            ...(unit ? {unit} : {}),
            series,
        };
    }
    if (kind === "gallery") {
        const items = Array.isArray(raw.items)
            ? raw.items
                  .map(normalizeGalleryItem)
                  .filter((item): item is ArchiveGalleryItem => item !== null)
                  .slice(0, MAX_GALLERY_ITEMS)
            : [];
        return {id, kind: "gallery", title, order, items};
    }
    if (kind === "video") {
        const src = asString(raw.src).trim().replace(/^\/+/, "");
        if (!src || src.includes("..")) {
            return null;
        }
        return {id, kind: "video", title, order, src};
    }
    if (kind === "ai-days") {
        const days = Array.isArray(raw.days)
            ? raw.days.map(normalizeAiDay).filter((item): item is ArchiveAiDay => item !== null).slice(0, MAX_AI_DAYS)
            : [];
        return {id, kind: "ai-days", title, order, days};
    }
    if (kind === "history") {
        const file = asString(raw.file).trim().replace(/^\/+/, "").split(path.sep).join("/");
        const format = asString(raw.format).trim() as ArchiveHistoryFormat;
        if (!file || file.includes("..") || !HISTORY_FORMATS.has(format)) {
            return null;
        }
        const ranges = normalizeHistoryRanges(raw.ranges);
        const historySeries = Array.isArray(raw.series)
            ? raw.series.map(normalizeHistorySeries).filter((item): item is ArchiveHistorySeries => item !== null)
            : [];
        const unit = asString(raw.unit).trim();
        const jsonPath = asString(raw.path).trim();
        return {
            id,
            kind: "history",
            title,
            order,
            file,
            format,
            ...(ranges.length > 0 ? {ranges} : {}),
            ...(historySeries.length > 0 ? {series: historySeries} : {}),
            stacked: asBoolean(raw.stacked, false) || undefined,
            ...(unit ? {unit} : {}),
            ...(jsonPath && !jsonPath.includes(".") ? {path: jsonPath} : {}),
        };
    }
    if (kind === "table") {
        const columns = Array.isArray(raw.columns)
            ? raw.columns.map(normalizeTableColumn).filter((item): item is ArchiveTableColumn => item !== null).slice(0, 8)
            : [];
        const rows = Array.isArray(raw.rows)
            ? raw.rows.map((row) => normalizeTableRow(row, columns)).filter((item): item is ArchiveTableRow => item !== null).slice(0, MAX_STATS)
            : [];
        return {id, kind: "table", title, order, columns, rows};
    }
    return null;
}

function normalizeFiles(raw: unknown): string[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    const files: string[] = [];
    for (const item of raw) {
        const value = asString(item).trim().replace(/^\/+/, "").split(path.sep).join("/");
        if (!value || value.includes("..") || value.startsWith("/") || value.includes("\\")) {
            continue;
        }
        files.push(value);
        if (files.length >= MAX_FILES) {
            break;
        }
    }
    return files;
}

export function normalizePluginGrowArchive(
    raw: unknown,
    pluginId: string,
    pluginName: string,
): PluginGrowArchive | null {
    if (!isPluginId(pluginId) || raw == null) {
        return null;
    }
    if (!isRecord(raw)) {
        return null;
    }
    const widgets = Array.isArray(raw.widgets)
        ? raw.widgets
              .map(normalizeWidget)
              .filter((item): item is ArchiveWidget => item !== null && widgetHasContent(item))
              .slice(0, MAX_WIDGETS)
              .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        : [];
    const files = normalizeFiles(raw.files);
    if (widgets.length === 0 && files.length === 0) {
        return null;
    }
    const title = asString(raw.title).trim() || pluginName || pluginId;
    const datasets = Array.isArray(raw.datasets)
        ? [...new Set(raw.datasets.map((item) => asString(item).trim()).filter(isArchiveDatasetId))].slice(0, 16)
        : [];
    return {
        version: PLUGIN_GROW_ARCHIVE_VERSION,
        pluginId,
        pluginName: pluginName || asString(raw.pluginName).trim() || pluginId,
        title,
        files,
        widgets,
        ...(datasets.length > 0 ? {datasets} : {}),
    };
}

export function normalizePluginGrowArchives(raw: unknown): PluginGrowArchive[] {
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw
        .map((item) => {
            if (!isRecord(item)) {
                return null;
            }
            const pluginId = asString(item.pluginId).trim();
            const pluginName = asString(item.pluginName).trim() || pluginId;
            return normalizePluginGrowArchive(item, pluginId, pluginName);
        })
        .filter((item): item is PluginGrowArchive => item !== null);
}
