"use client";

import type {CSSProperties, ReactNode} from "react";
import OverlayCamera from "@/components/overlay-camera";
import SiteFooter from "@/components/site-footer";
import {useWorkspaceNav} from "@/components/workspace-nav";
import {normalizeWorkspacePath, WORKSPACE_AREA, WORKSPACE_BOARD_CLASS, WORKSPACE_VT} from "@/lib/workspace";
import {usePathname} from "next/navigation";

type WorkspaceFrameProps = {
    children: ReactNode;
    streamUrl: string;
    growName: string;
    showGrowName: boolean;
    lookCss?: string;
    temperatureStyle?: CSSProperties;
};

export default function WorkspaceFrame({
    children,
    streamUrl,
    growName,
    showGrowName,
    lookCss,
    temperatureStyle,
}: WorkspaceFrameProps) {
    const pathname = usePathname();
    const {isWorkspace} = useWorkspaceNav();

    if (!isWorkspace(pathname)) {
        return children;
    }

    // "/" is the Dashboard. Every other workspace path is a plugin page that
    // opted in with `layout: "workspace"`; it takes the camera-left board that
    // Energy always used (data-page="energy").
    const energy = normalizeWorkspacePath(pathname) !== "/";
    const page = energy ? "energy" : showGrowName ? "dash" : "dash-noname";

    return (
        <main className="flex flex-1 flex-col py-4">
            <div className={`${WORKSPACE_BOARD_CLASS} ${WORKSPACE_VT.board}`} data-page={page}>
                {showGrowName && !energy ? (
                    <div className={`${WORKSPACE_AREA.name} ${WORKSPACE_VT.name} px-4 py-3`}>
                        <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100">
                            {growName}
                        </h1>
                    </div>
                ) : null}
                <div className={`${WORKSPACE_AREA.cam} ${WORKSPACE_VT.cam} aspect-video overflow-hidden bg-zinc-900`}>
                    {streamUrl ? (
                        <OverlayCamera streamUrl={streamUrl} lookCss={lookCss} temperatureStyle={temperatureStyle}/>
                    ) : (
                        <div className="flex h-full w-full items-center justify-center bg-zinc-800 text-zinc-100">
                            <p>No Stream configured</p>
                        </div>
                    )}
                </div>
                <div className="growcast-dash-slot">{energy ? null : children}</div>
                <div className="growcast-energy-slot">{energy ? children : null}</div>
            </div>
            <SiteFooter />
        </main>
    );
}
