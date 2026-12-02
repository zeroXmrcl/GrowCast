import type {ReactNode} from "react";
import SiteHeader from "@/components/site-header";
import SiteShellFrame from "@/components/site-shell-frame";
import PluginWidgets from "@/components/plugin-widgets";
import {WorkspaceNavProvider} from "@/components/workspace-nav";
import {listArchivedGrows} from "@/lib/archives";
import {cameraLookFilterCss, cameraLookTemperatureStyle} from "@/lib/camera-look";
import {readCameraLook} from "@/lib/camera-look-store";
import {getCurrentGrow} from "@/lib/db";
import {pluginSiteNavItems} from "@/lib/plugins/nav";
import {listChromelessPageHrefs, listWorkspacePageHrefs} from "@/lib/plugins/routes";
import {safeHttpUrlOrEmpty} from "@/lib/url-policy";

export default async function SiteShell({children}: {children: ReactNode}) {
    const [grow, archives, pluginNav, look, workspaceHrefs, chromelessHrefs] = await Promise.all([
        getCurrentGrow(),
        listArchivedGrows(),
        pluginSiteNavItems(),
        readCameraLook(),
        listWorkspacePageHrefs(),
        listChromelessPageHrefs(),
    ]);

    return (
        <WorkspaceNavProvider workspaceHrefs={workspaceHrefs}>
            <SiteShellFrame
                header={(
                    <SiteHeader
                        showPastGrows={archives.length > 0}
                        showSettingsLink={grow.showSettingsLink}
                        extra={pluginNav.map((item) => ({href: item.href, label: item.label}))}
                    />
                )}
                siteChrome={<PluginWidgets slot="site-chrome" />}
                chromelessHrefs={chromelessHrefs}
                streamUrl={safeHttpUrlOrEmpty(grow.streamUrl)}
                growName={grow.name}
                showGrowName={grow.showGrowName}
                lookCss={cameraLookFilterCss(look)}
                temperatureStyle={cameraLookTemperatureStyle(look.temperature)}
            >
                {children}
            </SiteShellFrame>
        </WorkspaceNavProvider>
    );
}
