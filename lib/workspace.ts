import {OVERLAY_EASING_ENTER} from "@/lib/overlay-motion";

export const WORKSPACE_MORPH_MS = 360;
export const WORKSPACE_FADE_OUT_MS = 160;
export const WORKSPACE_FADE_IN_MS = 220;
export const WORKSPACE_FADE_IN_DELAY_MS = 70;
export const WORKSPACE_EASING = OVERLAY_EASING_ENTER;
export const WORKSPACE_CAM_ENERGY_PX = 320;

export const WORKSPACE_BOARD_CLASS =
    "growcast-board relative overflow-hidden border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950";

export const WORKSPACE_HAIRLINE = "border-zinc-200 dark:border-zinc-800";
export const WORKSPACE_SPLIT_B = `border-b ${WORKSPACE_HAIRLINE}`;
export const WORKSPACE_SPLIT_R = `border-r ${WORKSPACE_HAIRLINE}`;
export const WORKSPACE_SPLIT_MID = `max-lg:border-b lg:border-r ${WORKSPACE_HAIRLINE}`;
export const WORKSPACE_PAD = "p-4 sm:p-[18px]";
export const WORKSPACE_TITLE = "mb-3 text-lg font-semibold text-zinc-900 dark:text-zinc-100";

export const WORKSPACE_AREA = {
    name: "growcast-area-name",
    cam: "growcast-area-cam",
    details: "growcast-area-details",
    live: "growcast-area-live",
    run: "growcast-area-run",
    ai: "growcast-area-ai",
    pics: "growcast-area-pics",
    setup: "growcast-area-setup",
    socials: "growcast-area-socials",
    kwh: "growcast-area-kwh",
    watts: "growcast-area-watts",
    flow: "growcast-area-flow",
    water: "growcast-area-water",
    table: "growcast-area-table",
} as const;

export const WORKSPACE_VT = {
    header: "vt-header",
    board: "vt-board",
    footer: "vt-footer",
    cam: "vt-cam",
    name: "vt-name",
    side: "vt-side",
    mid: "vt-mid",
    flow: "vt-flow",
    ai: "vt-ai",
    water: "vt-water",
    table: "vt-table",
    socials: "vt-socials",
} as const;

export function normalizeWorkspacePath(pathname: string): string {
    const path = pathname.split(/[?#]/)[0] ?? "";
    const trimmed = path.replace(/\/+$/, "");
    return trimmed === "" ? "/" : trimmed;
}

/**
 * The workspace board hosts Dashboard ("/") and every plugin page that opted in
 * with `layout: "workspace"` (or the host's legacy fallback). The core passes
 * the opted-in hrefs down from the plugin registry; nothing here names a plugin.
 */
export function isWorkspacePath(pathname: string, workspaceHrefs: readonly string[] = []): boolean {
    const path = normalizeWorkspacePath(pathname);
    return path === "/" || workspaceHrefs.some((href) => normalizeWorkspacePath(href) === path);
}

export function isWorkspaceHandoff(from: string, to: string, workspaceHrefs: readonly string[] = []): boolean {
    return isWorkspacePath(from, workspaceHrefs)
        && isWorkspacePath(to, workspaceHrefs)
        && normalizeWorkspacePath(from) !== normalizeWorkspacePath(to);
}

export function isPlainWorkspaceClick(event: {
    altKey: boolean;
    button: number;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
}): boolean {
    return !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0;
}
