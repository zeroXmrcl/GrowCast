import type {ReactNode} from "react";
import {resolvePluginPage} from "@/lib/plugins/routes";

/**
 * The site shell (header, camera board, footer) lives one level up in
 * app/(site)/layout.tsx so a single instance, and a single camera, survives
 * navigation between Dashboard and plugin pages. This layout only adds the
 * fixed broadcast viewport for capture pages; pages with `shell: "none"` are
 * rendered chrome-less by the shell itself (SiteShellFrame).
 */
export default async function PluginPageLayout({
    children,
    params,
}: {
    children: ReactNode;
    params: Promise<{pluginId: string; path?: string[]}>;
}) {
    const {pluginId, path} = await params;
    const resolved = await resolvePluginPage(pluginId, path, "site");
    if (resolved?.page.shell === "none" && resolved.page.viewport === "broadcast") {
        return (
            <div className="h-[1080px] w-[1920px] overflow-hidden bg-black">
                {children}
            </div>
        );
    }
    return children;
}
