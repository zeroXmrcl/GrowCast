import {builtinModules, createRequire} from "node:module";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import path from "node:path";

const PACKAGE_SPEC = /^(@[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+|[A-Za-z0-9._-]+)(?:\/.*)?$/;

/** Always present in the runtime image. Bind-mounted plugins (GGS) import these. */
export const BASE_HOST_RUNTIME_PACKAGES = Object.freeze([
    "react",
    "react-dom",
    "next",
    "scheduler",
]);

const SKIP_DEPENDENCIES = new Set(["tsx"]);

const NODE_BUILTINS = new Set([
    ...builtinModules,
    ...builtinModules.map((name) => name.startsWith("node:") ? name.slice(5) : name),
]);

const IMPORT_SPEC = /(?:from|import)\s*["']([^"']+)["']/g;
const REQUIRE_SPEC = /\brequire\(\s*["']([^"']+)["']\s*\)/g;
const LOAD_NEXT_SPEC = /__gcLoadNext(?:\d*)\(\s*["']([^"']+)["']\s*\)/g;

export function packageNameFromSpecifier(specifier) {
    if (typeof specifier !== "string") {
        return null;
    }
    const spec = specifier.trim();
    if (!spec || spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("node:")) {
        return null;
    }
    if (!PACKAGE_SPEC.test(spec)) {
        return null;
    }
    const bare = spec.split("/")[0];
    if (NODE_BUILTINS.has(bare) || NODE_BUILTINS.has(spec)) {
        return null;
    }
    if (spec.startsWith("@")) {
        const parts = spec.split("/");
        if (parts.length < 2 || !parts[1]) {
            return null;
        }
        return `${parts[0]}/${parts[1]}`;
    }
    return bare || null;
}

export function packagesFromSpecifiers(specifiers) {
    const names = new Set();
    for (const specifier of specifiers) {
        const name = packageNameFromSpecifier(specifier);
        if (name) {
            names.add(name);
        }
    }
    return names;
}

export function specifiersFromHostSource(source) {
    const specs = new Set();
    for (const pattern of [IMPORT_SPEC, REQUIRE_SPEC, LOAD_NEXT_SPEC]) {
        pattern.lastIndex = 0;
        let match;
        while ((match = pattern.exec(source))) {
            const spec = match[1];
            if (spec.startsWith("node:") || spec.startsWith(".") || spec.startsWith("/")) {
                continue;
            }
            specs.add(spec);
        }
    }
    return specs;
}

export function packagesFromMetafile(metafile) {
    const specs = [];
    if (!metafile || typeof metafile !== "object") {
        return new Set();
    }
    for (const output of Object.values(metafile.outputs ?? {})) {
        for (const item of output.imports ?? []) {
            if (item?.external && typeof item.path === "string") {
                specs.push(item.path);
            }
        }
    }
    return packagesFromSpecifiers(specs);
}

export function productionDependencyPackages(packageJson) {
    const deps = packageJson?.dependencies && typeof packageJson.dependencies === "object"
        ? Object.keys(packageJson.dependencies)
        : [];
    return deps.filter((name) => !SKIP_DEPENDENCIES.has(name));
}

export function collectHostDistFiles(pluginsDir) {
    if (!existsSync(pluginsDir)) {
        return [];
    }
    const files = [];
    for (const folder of readdirSync(pluginsDir, {withFileTypes: true})) {
        if (!folder.isDirectory() || folder.name.startsWith(".")) {
            continue;
        }
        const dist = path.join(pluginsDir, folder.name, "host", "dist", "index.js");
        if (existsSync(dist)) {
            files.push(dist);
        }
    }
    return files;
}

export function packagesFromHostDists(pluginsDir) {
    const names = new Set();
    for (const file of collectHostDistFiles(pluginsDir)) {
        const source = readFileSync(file, "utf8");
        for (const name of packagesFromSpecifiers(specifiersFromHostSource(source))) {
            names.add(name);
        }
    }
    return names;
}

export function collectPluginHostRuntimePackages({
    rootDir = process.cwd(),
    pluginsDir,
    metafiles = [],
} = {}) {
    const pkgPath = path.join(rootDir, "package.json");
    const packageJson = existsSync(pkgPath)
        ? JSON.parse(readFileSync(pkgPath, "utf8"))
        : {};
    const plugins = pluginsDir ?? path.join(rootDir, "plugins");
    const names = new Set(BASE_HOST_RUNTIME_PACKAGES);
    for (const name of productionDependencyPackages(packageJson)) {
        names.add(name);
    }
    for (const metafile of metafiles) {
        for (const name of packagesFromMetafile(metafile)) {
            names.add(name);
        }
    }
    for (const name of packagesFromHostDists(plugins)) {
        names.add(name);
    }
    return [...names].sort();
}

export function resolvePackageDir(rootDir, packageName) {
    const req = createRequire(path.join(rootDir, "package.json"));
    try {
        return path.dirname(req.resolve(`${packageName}/package.json`));
    } catch {
        const fallback = path.join(rootDir, "node_modules", ...packageName.split("/"));
        return existsSync(path.join(fallback, "package.json")) ? fallback : null;
    }
}
