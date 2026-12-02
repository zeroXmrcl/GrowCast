import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import path from "node:path";
import {describe, it} from "node:test";
import {
    isPlainWorkspaceClick,
    isWorkspaceHandoff,
    isWorkspacePath,
    WORKSPACE_CAM_ENERGY_PX,
    WORKSPACE_EASING,
    WORKSPACE_FADE_IN_DELAY_MS,
    WORKSPACE_FADE_IN_MS,
    WORKSPACE_FADE_OUT_MS,
    WORKSPACE_MORPH_MS,
} from "../lib/workspace.ts";

function src(rel: string): string {
    return readFileSync(path.join(process.cwd(), rel), "utf8");
}

describe("workspace morph", () => {
    it("treats / and the plugin pages the core lists as workspace paths", () => {
        const hrefs = ["/p/ggs/energy", "/p/solar"];
        assert.equal(isWorkspacePath("/"), true);
        assert.equal(isWorkspacePath("/p/ggs/energy"), false, "no list, no plugin page");
        assert.equal(isWorkspacePath("/p/ggs/energy", hrefs), true);
        assert.equal(isWorkspacePath("/p/solar", hrefs), true);
        assert.equal(isWorkspacePath("/p/solar/", hrefs), true);
        assert.equal(isWorkspacePath("/p/solar?range=24h", hrefs), true);
        assert.equal(isWorkspacePath("/p/solar/settings", hrefs), false);
        assert.equal(isWorkspacePath("/p/timelapse/gallery", hrefs), false);
        assert.equal(isWorkspacePath("/grows", hrefs), false);
        assert.equal(isWorkspacePath("/admin", hrefs), false);
        assert.equal(isWorkspaceHandoff("/", "/p/ggs/energy", hrefs), true);
        assert.equal(isWorkspaceHandoff("/p/ggs/energy", "/p/solar", hrefs), true);
        assert.equal(isWorkspaceHandoff("/p/ggs/energy", "/", hrefs), true);
        assert.equal(isWorkspaceHandoff("/", "/", hrefs), false);
        assert.equal(isWorkspaceHandoff("/p/timelapse/gallery", "/", hrefs), false);
        assert.equal(isWorkspaceHandoff("/", "/p/timelapse/gallery", hrefs), false);
        assert.equal(
            isPlainWorkspaceClick({
                altKey: false,
                button: 0,
                ctrlKey: false,
                metaKey: false,
                shiftKey: false,
            }),
            true,
        );
        assert.equal(
            isPlainWorkspaceClick({
                altKey: false,
                button: 0,
                ctrlKey: false,
                metaKey: true,
                shiftKey: false,
            }),
            false,
        );
    });

    it("keeps OverlayCamera in the site shell and LiveTentRow on home", () => {
        const layout = src(path.join("components", "site-shell-frame.tsx"));
        const frame = src(path.join("components", "workspace-frame.tsx"));
        const home = src(path.join("app", "(site)", "page.tsx"));
        assert.match(layout, /WorkspaceFrame/);
        assert.match(frame, /OverlayCamera/);
        assert.match(frame, /isWorkspace\(pathname\)/);
        assert.match(frame, /useWorkspaceNav/);
        assert.match(frame, /growcast-dash-slot/);
        assert.match(frame, /growcast-energy-slot/);
        assert.doesNotMatch(frame, /lg:w-\[320px\]/);
        assert.equal(WORKSPACE_CAM_ENERGY_PX, 320);
        assert.doesNotMatch(home, /OverlayCamera/);
        assert.match(home, /PluginWidgets slot="dashboard"/);
        assert.match(home, /AiSummaryCard/);
        assert.match(home, /readAiSummaryPublic/);
    });

    it("mounts one site shell, so the camera survives Dashboard, Energy and plugin workspace pages", () => {
        const site = src(path.join("app", "(site)", "layout.tsx"));
        const pluginLayout = src(path.join("app", "(site)", "p", "[pluginId]", "[[...path]]", "layout.tsx"));
        const shell = src(path.join("components", "site-shell.tsx"));
        const shellFrame = src(path.join("components", "site-shell-frame.tsx"));
        assert.match(site, /<SiteShell>/);
        assert.doesNotMatch(pluginLayout, /import .*site-shell|<SiteShell/);
        assert.doesNotMatch(pluginLayout, /import .*workspace-frame|<WorkspaceFrame/);
        assert.match(shell, /listWorkspacePageHrefs/);
        assert.match(shell, /listChromelessPageHrefs/);
        assert.match(shellFrame, /chromelessHrefs/);
        assert.match(shellFrame, /<WorkspaceFrame/);
    });

    it("keeps plugin ids out of the workspace helpers", () => {
        assert.doesNotMatch(src(path.join("lib", "workspace.ts")), /ggs|solar/i);
        assert.doesNotMatch(src(path.join("components", "workspace-frame.tsx")), /ggs|solar/i);
        assert.doesNotMatch(src(path.join("components", "site-shell-frame.tsx")), /ggs|solar/i);
    });

    it("pairs dashboard and energy panels with shared view-transition names", () => {
        const css = src(path.join("app", "globals.css"));
        const home = src(path.join("app", "(site)", "page.tsx"));
        const header = src(path.join("components", "site-header.tsx"));
        const pictures = src(path.join("components", "dash-pictures.tsx"));
        const frame = src(path.join("components", "workspace-frame.tsx"));
        const aiCard = src(path.join("components", "ai-summary-card.tsx"));
        assert.match(css, /view-transition-name: vt-cam/);
        assert.match(css, /view-transition-name: vt-side/);
        assert.match(css, /view-transition-name: vt-mid/);
        assert.match(css, /view-transition-name: vt-flow/);
        assert.match(css, /view-transition-name: vt-water/);
        assert.match(css, /view-transition-name: vt-table/);
        assert.match(css, /view-transition-name: vt-socials/);
        assert.match(css, /view-transition-name: vt-header/);
        assert.match(css, /view-transition-name: vt-board/);
        assert.match(css, /view-transition-name: vt-footer/);
        assert.match(css, /::view-transition-old\(root\)/);
        assert.match(css, /--growcast-workspace-ms: 360ms/);
        assert.match(css, /--growcast-workspace-fade-out: 160ms/);
        assert.match(css, /object-fit: cover/);
        assert.match(css, /growcast-vt-fade-out/);
        assert.match(css, /cubic-bezier\(0\.16, 1, 0\.3, 1\)/);
        assert.match(css, /\[data-page="energy"\] \.growcast-dash-slot/);
        assert.match(css, /\[data-page="energy"\] \.growcast-area-cam/);
        assert.match(css, /width: 320px/);
        assert.equal(WORKSPACE_MORPH_MS, 360);
        assert.equal(WORKSPACE_FADE_OUT_MS, 160);
        assert.equal(WORKSPACE_FADE_IN_MS, 220);
        assert.equal(WORKSPACE_FADE_IN_DELAY_MS, 70);
        assert.equal(WORKSPACE_EASING, "cubic-bezier(0.16, 1, 0.3, 1)");
        const nav = src(path.join("components", "workspace-nav.tsx"));
        const footer = src(path.join("components", "site-footer.tsx"));
        assert.match(header, /useWorkspaceNav/);
        assert.match(header, /isWorkspace\(item\.href\)/);
        assert.match(header, /isPlainWorkspaceClick/);
        assert.match(nav, /router\.push/);
        assert.match(nav, /usePathname/);
        assert.doesNotMatch(nav, /startViewTransition/);
        assert.doesNotMatch(nav, /history\.pushState/);
        assert.doesNotMatch(nav, /morphWorkspace/);
        assert.match(frame, /growcast-energy-slot/);
        assert.match(frame, /WORKSPACE_VT\.board/);
        assert.match(footer, /vt-footer/);
        assert.match(css, /growcast-vt-off/);
        assert.match(header, /WORKSPACE_VT\.header/);
        assert.match(home, /WORKSPACE_VT\.side/);
        assert.match(home, /WORKSPACE_VT\.flow/);
        assert.match(home, /WORKSPACE_VT\.table/);
        assert.match(home, /WORKSPACE_VT\.socials/);
        assert.match(aiCard, /No assessment yet/);
        assert.match(aiCard, /WORKSPACE_AREA\.ai/);
        assert.match(aiCard, /WORKSPACE_VT\.ai/);
        assert.match(css, /growcast-area-ai/);
        assert.match(css, /grid-area: ai/);
        assert.match(pictures, /WORKSPACE_VT\.water/);
    });
});
