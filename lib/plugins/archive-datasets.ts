import {isPluginId} from "@/lib/plugins/ids";
import type {PluginArchiveDataset} from "@/lib/plugins/types";

export const ARCHIVE_DATASET_ID = /^[a-z][a-z0-9._-]{0,63}$/;
export const DEFAULT_ARCHIVE_DATASET_ID = "default";
export const MAX_ARCHIVE_DATASETS = 16;

export function isArchiveDatasetId(value: string): boolean {
    return ARCHIVE_DATASET_ID.test(value);
}

export function encodeArchiveDatasetKey(pluginId: string, datasetId: string): string {
    return `${pluginId}::${datasetId}`;
}

export function parseArchiveDatasetKey(
    value: string,
): {pluginId: string; datasetId: string} | null {
    const sep = value.lastIndexOf("::");
    if (sep <= 0) {
        return null;
    }
    const pluginId = value.slice(0, sep).trim();
    const datasetId = value.slice(sep + 2).trim();
    if (!isPluginId(pluginId) || !isArchiveDatasetId(datasetId)) {
        return null;
    }
    return {pluginId, datasetId};
}

export function defaultArchiveDataset(
    pluginName: string,
    description: string,
): PluginArchiveDataset {
    return {
        id: DEFAULT_ARCHIVE_DATASET_ID,
        label: pluginName,
        description: description.trim() || "Archive this plugin's grow data.",
        defaultOn: true,
    };
}

export function normalizeArchiveDatasets(
    raw: unknown,
    fallback: PluginArchiveDataset,
): PluginArchiveDataset[] {
    if (!Array.isArray(raw) || raw.length === 0) {
        return [fallback];
    }
    const seen = new Set<string>();
    const out: PluginArchiveDataset[] = [];
    for (const item of raw) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
            continue;
        }
        const record = item as Record<string, unknown>;
        const id = typeof record.id === "string" ? record.id.trim() : "";
        const label = typeof record.label === "string" ? record.label.trim() : "";
        if (!isArchiveDatasetId(id) || !label || seen.has(id)) {
            continue;
        }
        seen.add(id);
        const description =
            typeof record.description === "string" ? record.description.trim() : "";
        out.push({
            id,
            label,
            description: description || fallback.description,
            defaultOn: record.defaultOn === false ? false : true,
        });
        if (out.length >= MAX_ARCHIVE_DATASETS) {
            break;
        }
    }
    return out.length > 0 ? out : [fallback];
}

export function selectedDatasetIds(
    declared: PluginArchiveDataset[],
    requested: string[] | undefined,
): string[] {
    if (requested === undefined) {
        return declared.filter((item) => item.defaultOn !== false).map((item) => item.id);
    }
    const allowed = new Set(declared.map((item) => item.id));
    return [...new Set(requested.filter((id) => allowed.has(id)))];
}
