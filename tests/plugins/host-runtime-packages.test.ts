import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import path from "node:path";
import {describe, it} from "node:test";
import {
    BASE_HOST_RUNTIME_PACKAGES,
    collectPluginHostRuntimePackages,
    packageNameFromSpecifier,
    packagesFromMetafile,
    specifiersFromHostSource,
} from "../../scripts/plugin-host-runtime-packages.mjs";

describe("plugin host runtime packages", () => {
    it("maps next/react subpaths to the package and skips node builtins", () => {
        assert.equal(packageNameFromSpecifier("react/jsx-runtime"), "react");
        assert.equal(packageNameFromSpecifier("next/navigation"), "next");
        assert.equal(packageNameFromSpecifier("next/server"), "next");
        assert.equal(packageNameFromSpecifier("@img/sharp-linuxmusl-x64"), "@img/sharp-linuxmusl-x64");
        assert.equal(packageNameFromSpecifier("node:fs"), null);
        assert.equal(packageNameFromSpecifier("fs"), null);
        assert.equal(packageNameFromSpecifier("./local"), null);
        assert.equal(packageNameFromSpecifier(":"), null);
    });

    it("reads bare imports from a host bundle including jsx-runtime", () => {
        const source = `
import {jsx as _jsx} from "react/jsx-runtime";
import {redirect} from "next/navigation";
import {createRequire} from "node:module";
const pino = require("pino");
const __mod = __gcLoadNext("next/headers");
`;
        const specs = specifiersFromHostSource(source);
        assert.ok(specs.has("react/jsx-runtime"));
        assert.ok(specs.has("next/navigation"));
        assert.ok(specs.has("pino"));
        assert.ok(specs.has("next/headers"));
        assert.ok(!specs.has("node:module"));
    });

    it("collects external packages from an esbuild metafile", () => {
        const names = packagesFromMetafile({
            outputs: {
                "host/dist/index.js": {
                    imports: [
                        {path: "react/jsx-runtime", external: true, kind: "import-statement"},
                        {path: "next/cache", external: true, kind: "import-statement"},
                        {path: "./chunk.js", external: false, kind: "import-statement"},
                    ],
                },
            },
        });
        assert.deepEqual([...names].sort(), ["next", "react"]);
    });

    it("always includes react, react-dom, next, and scheduler", () => {
        const names = collectPluginHostRuntimePackages({rootDir: process.cwd()});
        for (const name of BASE_HOST_RUNTIME_PACKAGES) {
            assert.ok(names.includes(name), `missing ${name}`);
        }
        assert.ok(names.includes("pino"));
        assert.ok(names.includes("jpeg-js"));
        assert.ok(!names.includes("tsx"));
    });

    it("the image copies the staged runtime node_modules tree", () => {
        const dockerfile = readFileSync(path.join(process.cwd(), "Dockerfile"), "utf8");
        assert.match(
            dockerfile,
            /COPY --from=builder \/app\/\.plugin-host-runtime\/node_modules \.\/node_modules/,
        );
    });
});
