import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {pluginHeartbeatPostResponse, pluginIngestPostResponse, pluginProxyResponse} from "../lib/plugins/http.ts";
import {enablePlugin} from "../lib/plugins/registry.ts";
import {readPluginToken} from "../lib/plugins/tokens.ts";
import {SAMPLE_MANIFEST, withPluginHarness} from "./plugins/helpers.ts";

describe("plugin admin POST origin check", () => {
    it("rejects a cross-origin admin POST", async () => {
        const request = new Request("https://grow.0xmarcel.com/api/plugins/v1/growcast.solar/x/config", {
            method: "POST",
            headers: {
                origin: "https://evil.example",
                "content-type": "application/json",
            },
            body: "{}",
        });
        const response = await pluginProxyResponse(request, "growcast.solar", "config", async () => true);
        assert.equal(response.status, 403);
    });

    it("rejects an admin POST with no Origin, Referer, or Sec-Fetch-Site", async () => {
        const request = new Request("https://grow.0xmarcel.com/api/plugins/v1/growcast.solar/x/config", {
            method: "POST",
            headers: {"content-type": "application/json"},
            body: "{}",
        });
        const response = await pluginProxyResponse(request, "growcast.solar", "config", async () => true);
        assert.equal(response.status, 403);
    });

    it("lets a same-origin admin POST continue", async () => {
        const request = new Request("https://grow.0xmarcel.com/api/plugins/v1/growcast.solar/x/config", {
            method: "POST",
            headers: {
                origin: "https://grow.0xmarcel.com",
                host: "grow.0xmarcel.com",
                "content-type": "application/json",
            },
            body: "{}",
        });
        const response = await pluginProxyResponse(request, "growcast.solar", "config", async () => true);
        assert.notEqual(response.status, 403);
    });

    it("does not apply the origin check to GET", async () => {
        const request = new Request("https://grow.0xmarcel.com/api/plugins/v1/growcast.solar/x/admin-state");
        const response = await pluginProxyResponse(request, "growcast.solar", "admin-state", async () => true);
        assert.notEqual(response.status, 403);
    });

    it("lets a plugin token ingest and heartbeat POST continue without browser origin headers", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            await writePlugin("example", SAMPLE_MANIFEST);
            await enablePlugin("community.example");
            const token = await readPluginToken("community.example");
            assert.ok(token);
            const ingest = await pluginIngestPostResponse(
                new Request("http://growcast.local/api/plugins/v1/community.example/ingest", {
                    method: "POST",
                    headers: {"content-type": "application/json", authorization: `Bearer ${token}`},
                    body: JSON.stringify({
                        apiVersion: 1,
                        observedAt: "2026-11-17T09:59:50.000Z",
                        metrics: {"battery.soc": {value: 12}},
                    }),
                }),
                "community.example",
            );
            assert.equal(ingest.status, 204);
            const beat = await pluginHeartbeatPostResponse(
                new Request("http://growcast.local/api/plugins/v1/community.example/heartbeat", {
                    method: "POST",
                    headers: {"content-type": "application/json", authorization: `Bearer ${token}`},
                    body: JSON.stringify({ok: true, status: "polling"}),
                }),
                "community.example",
            );
            assert.equal(beat.status, 204);
        });
    });

    it("checks origin on x admin POST routes", async () => {
        await withPluginHarness(async ({writePlugin}) => {
            await writePlugin("example", {
                ...SAMPLE_MANIFEST,
                hostModule: "host/index.js",
            }, {
                "host/index.js": "export async function handleAction(_request, remainder) { return new Response(remainder); }\n",
            });
            await enablePlugin("community.example");
            for (const route of ["energy", "spider-farmer"]) {
                const cross = await pluginProxyResponse(
                    new Request(`https://grow.0xmarcel.com/api/plugins/v1/community.example/x/${route}`, {
                        method: "POST",
                        headers: {
                            origin: "https://evil.example",
                            "content-type": "application/json",
                        },
                        body: "{}",
                    }),
                    "community.example",
                    route,
                    async () => true,
                );
                assert.equal(cross.status, 403, route);
                const same = await pluginProxyResponse(
                    new Request(`https://grow.0xmarcel.com/api/plugins/v1/community.example/x/${route}`, {
                        method: "POST",
                        headers: {
                            origin: "https://grow.0xmarcel.com",
                            host: "grow.0xmarcel.com",
                            "content-type": "application/json",
                        },
                        body: "{}",
                    }),
                    "community.example",
                    route,
                    async () => true,
                );
                assert.equal(same.status, 200, route);
                assert.equal(await same.text(), route);
            }
        });
    });

    it("rejects a cross-origin admin POST that also sends a Bearer header", async () => {
        const request = new Request("https://grow.0xmarcel.com/api/plugins/v1/growcast.solar/x/config", {
            method: "POST",
            headers: {
                origin: "https://evil.example",
                authorization: "Bearer plugin-token",
                "content-type": "application/json",
            },
            body: "{}",
        });
        const response = await pluginProxyResponse(request, "growcast.solar", "config", async () => true);
        assert.equal(response.status, 403);
    });
});
