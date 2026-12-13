"use client";

import type {CSSProperties, ReactNode} from "react";
import {usePathname} from "next/navigation";
import WorkspaceFrame from "@/components/workspace-frame";
import {SITE_FRAME_CLASS} from "@/lib/site-frame";
import {normalizeWorkspacePath} from "@/lib/workspace";

type SiteShellFrameProps = {
    children: ReactNode;
    /** Site header, rendered on the server. */
    header: ReactNode;
    /** Widgets for the site-chrome slot, rendered on the server. */
    siteChrome: ReactNode;
    /** Plugin pages that render without any site chrome (`shell: "none"`). */
    chromelessHrefs: readonly string[];
    streamUrl: string;
    growName: string;
    showGrowName: boolean;
    lookCss?: string;
    temperatureStyle?: CSSProperties;
};

/**
 * One persistent shell for every public page: header, workspace frame (with the
 * single live camera) and footer. It sits in app/(site)/layout.tsx, so moving
 * between Dashboard, Energy, a plugin workspace page and the rest of the site
 * keeps this tree, and the camera inside it, mounted. Only pages that ask for
 * no chrome at all step aside.
 */
export default function SiteShellFrame({
    children,
    header,
    siteChrome,
    chromelessHrefs,
    streamUrl,
    growName,
    showGrowName,
    lookCss,
    temperatureStyle,
}: SiteShellFrameProps) {
    const pathname = normalizeWorkspacePath(usePathname());
    if (chromelessHrefs.some((href) => normalizeWorkspacePath(href) === pathname)) {
        return <>{children}</>;
    }
    return (
        <div className="flex min-h-full flex-col">
            {header}
            <div className={`${SITE_FRAME_CLASS} flex flex-1 flex-col`}>
                <WorkspaceFrame
                    streamUrl={streamUrl}
                    growName={growName}
                    showGrowName={showGrowName}
                    lookCss={lookCss}
                    temperatureStyle={temperatureStyle}
                >
                    {children}
                </WorkspaceFrame>
            </div>
            {siteChrome}
        </div>
    );
}
