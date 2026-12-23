import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import path from "node:path";
import {describe, it} from "node:test";
import {_resetDiscoveryCacheForTests, discoverPlugins} from "../../lib/plugins/discovery.ts";
import {SAMPLE_MANIFEST, withPluginHarness} from "./helpers.ts";

describe("plugin discovery order", {concurrency: 1}, () => {
    it("keeps the first plugin folder by name when ids repeat", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            await writePlugin("solar.backup", SAMPLE_MANIFEST);
            await writePlugin("solar", SAMPLE_MANIFEST);
            _resetDiscoveryCacheForTests();
            const discovered = await discoverPlugins();
            assert.equal(discovered.plugins.length, 1);
            assert.equal(discovered.plugins[0]?.folderName, "solar");
            assert.equal(discovered.issues.length, 1);
            assert.equal(discovered.issues[0]?.folderName, "solar.backup");
        });
    });

    it("sorts plugin folders by name before discovery", () => {
        const src = readFileSync(path.join(process.cwd(), "lib/plugins/discovery.ts"), "utf8");
        const start = src.indexOf("async function discoverPluginsUncached");
        const loop = src.indexOf("for (const entry of entries)", start);
        assert.ok(start >= 0 && loop > start);
        assert.match(src.slice(start, loop), /\.sort\(/);
    });
});
