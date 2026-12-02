import type {PluginPageLayout, PluginPageSpec} from "@/lib/plugins/types";

/**
 * Pages that were framed as workspace pages before manifests could say so.
 * GGS Energy is the only one. Changing GGS plugin.json would change the GGS
 * folder hash and force a re-confirm in Admin, so the host keeps this fallback
 * instead. It applies only while the page declares no `layout`; an explicit
 * `layout` in the manifest always wins. Plugin ids stay confined to
 * lib/plugins/legacy-*.ts.
 */
const LEGACY_WORKSPACE_PAGES: ReadonlyArray<{pluginId: string; pageId: string}> = [
    {pluginId: "growcast.ggs", pageId: "energy"},
];

export function effectivePageLayout(
    pluginId: string,
    page: Pick<PluginPageSpec, "id" | "layout" | "nav" | "shell" | "viewport">,
): PluginPageLayout {
    if (page.layout) {
        return page.layout;
    }
    if (page.nav === "admin" || page.shell === "none" || page.viewport === "broadcast") {
        return "site";
    }
    const legacy = LEGACY_WORKSPACE_PAGES.some((entry) => (
        entry.pluginId === pluginId && entry.pageId === page.id
    ));
    return legacy ? "workspace" : "site";
}
