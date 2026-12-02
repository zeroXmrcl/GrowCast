import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {effectivePageLayout} from "../../lib/plugins/legacy-workspace.ts";
import {parsePluginManifest} from "../../lib/plugins/manifest.ts";
import {enablePlugin} from "../../lib/plugins/registry.ts";
import {
    listChromelessPageHrefs,
    listWorkspacePageHrefs,
    resolvePluginPage,
} from "../../lib/plugins/routes.ts";
import {SAMPLE_MANIFEST, withPluginHarness} from "./helpers.ts";

function withPages(pages: unknown[], id = "community.example") {
    return {...SAMPLE_MANIFEST, id, pages};
}

describe("page layout in the manifest", () => {
    it("accepts layout workspace and site, and keeps it on the page", () => {
        const parsed = parsePluginManifest(withPages([
            {id: "home", path: "", title: "Home", nav: "site", public: true, layout: "workspace"},
            {id: "plain", path: "plain", title: "Plain", nav: "none", public: true, layout: "site"},
        ]));
        assert.equal(parsed.ok, true);
        if (parsed.ok) {
            assert.equal(parsed.value.pages[0]?.layout, "workspace");
            assert.equal(parsed.value.pages[1]?.layout, "site");
        }
    });

    it("leaves layout undefined when the page does not declare it", () => {
        const parsed = parsePluginManifest(SAMPLE_MANIFEST);
        assert.equal(parsed.ok, true);
        if (parsed.ok) {
            assert.equal(parsed.value.pages[0]?.layout, undefined);
        }
    });

    it("rejects an unknown layout value", () => {
        for (const layout of ["grid", "", 1, null, true]) {
            const parsed = parsePluginManifest(withPages([
                {id: "home", path: "", title: "Home", nav: "site", public: true, layout},
            ]));
            assert.equal(parsed.ok, false, `layout ${String(layout)}`);
            if (!parsed.ok) {
                assert.match(parsed.error, /layout must be "site" or "workspace"/);
            }
        }
    });

    it("rejects workspace for admin pages, shell none, and broadcast viewports", () => {
        const admin = parsePluginManifest(withPages([
            {id: "a", path: "", title: "A", nav: "admin", layout: "workspace"},
        ]));
        assert.equal(admin.ok, false);
        const bare = parsePluginManifest(withPages([
            {id: "a", path: "", title: "A", nav: "none", public: true, shell: "none", layout: "workspace"},
        ]));
        assert.equal(bare.ok, false);
        const broadcast = parsePluginManifest(withPages([
            {id: "a", path: "", title: "A", nav: "none", public: true, viewport: "broadcast", layout: "workspace"},
        ]));
        assert.equal(broadcast.ok, false);
    });
});

describe("effectivePageLayout", () => {
    it("honours the declared layout first", () => {
        assert.equal(effectivePageLayout("community.example", {id: "x", nav: "site", layout: "workspace"}), "workspace");
        assert.equal(effectivePageLayout("growcast.ggs", {id: "energy", nav: "site", layout: "site"}), "site");
    });

    it("treats an undeclared page as a site page", () => {
        assert.equal(effectivePageLayout("community.example", {id: "home", nav: "site"}), "site");
        assert.equal(effectivePageLayout("growcast.solar", {id: "energy", nav: "site"}), "site");
    });

    it("keeps GGS Energy a workspace page until GGS declares it", () => {
        assert.equal(effectivePageLayout("growcast.ggs", {id: "energy", nav: "site"}), "workspace");
        assert.equal(effectivePageLayout("growcast.ggs", {id: "admin", nav: "admin"}), "site");
        assert.equal(effectivePageLayout("growcast.timelapse", {id: "energy", nav: "site"}), "site");
    });
});

describe("workspace page routing", {concurrency: 1}, () => {
    it("lists opted-in pages by href and resolves their layout", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            await writePlugin("opt-in", withPages([
                {id: "home", path: "", title: "Solar", nav: "site", public: true, layout: "workspace"},
                {id: "other", path: "other", title: "Other", nav: "none", public: true},
                {id: "admin", path: "", title: "Admin", nav: "admin"},
            ], "community.optin"));
            await enablePlugin("community.optin");
            assert.deepEqual(await listWorkspacePageHrefs(), ["/p/optin"]);
            assert.equal((await resolvePluginPage("community.optin", [], "site"))?.layout, "workspace");
            assert.equal((await resolvePluginPage("community.optin", ["other"], "site"))?.layout, "site");
        });
    });

    it("does not list pages of a plugin that is not enabled", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            await writePlugin("off", withPages([
                {id: "home", path: "", title: "Off", nav: "site", public: true, layout: "workspace"},
            ], "community.off"));
            assert.deepEqual(await listWorkspacePageHrefs(), []);
        });
    });

    it("applies the GGS fallback and lets an explicit site layout override it", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            const energy = {id: "energy", path: "energy", title: "Energy", nav: "site", public: true};
            await writePlugin("ggs", withPages([energy], "growcast.ggs"));
            await enablePlugin("growcast.ggs");
            assert.deepEqual(await listWorkspacePageHrefs(), ["/p/ggs/energy"]);
            await writePlugin("ggs", withPages([{...energy, layout: "site"}], "growcast.ggs"));
            assert.deepEqual(await listWorkspacePageHrefs(), []);
        });
    });

    it("lists shell-none pages as chrome-less so the shared shell steps aside", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            await writePlugin("bare", withPages([
                {id: "home", path: "", title: "Home", nav: "site", public: true},
                {id: "settings", path: "settings", title: "Settings", nav: "none", public: true, shell: "none"},
            ], "community.bare"));
            await enablePlugin("community.bare");
            assert.deepEqual(await listChromelessPageHrefs(), ["/p/bare/settings"]);
            assert.deepEqual(await listWorkspacePageHrefs(), []);
        });
    });
});
