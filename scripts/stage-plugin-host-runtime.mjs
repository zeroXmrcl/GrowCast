import {cpSync, existsSync, mkdirSync, rmSync, writeFileSync} from "node:fs";
import path from "node:path";
import {
    collectPluginHostRuntimePackages,
    resolvePackageDir,
} from "./plugin-host-runtime-packages.mjs";

const rootDir = process.cwd();
const stagingRoot = path.join(rootDir, ".plugin-host-runtime");
const stagingModules = path.join(stagingRoot, "node_modules");

const packages = collectPluginHostRuntimePackages({rootDir});
rmSync(stagingRoot, {recursive: true, force: true});
mkdirSync(stagingModules, {recursive: true});

const copied = [];
const missing = [];
for (const name of packages) {
    const source = resolvePackageDir(rootDir, name);
    if (!source) {
        missing.push(name);
        continue;
    }
    const dest = path.join(stagingModules, ...name.split("/"));
    mkdirSync(path.dirname(dest), {recursive: true});
    cpSync(source, dest, {recursive: true, dereference: true});
    copied.push(name);
}

writeFileSync(
    path.join(stagingRoot, "packages.json"),
    `${JSON.stringify({packages: copied, missing}, null, 2)}\n`,
);

if (copied.length === 0) {
    throw new Error("plugin host runtime staging copied 0 packages");
}
if (!copied.includes("react") || !copied.includes("next")) {
    throw new Error("plugin host runtime staging must include react and next");
}

console.log(`plugin host runtime packages staged: ${copied.join(", ")}`);
if (missing.length > 0) {
    console.log(`plugin host runtime packages missing from node_modules: ${missing.join(", ")}`);
}
