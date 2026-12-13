import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {readFile} from "node:fs/promises";
import path from "node:path";
import {describe, it} from "node:test";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {enumerableExportNames} from "../../scripts/plugin-host-next-cjs.mjs";
import {SAMPLE_MANIFEST, withPluginHarness} from "./helpers.ts";

const execFileAsync = promisify(execFile);

describe("plugin host next/* CJS named exports", {concurrency: 1}, () => {
    it("exposes enumerable keys from a CJS re-export the ESM lexer cannot see", () => {
        const hidden = {redirect() {}, cookies() {}};
        const shim = {};
        shim.default = hidden;
        Object.assign(shim, hidden);
        assert.deepEqual(enumerableExportNames(shim).sort(), ["cookies", "redirect"]);
        assert.deepEqual(enumerableExportNames({default: 1, redirect: 2}), ["redirect"]);
    });

    it("builds a host that named-imports next/navigation, headers, and cache", async () => {
        await withPluginHarness(async ({pluginsDir, writePlugin}) => {
            await writePlugin("example", {
                ...SAMPLE_MANIFEST,
                hostModule: "host/dist/index.js",
            }, {
                "host/index.ts": `
import {redirect, notFound} from "next/navigation";
import {cookies, headers} from "next/headers";
import {revalidatePath} from "next/cache";
export const kinds = {
    redirect: typeof redirect,
    notFound: typeof notFound,
    cookies: typeof cookies,
    headers: typeof headers,
    revalidatePath: typeof revalidatePath,
};
`,
            });
            const env = {...process.env, GROWCAST_PLUGINS_DIR: pluginsDir};
            const built = await execFileAsync("node", ["scripts/build-plugin-host.mjs"], {
                cwd: process.cwd(),
                env,
            });
            assert.match(built.stdout, /1 plugin/);
            const dist = path.join(pluginsDir, "example", "host", "dist", "index.js");
            const source = await readFile(dist, "utf8");
            assert.match(source, /createRequire/);
            assert.doesNotMatch(source, /from ["']next\/navigation\.js["']/);
            assert.doesNotMatch(source, /from ["']next\/headers\.js["']/);
            assert.doesNotMatch(source, /from ["']next\/cache\.js["']/);
            const loaded = await import(pathToFileURL(dist).href) as {kinds: Record<string, string>};
            assert.equal(loaded.kinds.redirect, "function");
            assert.equal(loaded.kinds.notFound, "function");
            assert.equal(loaded.kinds.cookies, "function");
            assert.equal(loaded.kinds.headers, "function");
            assert.equal(loaded.kinds.revalidatePath, "function");
        });
    });
});
