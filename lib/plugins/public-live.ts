import {findDiscoveredPlugin} from "@/lib/plugins/discovery";
import {loadHostModule} from "@/lib/plugins/first-party";
import {getRegistryRecord} from "@/lib/plugins/registry";
import {readPluginLive} from "@/lib/plugins/store";
import type {PluginLiveMetric, PluginLiveState, PluginManifest} from "@/lib/plugins/types";

function isPublicStateValue(value: unknown): value is string | number | boolean | null {
    return value === null
        || typeof value === "string"
        || typeof value === "boolean"
        || (typeof value === "number" && Number.isFinite(value));
}

export function emptyPublicLive(pluginId: string, live?: Pick<PluginLiveState, "observedAt" | "stale">): PluginLiveState {
    return {
        pluginId,
        observedAt: live?.observedAt ?? null,
        stale: live?.stale ?? true,
        metrics: {},
        state: null,
    };
}

export function filterPublicLive(manifest: PluginManifest, live: PluginLiveState): PluginLiveState {
    const allow = manifest.publicLive;
    const metrics: Record<string, PluginLiveMetric> = {};
    for (const key of allow.metrics) {
        const sample = live.metrics[key];
        if (sample) {
            metrics[key] = sample;
        }
    }
    let state: Record<string, unknown> | null = null;
    if (live.state && allow.state.length > 0) {
        const next: Record<string, unknown> = {};
        for (const key of allow.state) {
            if (!Object.prototype.hasOwnProperty.call(live.state, key)) {
                continue;
            }
            const value = live.state[key];
            if (isPublicStateValue(value)) {
                next[key] = value;
            }
        }
        if (Object.keys(next).length > 0) {
            state = next;
        }
    }
    return {
        pluginId: live.pluginId,
        observedAt: live.observedAt,
        stale: live.stale,
        metrics,
        state,
    };
}

export async function projectPublicLive(pluginId: string, live: PluginLiveState): Promise<PluginLiveState> {
    const discovered = await findDiscoveredPlugin(pluginId);
    if (!discovered) {
        return emptyPublicLive(pluginId, live);
    }
    let projected = live;
    const record = await getRegistryRecord(pluginId);
    if (record) {
        const host = await loadHostModule(discovered, record.currentHash);
        if (host?.toPublicLive) {
            try {
                projected = await host.toPublicLive(live);
            } catch {
                projected = live;
            }
        }
    }
    return filterPublicLive(discovered.manifest, projected);
}

export async function readPublicPluginLive(pluginId: string, nowMs = Date.now()): Promise<PluginLiveState> {
    return projectPublicLive(pluginId, await readPluginLive(pluginId, nowMs));
}

export function publicSeriesKeys(manifest: PluginManifest, keys: string[]): string[] {
    const allow = new Set(manifest.publicLive.metrics);
    return keys.filter((key) => allow.has(key));
}
