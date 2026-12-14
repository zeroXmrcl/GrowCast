import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {
    ARCHIVE_MAX_BODY_BYTES,
    DEFAULT_MAX_BODY_BYTES,
    MEDIA_MAX_BODY_BYTES,
    MUSIC_MAX_BODY_BYTES,
    contentLengthExceedsCap,
    isBodyMethod,
    maxBodyBytesFor,
    payloadTooLargeResponse,
} from "../lib/request-body-limit.ts";
import {
    MAX_UPLOAD_FILE_BYTES,
    MAX_UPLOAD_FILES,
    MULTIPART_OVERHEAD_BYTES,
} from "../lib/media-library.ts";
import {readFileSync} from "node:fs";

describe("maxBodyBytesFor", () => {
    it("allows the large cap only on POST /api/admin/media", () => {
        assert.equal(maxBodyBytesFor("POST", "/api/admin/media"), MEDIA_MAX_BODY_BYTES);
        assert.equal(maxBodyBytesFor("POST", "/api/admin/media/"), MEDIA_MAX_BODY_BYTES);
        assert.equal(maxBodyBytesFor("POST", "/admin"), DEFAULT_MAX_BODY_BYTES);
        assert.equal(maxBodyBytesFor("GET", "/api/admin/media"), DEFAULT_MAX_BODY_BYTES);
    });

    it("allows the 100 MiB cap only on POST /api/admin/music", () => {
        assert.equal(MUSIC_MAX_BODY_BYTES, 100 * 1024 * 1024);
        assert.equal(maxBodyBytesFor("POST", "/api/admin/music"), MUSIC_MAX_BODY_BYTES);
        assert.equal(maxBodyBytesFor("POST", "/api/admin/music/"), MUSIC_MAX_BODY_BYTES);
        assert.equal(maxBodyBytesFor("GET", "/api/admin/music"), DEFAULT_MAX_BODY_BYTES);
    });
});

describe("archive upload cap", () => {
    it("allows the 100 MiB cap only on POST /admin/archives", () => {
        assert.equal(ARCHIVE_MAX_BODY_BYTES, 100 * 1024 * 1024);
        assert.equal(maxBodyBytesFor("POST", "/admin/archives"), ARCHIVE_MAX_BODY_BYTES);
        assert.equal(maxBodyBytesFor("POST", "/admin/archives/"), ARCHIVE_MAX_BODY_BYTES);
        assert.equal(maxBodyBytesFor("GET", "/admin/archives"), DEFAULT_MAX_BODY_BYTES);
        assert.equal(maxBodyBytesFor("PUT", "/admin/archives"), DEFAULT_MAX_BODY_BYTES);
        assert.equal(maxBodyBytesFor("POST", "/admin/archives/2026-12-14-x"), DEFAULT_MAX_BODY_BYTES);
        assert.equal(maxBodyBytesFor("POST", "/admin"), DEFAULT_MAX_BODY_BYTES);
        assert.equal(maxBodyBytesFor("POST", "/api/admin/login"), DEFAULT_MAX_BODY_BYTES);
    });

    it("accepts a multi-megabyte photo upload and still rejects bodies over the cap", () => {
        const cap = maxBodyBytesFor("POST", "/admin/archives");
        assert.equal(contentLengthExceedsCap(String(3 * 1024 * 1024), cap), false);
        assert.equal(contentLengthExceedsCap(String(ARCHIVE_MAX_BODY_BYTES + 1), cap), true);
        assert.equal(contentLengthExceedsCap(null, cap), true);
    });
});

describe("contentLengthExceedsCap", () => {
    it("flags oversized non-media bodies as 413", () => {
        assert.equal(
            contentLengthExceedsCap(String(DEFAULT_MAX_BODY_BYTES + 1), DEFAULT_MAX_BODY_BYTES),
            true,
        );
        assert.equal(
            contentLengthExceedsCap(String(DEFAULT_MAX_BODY_BYTES), DEFAULT_MAX_BODY_BYTES),
            false,
        );
        assert.equal(
            contentLengthExceedsCap(String(MEDIA_MAX_BODY_BYTES), MEDIA_MAX_BODY_BYTES),
            false,
        );
        assert.equal(contentLengthExceedsCap("0", DEFAULT_MAX_BODY_BYTES), false);
    });

    it("rejects missing or invalid Content-Length instead of treating them as under-cap", () => {
        assert.equal(contentLengthExceedsCap(null, DEFAULT_MAX_BODY_BYTES), true);
        assert.equal(contentLengthExceedsCap(undefined, DEFAULT_MAX_BODY_BYTES), true);
        assert.equal(contentLengthExceedsCap("", DEFAULT_MAX_BODY_BYTES), true);
        assert.equal(contentLengthExceedsCap("  ", DEFAULT_MAX_BODY_BYTES), true);
        assert.equal(contentLengthExceedsCap("1e9", DEFAULT_MAX_BODY_BYTES), true);
        assert.equal(contentLengthExceedsCap("-1", DEFAULT_MAX_BODY_BYTES), true);
        assert.equal(contentLengthExceedsCap("12abc", DEFAULT_MAX_BODY_BYTES), true);
        assert.equal(isBodyMethod("POST"), true);
        assert.equal(isBodyMethod("GET"), false);
    });
});

describe("next proxy body clone vs media route", () => {
    it("sizes the clone and server action limits for the archive upload and excludes admin media from the proxy matcher", () => {
        const nextConfig = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
        const proxy = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8");
        assert.match(nextConfig, /proxyClientMaxBodySize:\s*"100mb"/);
        assert.match(nextConfig, /bodySizeLimit:\s*"100mb"/);
        assert.match(proxy, /api\/admin\/media/);
        assert.match(proxy, /api\/admin\/music/);
        assert.match(proxy, /isBodyMethod/);
    });
});

describe("admin media upload vs proxy cap", () => {
    it("fits files × size plus multipart overhead under MEDIA_MAX_BODY_BYTES", () => {
        assert.ok(
            MAX_UPLOAD_FILES * MAX_UPLOAD_FILE_BYTES + MULTIPART_OVERHEAD_BYTES
                <= MEDIA_MAX_BODY_BYTES,
        );
    });

    it("maps a media POST 413 to a JSON notice, not a raw body", async () => {
        const response = payloadTooLargeResponse("POST", "/api/admin/media");
        assert.equal(response.status, 413);
        assert.equal(response.headers.get("location"), null);
        assert.deepEqual(await response.json(), {notice: "media_payload_too_large"});

        const other = payloadTooLargeResponse("POST", "/api/mesh/growcast.ggs/state");
        assert.equal(other.status, 413);
        assert.equal(await other.text(), "Payload Too Large");
    });

    it("maps a music POST 413 to a JSON notice", async () => {
        const response = payloadTooLargeResponse("POST", "/api/admin/music");
        assert.equal(response.status, 413);
        assert.deepEqual(await response.json(), {notice: "music_payload_too_large"});

        const trailing = payloadTooLargeResponse("POST", "/api/admin/music/");
        assert.equal(trailing.status, 413);
        assert.deepEqual(await trailing.json(), {notice: "music_payload_too_large"});
    });
});
