import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {describe, it} from "node:test";
import {applyCameraLook} from "../lib/admin/apply-camera-look.ts";
import {
    cameraLookFilterCss,
    cameraLookTemperatureStyle,
    EMPTY_CAMERA_LOOK,
} from "../lib/camera-look.ts";
import {cameraLookFile, readCameraLook} from "../lib/camera-look-store.ts";

const SAVED = {brightness: -15, contrast: 25, saturation: 11, temperature: 0};

async function withDataDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "growcast-core-look-"));
    const previous = process.env.GROWCAST_DATA_DIR;
    process.env.GROWCAST_DATA_DIR = dir;
    try {
        return await fn(dir);
    } finally {
        if (previous === undefined) {
            delete process.env.GROWCAST_DATA_DIR;
        } else {
            process.env.GROWCAST_DATA_DIR = previous;
        }
        await rm(dir, {recursive: true, force: true});
    }
}

async function seed(file: string, look: unknown): Promise<void> {
    await mkdir(path.dirname(file), {recursive: true});
    await writeFile(file, JSON.stringify(look));
}

describe("core camera look", () => {
    it("builds the CSS filter for the saved look and hides the temperature layer at 0", () => {
        assert.equal(
            cameraLookFilterCss(SAVED),
            "brightness(0.85) contrast(1.25) saturate(1.11)",
        );
        assert.equal(cameraLookFilterCss(EMPTY_CAMERA_LOOK), "");
        assert.deepEqual(cameraLookTemperatureStyle(0), {display: "none"});
    });

    it("is empty when nothing was ever saved", async () => {
        await withDataDir(async () => {
            assert.deepEqual(await readCameraLook(), EMPTY_CAMERA_LOOK);
        });
    });

    it("adopts the Restream plugin look once, without the plugin being enabled", async () => {
        await withDataDir(async (dir) => {
            await seed(path.join(dir, "plugins", "growcast.restream", "camera-look.json"), SAVED);
            assert.deepEqual(await readCameraLook(), SAVED);
            assert.deepEqual(JSON.parse(await readFile(cameraLookFile(), "utf8")), SAVED);
        });
    });

    it("adopts the pre-plugin data/restream look when the plugin directory has none", async () => {
        await withDataDir(async (dir) => {
            await seed(path.join(dir, "restream", "camera-look.json"), SAVED);
            assert.deepEqual(await readCameraLook(), SAVED);
        });
    });

    it("prefers the core file over the legacy plugin copy", async () => {
        await withDataDir(async (dir) => {
            await seed(cameraLookFile(), {...SAVED, brightness: 5});
            await seed(path.join(dir, "plugins", "growcast.restream", "camera-look.json"), SAVED);
            assert.equal((await readCameraLook()).brightness, 5);
        });
    });

    it("saves a clamped look and mirrors it only when the plugin directory exists", async () => {
        await withDataDir(async (dir) => {
            assert.deepEqual(await applyCameraLook(null), {ok: false, reason: "invalid_json"});
            assert.deepEqual(await applyCameraLook({brightness: 900, contrast: "x"}), {ok: true});
            assert.deepEqual(await readCameraLook(), {
                brightness: 100,
                contrast: 0,
                saturation: 0,
                temperature: 0,
            });
            await assert.rejects(readFile(path.join(dir, "plugins", "growcast.restream", "camera-look.json")));

            await mkdir(path.join(dir, "plugins", "growcast.restream"), {recursive: true});
            await applyCameraLook(SAVED);
            assert.deepEqual(
                JSON.parse(await readFile(path.join(dir, "plugins", "growcast.restream", "camera-look.json"), "utf8")),
                SAVED,
            );
        });
    });
});

describe("camera look wiring", () => {
    const src = (...parts: string[]) => readFileSync(path.join(process.cwd(), ...parts), "utf8");

    it("passes the core look from the site shell through the frame to the camera", () => {
        const shell = src("components", "site-shell.tsx");
        assert.match(shell, /readCameraLook/);
        assert.match(shell, /lookCss=\{cameraLookFilterCss\(look\)\}/);
        assert.doesNotMatch(shell, /plugins\/restream/);
        const frame = src("components", "workspace-frame.tsx");
        assert.match(frame, /<OverlayCamera streamUrl=\{streamUrl\} lookCss=\{lookCss\} temperatureStyle=\{temperatureStyle\}/);
    });

    it("serves the overlay from the core look, not from a plugin hook", () => {
        const page = src("app", "overlay", "page.tsx");
        assert.match(page, /readCameraLook/);
        assert.doesNotMatch(page, /loadPluginOverlayLook/);
    });

    it("owns /api/admin/camera-look instead of redirecting it to the plugin", () => {
        assert.doesNotMatch(src("lib", "plugins", "legacy-redirects.ts"), /admin\/camera-look/);
    });
});
