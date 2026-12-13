import {readPluginConfig} from "@/lib/plugins/config";
import {discoverPlugins, findDiscoveredPlugin} from "@/lib/plugins/discovery";
import {pluginIdMatchesParam, pluginUrlSlug} from "@/lib/plugins/ids";
import {effectivePageLayout} from "@/lib/plugins/legacy-workspace";
import {pluginAssetVersion} from "@/lib/plugins/import-map";
import {getRegistryRecord, listRegistryRecords, pluginIsActive} from "@/lib/plugins/registry";
import type {PluginPageLayout, PluginPageSpec, PluginRegistryRecord, PluginWidgetSpec} from "@/lib/plugins/types";

export function isRoutablePlugin(record: PluginRegistryRecord | null): boolean {
    return pluginIsActive(record);
}

export type ResolvedPluginPage = {
    pluginId: string;
    folderName: string;
    page: PluginPageSpec;
    /** Declared layout, or the legacy fallback for pages from before manifests declared it. */
    layout: PluginPageLayout;
    public: boolean;
    assetVersion: string;
};

export type ResolvedPluginWidget = {
    pluginId: string;
    widget: PluginWidgetSpec;
    assetVersion: string;
};

function normalizePath(value: string): string {
    return value.replace(/^\/+|\/+$/g, "");
}

export async function resolvePluginParam(param: string): Promise<string | null> {
    const {plugins} = await discoverPlugins();
    const match = plugins.find((item) => pluginIdMatchesParam(item.manifest.id, param));
    return match?.manifest.id ?? null;
}

export async function resolvePluginPage(
    pluginId: string,
    pathSegments: string[] | undefined,
    kind: "site" | "admin",
): Promise<ResolvedPluginPage | null> {
    const resolvedId = await resolvePluginParam(pluginId);
    if (!resolvedId) {
        return null;
    }
    const record = await getRegistryRecord(resolvedId);
    const discovered = await findDiscoveredPlugin(resolvedId);
    if (!discovered || !isRoutablePlugin(record)) {
        return null;
    }
    const remainder = normalizePath((pathSegments ?? []).join("/"));
    const wantedNav = kind === "admin" ? "admin" : "site";
    const page = discovered.manifest.pages.find((item) => {
        if (item.nav !== wantedNav && !(kind === "site" && item.nav === "none")) {
            return false;
        }
        return normalizePath(item.path) === remainder;
    }) ?? discovered.manifest.pages.find((item) => {
        if (item.nav !== wantedNav) {
            return false;
        }
        return remainder === "" && normalizePath(item.path) === "";
    });
    if (!page) {
        return null;
    }
    return {
        pluginId: resolvedId,
        folderName: discovered.folderName,
        page,
        layout: effectivePageLayout(resolvedId, page),
        public: page.public === true && discovered.manifest.permissions.publicPages === true,
        assetVersion: pluginAssetVersion(record?.currentHash, discovered.manifest.version),
    };
}

export async function listEnabledSitePages(): Promise<ResolvedPluginPage[]> {
    const records = await listRegistryRecords();
    const {plugins} = await discoverPlugins();
    const pages: ResolvedPluginPage[] = [];
    for (const plugin of plugins) {
        const record = records.find((item) => item.id === plugin.manifest.id);
        if (!isRoutablePlugin(record ?? null)) {
            continue;
        }
        for (const page of plugin.manifest.pages) {
            if (page.nav === "site") {
                pages.push({
                    pluginId: plugin.manifest.id,
                    folderName: plugin.folderName,
                    page,
                    layout: effectivePageLayout(plugin.manifest.id, page),
                    public: page.public === true && plugin.manifest.permissions.publicPages === true,
                    assetVersion: pluginAssetVersion(record?.currentHash, plugin.manifest.version),
                });
            }
        }
    }
    return pages;
}

export async function listEnabledAdminPages(): Promise<ResolvedPluginPage[]> {
    const records = await listRegistryRecords();
    const {plugins} = await discoverPlugins();
    const pages: ResolvedPluginPage[] = [];
    for (const plugin of plugins) {
        const record = records.find((item) => item.id === plugin.manifest.id);
        if (!isRoutablePlugin(record ?? null)) {
            continue;
        }
        for (const page of plugin.manifest.pages) {
            if (page.nav === "admin") {
                pages.push({
                    pluginId: plugin.manifest.id,
                    folderName: plugin.folderName,
                    page,
                    layout: "site",
                    public: false,
                    assetVersion: pluginAssetVersion(record?.currentHash, plugin.manifest.version),
                });
            }
        }
    }
    return pages;
}

export async function widgetsForSlot(slot: PluginWidgetSpec["slots"][number]): Promise<ResolvedPluginWidget[]> {
    const records = await listRegistryRecords();
    const {plugins} = await discoverPlugins();
    const widgets: ResolvedPluginWidget[] = [];
    for (const plugin of plugins) {
        const record = records.find((item) => item.id === plugin.manifest.id);
        if (!isRoutablePlugin(record ?? null)) {
            continue;
        }
        let overlayEnabled = true;
        if (slot === "overlay" && plugin.manifest.config.overlayWidgets) {
            const config = await readPluginConfig(plugin.manifest.id);
            overlayEnabled = config.overlayWidgets === true;
        }
        for (const widget of plugin.manifest.widgets) {
            if (!widget.slots.includes(slot)) {
                continue;
            }
            if (slot === "overlay" && !overlayEnabled) {
                continue;
            }
            widgets.push({
                pluginId: plugin.manifest.id,
                widget,
                assetVersion: pluginAssetVersion(record?.currentHash, plugin.manifest.version),
            });
        }
    }
    return widgets;
}

function pluginPageHref(pluginId: string, page: PluginPageSpec): string {
    const rest = page.path.replace(/^\/+|\/+$/g, "");
    return `/p/${pluginUrlSlug(pluginId)}${rest ? `/${rest}` : ""}`;
}

/**
 * Public hrefs of the enabled plugin pages the core frames as workspace pages
 * (Dashboard camera board). Includes pages that are not in the header
 * (`nav: "none"`) because they are still routable.
 */
export async function listWorkspacePageHrefs(): Promise<string[]> {
    return (await listWorkspaceAndChromelessPages()).workspace;
}

/**
 * Hrefs of enabled plugin pages that render without the site chrome
 * (`shell: "none"`), so one persistent site shell
 * can step aside for them.
 */
export async function listChromelessPageHrefs(): Promise<string[]> {
    return (await listWorkspaceAndChromelessPages()).chromeless;
}

async function listWorkspaceAndChromelessPages(): Promise<{workspace: string[]; chromeless: string[]}> {
    const records = await listRegistryRecords();
    const {plugins} = await discoverPlugins();
    const workspace: string[] = [];
    const chromeless: string[] = [];
    for (const plugin of plugins) {
        const record = records.find((item) => item.id === plugin.manifest.id);
        if (!isRoutablePlugin(record ?? null)) {
            continue;
        }
        for (const page of plugin.manifest.pages) {
            if (page.nav === "admin") {
                continue;
            }
            const href = pluginPageHref(plugin.manifest.id, page);
            if (page.shell === "none") {
                chromeless.push(href);
            } else if (effectivePageLayout(plugin.manifest.id, page) === "workspace") {
                workspace.push(href);
            }
        }
    }
    return {workspace, chromeless};
}
