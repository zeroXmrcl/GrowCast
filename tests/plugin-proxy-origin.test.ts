import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {pluginProxyResponse} from "../lib/plugins/http.ts";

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

    it("lets a plugin token POST continue without browser origin headers", async () => {
        const request = new Request("https://grow.0xmarcel.com/api/plugins/v1/growcast.solar/x/config", {
            method: "POST",
            headers: {
                authorization: "Bearer plugin-token",
                "content-type": "application/json",
            },
            body: "{}",
        });
        const response = await pluginProxyResponse(request, "growcast.solar", "config", async () => true);
        assert.notEqual(response.status, 403);
    });
});
