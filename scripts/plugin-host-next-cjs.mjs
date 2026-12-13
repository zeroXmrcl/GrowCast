import {createRequire} from "node:module";
import path from "node:path";

const IDENT = /^[A-Za-z_$][\w$]*$/;

/**
 * Next 16.5 ships next/navigation.js (and friends) as CommonJS
 * `module.exports = require(...)`. Node and Next's ESM loader then reject
 * `import { redirect } from "next/navigation.js"`. Plugin host bundles used
 * to rewrite next/* to those .js paths as externals.
 *
 * Re-export every enumerable key through createRequire so named imports keep
 * working for every plugin, on 16.4 and 16.5.
 */
const FALLBACK_NAMES = [
    "redirect",
    "permanentRedirect",
    "notFound",
    "forbidden",
    "unauthorized",
    "cookies",
    "headers",
    "draftMode",
    "revalidatePath",
    "revalidateTag",
    "updateTag",
    "refresh",
    "unstable_cache",
    "unstable_noStore",
    "cacheLife",
    "cacheTag",
    "unstable_cacheLife",
    "unstable_cacheTag",
    "io",
    "navigation",
    "prefetch",
    "useRouter",
    "usePathname",
    "useSearchParams",
    "useParams",
    "useSelectedLayoutSegment",
    "useSelectedLayoutSegments",
    "useServerInsertedHTML",
    "ServerInsertedHTMLContext",
    "unstable_rethrow",
    "ReadonlyURLSearchParams",
    "RedirectType",
    "NextRequest",
    "NextResponse",
    "after",
    "connection",
];

export function enumerableExportNames(mod) {
    if (!mod || (typeof mod !== "object" && typeof mod !== "function")) {
        return [];
    }
    return Reflect.ownKeys(mod).filter((key) => typeof key === "string" && IDENT.test(key) && key !== "default");
}

export function nextCjsNamedExportsPlugin(rootDir = process.cwd()) {
    const req = createRequire(path.join(rootDir, "package.json"));
    return {
        name: "next-cjs-named-exports",
        setup(pluginBuild) {
            pluginBuild.onResolve({filter: /^next(\/|$)/}, (args) => {
                if (args.namespace === "next-cjs") {
                    return {path: args.path, external: true};
                }
                return {path: args.path, namespace: "next-cjs"};
            });
            pluginBuild.onLoad({filter: /.*/, namespace: "next-cjs"}, (args) => {
                const specifier = args.path;
                const names = new Set(FALLBACK_NAMES);
                try {
                    for (const name of enumerableExportNames(req(specifier))) {
                        names.add(name);
                    }
                } catch {
                    /* require can throw outside a Next request; keep the fallback list */
                }
                const named = [...names]
                    .map((name) => `export const ${name} = __mod[${JSON.stringify(name)}];`)
                    .join("\n");
                return {
                    contents: `import {createRequire} from "node:module";
import {join as __gcJoin} from "node:path";
function __gcLoadNext(specifier) {
    const from = [import.meta.url, __gcJoin(process.cwd(), "package.json")];
    let last;
    for (const href of from) {
        try {
            return createRequire(href)(specifier);
        } catch (error) {
            last = error;
            if (error && error.code !== "MODULE_NOT_FOUND") {
                throw error;
            }
        }
    }
    throw last;
}
const __mod = __gcLoadNext(${JSON.stringify(specifier)});
export default __mod;
${named}
`,
                    loader: "js",
                };
            });
        },
    };
}
