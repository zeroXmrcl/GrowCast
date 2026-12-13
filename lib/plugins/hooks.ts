import {discoverPlugins} from "@/lib/plugins/discovery";
import {loadHostModule} from "@/lib/plugins/first-party";
import {normalizePluginGrowArchive} from "@/lib/plugins/archive-contract";
import {pluginLogger} from "@/lib/plugins/log";
import {getRegistryRecord, listRegistryRecords, pluginMayExecute} from "@/lib/plugins/registry";
import {
    defaultArchiveDataset,
    normalizeArchiveDatasets,
    selectedDatasetIds,
} from "@/lib/plugins/archive-datasets";
import type {
    PluginArchiveContext,
    PluginArchiveDataset,
    PluginClimatePoint,
    PluginGrowArchive,
    PluginHostModule,
    PluginLiveReadings,
    PluginMediaSources,
    PluginOverlayLook,
    PluginSetupResult,
} from "@/lib/plugins/types";
import {sanitizeError} from "@/lib/logging/redact";

export type ActiveHost = {
    pluginId: string;
    pluginName: string;
    host: PluginHostModule;
};

export type ArchiveCandidatePlugin = {
    pluginId: string;
    pluginName: string;
    description: string;
    datasets: PluginArchiveDataset[];
};

export type ArchivePluginSelection = {
    pluginIds?: string[];
    pluginDatasets?: Record<string, string[]>;
};

function pluginIsInstalled(record: {installedAt: string | null; status: string} | null | undefined): boolean {
    return Boolean(record?.installedAt) && record?.status !== "invalid";
}

function matchesPluginFilter(pluginId: string, pluginIds: string[] | undefined): boolean {
    return pluginIds === undefined || pluginIds.includes(pluginId);
}

function selectionPluginIds(selection?: ArchivePluginSelection | string[]): string[] | undefined {
    if (selection === undefined) {
        return undefined;
    }
    if (Array.isArray(selection)) {
        return selection;
    }
    return selection.pluginIds;
}

function requestedDatasets(
    pluginId: string,
    selection?: ArchivePluginSelection | string[],
): string[] | undefined {
    if (selection === undefined || Array.isArray(selection)) {
        return undefined;
    }
    return selection.pluginDatasets?.[pluginId];
}

async function datasetsForHost(
    item: ActiveHost,
    description: string,
): Promise<PluginArchiveDataset[]> {
    const fallback = defaultArchiveDataset(item.pluginName, description);
    if (!item.host.archiveDatasets) {
        return [fallback];
    }
    try {
        return normalizeArchiveDatasets(await item.host.archiveDatasets(), fallback);
    } catch {
        return [fallback];
    }
}

async function loadHosts(
    predicate: (record: Awaited<ReturnType<typeof listRegistryRecords>>[number] | undefined) => boolean,
): Promise<ActiveHost[]> {
    const records = await listRegistryRecords();
    const {plugins} = await discoverPlugins();
    const hosts: ActiveHost[] = [];
    for (const plugin of plugins) {
        const record = records.find((item) => item.id === plugin.manifest.id);
        if (!predicate(record)) {
            continue;
        }
        const host = await loadHostModule(plugin, record?.currentHash);
        if (host) {
            hosts.push({
                pluginId: plugin.manifest.id,
                pluginName: plugin.manifest.name,
                host,
            });
        }
    }
    return hosts;
}

export async function listActiveHosts(): Promise<ActiveHost[]> {
    return loadHosts((record) => pluginMayExecute(record));
}

export async function listInstalledHosts(): Promise<ActiveHost[]> {
    return loadHosts((record) => pluginIsInstalled(record ?? null));
}

function hasArchiveHook(host: PluginHostModule): boolean {
    return Boolean(host.archiveGrow || host.onGrowArchived || host.archiveMediaSources);
}

export async function listArchiveCandidatePlugins(): Promise<ArchiveCandidatePlugin[]> {
    const hosts = await listInstalledHosts();
    const {plugins} = await discoverPlugins();
    const out: ArchiveCandidatePlugin[] = [];
    for (const item of hosts) {
        if (!hasArchiveHook(item.host)) {
            continue;
        }
        const discovered = plugins.find((plugin) => plugin.manifest.id === item.pluginId);
        const description = discovered?.manifest.description?.trim() ?? "";
        out.push({
            pluginId: item.pluginId,
            pluginName: item.pluginName,
            description,
            datasets: await datasetsForHost(item, description),
        });
    }
    return out.sort((a, b) => a.pluginName.localeCompare(b.pluginName));
}

export async function bootActivePluginHosts(): Promise<void> {
    const hosts = await listActiveHosts();
    for (const item of hosts) {
        if (!item.host.onBoot) {
            continue;
        }
        await item.host.onBoot();
    }
}

export async function runPluginGrowArchived(
    ctx: Omit<PluginArchiveContext, "datasets">,
    selection?: ArchivePluginSelection | string[],
): Promise<PluginGrowArchive[]> {
    const hosts = await listInstalledHosts();
    const archives: PluginGrowArchive[] = [];
    const pluginIds = selectionPluginIds(selection);
    for (const item of hosts) {
        if (!matchesPluginFilter(item.pluginId, pluginIds)) {
            continue;
        }
        const hook = item.host.archiveGrow ?? item.host.onGrowArchived;
        if (!hook) {
            continue;
        }
        const datasets = selectedDatasetIds(
            await datasetsForHost(item, ""),
            requestedDatasets(item.pluginId, selection),
        );
        if (datasets.length === 0) {
            continue;
        }
        const result = await hook({...ctx, datasets});
        const normalized = normalizePluginGrowArchive(result, item.pluginId, item.pluginName);
        if (normalized) {
            archives.push(normalized);
        }
    }
    return archives;
}

export async function runPluginGrowReset(
    selection?: ArchivePluginSelection | string[],
): Promise<void> {
    const hosts = await listInstalledHosts();
    const pluginIds = selectionPluginIds(selection);
    for (const item of hosts) {
        if (!matchesPluginFilter(item.pluginId, pluginIds)) {
            continue;
        }
        if (!item.host.onGrowReset) {
            continue;
        }
        const datasets = selectedDatasetIds(
            await datasetsForHost(item, ""),
            requestedDatasets(item.pluginId, selection),
        );
        if (datasets.length === 0) {
            continue;
        }
        try {
            await item.host.onGrowReset({datasets});
        } catch (error) {
            pluginLogger().warn({
                event: "plugin.grow_reset_failed",
                plugin_id: item.pluginId,
                err: sanitizeError(error),
            });
        }
    }
}

export async function collectPluginMediaSources(
    selection?: ArchivePluginSelection | string[],
): Promise<PluginMediaSources> {
    const hosts = await listInstalledHosts();
    const pluginIds = selectionPluginIds(selection);
    const next: PluginMediaSources = {};
    for (const item of hosts) {
        if (!matchesPluginFilter(item.pluginId, pluginIds)) {
            continue;
        }
        if (!item.host.archiveMediaSources) {
            continue;
        }
        const datasets = selectedDatasetIds(
            await datasetsForHost(item, ""),
            requestedDatasets(item.pluginId, selection),
        );
        if (datasets.length === 0) {
            continue;
        }
        const sources = await item.host.archiveMediaSources({datasets});
        if (sources.snapshotsDir && !next.snapshotsDir) {
            next.snapshotsDir = sources.snapshotsDir;
        }
        if (sources.timelapseDir && !next.timelapseDir) {
            next.timelapseDir = sources.timelapseDir;
        }
    }
    return next;
}

export async function loadPluginClimatePointsForWindow(
    startMs: number,
    endMs: number,
): Promise<PluginClimatePoint[]> {
    const hosts = await listActiveHosts();
    for (const item of hosts) {
        if (item.host.climatePointsForWindow) {
            return item.host.climatePointsForWindow(startMs, endMs);
        }
    }
    return [];
}

export async function loadPluginLiveReadings(): Promise<PluginLiveReadings | null> {
    const hosts = await listActiveHosts();
    for (const item of hosts) {
        if (item.host.liveReadings) {
            return item.host.liveReadings();
        }
    }
    return null;
}

export async function loadPluginSnapshotStill(): Promise<{mime: "image/jpeg"; dataUrl: string} | null> {
    const hosts = await listActiveHosts();
    for (const item of hosts) {
        if (item.host.newestSnapshotStill) {
            return item.host.newestSnapshotStill();
        }
    }
    return null;
}

export async function loadPluginOverlayLook(): Promise<PluginOverlayLook | null> {
    const hosts = await listActiveHosts();
    for (const item of hosts) {
        if (item.host.overlayLook) {
            const look = await item.host.overlayLook();
            if (look) {
                return look;
            }
        }
    }
    return null;
}

async function loadInstallerHost(stepId: string): Promise<PluginHostModule | null> {
    const {plugins} = await discoverPlugins();
    const plugin = plugins.find((item) => item.manifest.installer?.stepId === stepId);
    if (!plugin) {
        return null;
    }
    const record = await getRegistryRecord(plugin.manifest.id);
    if (!pluginMayExecute(record)) {
        return null;
    }
    const {loadHostModule: load} = await import("@/lib/plugins/first-party");
    return load(plugin, record?.currentHash);
}

export async function runPluginSetup(stepId: string, formData: FormData): Promise<PluginSetupResult | null> {
    const host = await loadInstallerHost(stepId);
    if (!host?.handleSetup) {
        return null;
    }
    return host.handleSetup(formData);
}

export async function pluginSetupStatus(stepId: string): Promise<{complete: boolean; detail: string | null} | null> {
    const host = await loadInstallerHost(stepId);
    if (!host?.setupStatus) {
        return null;
    }
    return host.setupStatus();
}
