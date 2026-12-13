import type {ArchiveEditInput, CompleteGrowInput} from "@/lib/archives";
import type {GrowUpdateInput} from "@/lib/db";
import {parseArchiveDatasetKey} from "@/lib/plugins/archive-datasets";
import {isPluginId} from "@/lib/plugins/ids";
import {parseOverlayLayout} from "@/lib/overlay-layout";
import {parseOverlayStream} from "@/lib/overlay-stream";
import {parseOverlayScalePct} from "@/lib/overlay-scale";
import {normalizeOptionalHttpUrl} from "@/lib/url-policy";
import {parseClimateTick, parseDevicesDesign} from "@/lib/overlay-tick";

export type AdminSettingsFormResult = {
    grow: GrowUpdateInput;
    expectedGrowId?: string;
};

function fieldString(formData: FormData, name: string, fallback = ""): string {
    return String(formData.get(name) ?? fallback);
}

function toNumber(value: FormDataEntryValue | null, fallback = 0): number {
    const parsed = Number(value ?? fallback);
    return Number.isFinite(parsed) ? parsed : fallback;
}

function toOptionalNumber(value: FormDataEntryValue | null): number | null {
    const text = String(value ?? "").trim();
    if (text.length === 0) {
        return null;
    }
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
}

function safeUrl(raw: FormDataEntryValue | null): string {
    const normalized = normalizeOptionalHttpUrl(String(raw ?? ""));
    return normalized ?? "";
}

function expectedGrowIdFrom(formData: FormData): Pick<AdminSettingsFormResult, "expectedGrowId"> {
    const expectedGrowId = fieldString(formData, "growId").trim();
    return expectedGrowId.length > 0 ? {expectedGrowId} : {};
}

export function parseAdminSettingsForm(formData: FormData): AdminSettingsFormResult {
    const grow: GrowUpdateInput = {
        name: fieldString(formData, "name"),
        showSettingsLink: formData.get("showSettingsLink") === "on",
        plant: fieldString(formData, "plant"),
        plantAmount: toNumber(formData.get("plantAmount"), 0),
        details: {
            strain: fieldString(formData, "strain"),
            stage: fieldString(formData, "stage"),
            seededAt: fieldString(formData, "seededAt"),
            lightSchedule: fieldString(formData, "lightSchedule"),
            notes: fieldString(formData, "notes"),
        },
        growSetup: {
            setupText: fieldString(formData, "setupText"),
            growingMedium: fieldString(formData, "growingMedium"),
            potSizeLiters: toNumber(formData.get("potSizeLiters"), 0),
        },
        status: {
            health: fieldString(formData, "health", "Healthy"),
            notes: fieldString(formData, "statusNotes"),
            ...(formData.has("estimatedHarvestDate")
                ? {estimatedHarvestDate: fieldString(formData, "estimatedHarvestDate")}
                : {}),
        },
        climate: {
            temperatureDay: toNumber(formData.get("temperatureDay")),
            temperatureNight: toNumber(formData.get("temperatureNight")),
            humidityDay: toNumber(formData.get("humidityDay")),
            humidityNight: toNumber(formData.get("humidityNight")),
        },
        socials: {
            youtube: safeUrl(formData.get("youtube")),
            twitter: safeUrl(formData.get("twitter")),
            instagram: safeUrl(formData.get("instagram")),
            discordInvite: safeUrl(formData.get("discordInvite")),
            growDiaries: safeUrl(formData.get("growDiaries")),
            customWebsite: safeUrl(formData.get("customWebsite")),
        },
        showGrowName: formData.get("showGrowName") === "on",
        ...(formData.has("streamUrl") || formData.has("overlayStream") || formData.has("overlayLayout")
            ? {
                streamUrl: safeUrl(formData.get("streamUrl")),
                overlayLayout: parseOverlayLayout(formData.get("overlayLayout")),
                overlayStream: parseOverlayStream(formData.get("overlayStream")),
                overlayScalePct: parseOverlayScalePct(formData.get("overlayScalePct")),
                climateTick: parseClimateTick(formData.get("climateTick")),
                devicesDesign: parseDevicesDesign(formData.get("devicesDesign")),
            }
            : {}),
    };

    return {
        grow,
        ...expectedGrowIdFrom(formData),
    };
}

export function parseStreamSettingsForm(formData: FormData): AdminSettingsFormResult {
    const grow: GrowUpdateInput = {
        showGrowName: formData.get("showGrowName") === "on",
        streamUrl: safeUrl(formData.get("streamUrl")),
        overlayLayout: parseOverlayLayout(formData.get("overlayLayout")),
        overlayStream: parseOverlayStream(formData.get("overlayStream")),
        overlayScalePct: parseOverlayScalePct(formData.get("overlayScalePct")),
        climateTick: parseClimateTick(formData.get("climateTick")),
        devicesDesign: parseDevicesDesign(formData.get("devicesDesign")),
    };
    return {
        grow,
        ...expectedGrowIdFrom(formData),
    };
}

function parseRating(value: FormDataEntryValue | null): number | null {
    const parsed = toOptionalNumber(value);
    if (parsed === null || !Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
        return null;
    }
    return parsed;
}

export function parseCompleteGrowForm(formData: FormData): CompleteGrowInput {
    const expectedGrowId = fieldString(formData, "growId").trim();
    const dryWeightGrams = toOptionalNumber(formData.get("dryWeightGrams"))
        ?? toOptionalNumber(formData.get("yieldGrams"));
    const submitted = fieldString(formData, "archivePluginsSubmitted") === "1";
    const pluginIds = formData
        .getAll("archivePlugin")
        .map((value) => String(value).trim())
        .filter((value) => isPluginId(value));
    const pluginDatasets: Record<string, string[]> = {};
    for (const value of formData.getAll("archiveDataset")) {
        const parsed = parseArchiveDatasetKey(String(value));
        if (!parsed) {
            continue;
        }
        const current = pluginDatasets[parsed.pluginId] ?? [];
        if (!current.includes(parsed.datasetId)) {
            current.push(parsed.datasetId);
        }
        pluginDatasets[parsed.pluginId] = current;
    }
    const datasetPluginIds = Object.keys(pluginDatasets);
    const selectedPluginIds = [...new Set([...pluginIds, ...datasetPluginIds])];
    return {
        harvestedAt: fieldString(formData, "harvestedAt"),
        yieldGrams: dryWeightGrams,
        wetWeightGrams: toOptionalNumber(formData.get("wetWeightGrams")),
        dryWeightGrams,
        dryingDays: toOptionalNumber(formData.get("dryingDays")),
        rating: parseRating(formData.get("rating")),
        finalNotes: fieldString(formData, "finalNotes"),
        ...(expectedGrowId.length > 0 ? {expectedGrowId} : {}),
        ...(submitted
            ? {
                pluginIds: selectedPluginIds,
                ...(datasetPluginIds.length > 0 ? {pluginDatasets} : {}),
            }
            : {}),
    };
}

export function parseArchiveEditForm(formData: FormData): ArchiveEditInput {
    const dryWeightGrams = toOptionalNumber(formData.get("dryWeightGrams"))
        ?? toOptionalNumber(formData.get("yieldGrams"));
    return {
        name: fieldString(formData, "name"),
        plant: fieldString(formData, "plant"),
        strain: fieldString(formData, "strain"),
        seededAt: fieldString(formData, "seededAt"),
        harvestedAt: fieldString(formData, "harvestedAt"),
        yieldGrams: dryWeightGrams,
        wetWeightGrams: toOptionalNumber(formData.get("wetWeightGrams")),
        dryWeightGrams,
        dryingDays: toOptionalNumber(formData.get("dryingDays")),
        rating: parseRating(formData.get("rating")),
        finalNotes: fieldString(formData, "finalNotes"),
    };
}
