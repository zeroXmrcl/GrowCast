import type { NextConfig } from "next";
import {LEGACY_PERMANENT_REDIRECTS} from "./lib/plugins/legacy-redirects";

const isStandaloneBuild = process.env.BUILD_STANDALONE === "1";

/**
 * frame-src and connect-src allow HTTP so LAN MediaMTX HLS (iframe leftover
 * and hls.js playlists/segments) work. media-src allows HTTP for LAN Icecast
 * music URLs. Do not set upgrade-insecure-requests: the documented compose
 * path is HTTP.
 */
const CONTENT_SECURITY_POLICY = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "img-src 'self' data: https: blob:",
    "media-src 'self' https: http: blob:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
    "connect-src 'self' https: http:",
    "frame-src 'self' https: http:",
].join("; ");

const PROGRAM_CONTENT_SECURITY_POLICY = CONTENT_SECURITY_POLICY.replace(
    "frame-ancestors 'none'",
    "frame-ancestors 'self'",
);

const PROGRAM_FRAME_HEADERS = [
    {
        key: "X-Frame-Options",
        value: "SAMEORIGIN",
    },
    {
        key: "Content-Security-Policy",
        value: PROGRAM_CONTENT_SECURITY_POLICY,
    },
];

const nextConfig: NextConfig = {
    output: isStandaloneBuild ? "standalone" : undefined,
    poweredByHeader: false,
    serverExternalPackages: ["sharp"],
    // Standalone tracing copies sharp's .node but not @img/sharp-libvips-*,
    // which provides libvips-cpp.so on Alpine musl.
    outputFileTracingIncludes: {
        "/**": [
            "./node_modules/sharp/**/*",
            "./node_modules/@img/**/*",
            "./node_modules/webp-wasm/**/*",
            "./node_modules/jpeg-js/**/*",
            // Plugin host bundles import these Next entry shims at runtime.
            // Tracing keeps next/dist but drops the top-level shim files.
            "./node_modules/next/headers.js",
            "./node_modules/next/navigation.js",
            "./node_modules/next/cache.js",
        ],
    },
    experimental: {
        // Body clone limit for POSTs that pass through proxy.ts. proxy.ts
        // rejects every POST above its own per-path cap (1 MiB by default,
        // 100 MiB for /admin/archives) from Content-Length before the body is
        // cloned, so the larger value here only applies to the archive upload.
        // Admin media and music are excluded from the proxy matcher and capped
        // in their routes.
        proxyClientMaxBodySize: "100mb",
        // Same ceiling for server action bodies (the archive form posts its
        // harvest photos through one). The proxy cap above still limits every
        // other path to 1 MiB.
        serverActions: {
            bodySizeLimit: "100mb",
        },
    },
    async headers() {
        return [
            {
                source: "/:path*",
                headers: [
                    {
                        key: "X-Frame-Options",
                        value: "DENY",
                    },
                    {
                        key: "X-Content-Type-Options",
                        value: "nosniff",
                    },
                    {
                        key: "Strict-Transport-Security",
                        value: "max-age=31536000; includeSubDomains",
                    },
                    {
                        key: "Content-Security-Policy",
                        value: CONTENT_SECURITY_POLICY,
                    },
                    {
                        key: "Referrer-Policy",
                        value: "strict-origin-when-cross-origin",
                    },
                    {
                        key: "Permissions-Policy",
                        value: "camera=(), microphone=(), geolocation=(), payment=()",
                    },
                ],
            },
            // Last matching header key wins; these must follow /:path*.
            {
                source: "/program",
                headers: PROGRAM_FRAME_HEADERS,
            },
            {
                source: "/program/:path*",
                headers: PROGRAM_FRAME_HEADERS,
            },
            {
                source: "/p/restream/program",
                headers: PROGRAM_FRAME_HEADERS,
            },
            {
                source: "/p/restream/program/:path*",
                headers: PROGRAM_FRAME_HEADERS,
            },
            {
                source: "/p/restream/capture",
                headers: PROGRAM_FRAME_HEADERS,
            },
            {
                source: "/p/restream/capture/:path*",
                headers: PROGRAM_FRAME_HEADERS,
            },
        ];
    },
    async redirects() {
        return LEGACY_PERMANENT_REDIRECTS;
    },
};

export default nextConfig;
