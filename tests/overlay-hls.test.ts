import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {
    COVER_FADE_MS,
    COVER_MIN_MS,
    HLS_LIVE_MAX_LATENCY_S,
    HLS_LIVE_SYNC_S,
    HLS_START_DEADLINE_MS,
    HLS_STALL_MS,
    coverShouldHide,
    hlsLiveConfig,
    hlsPlaylistUrl,
    hlsWatchdogAction,
    prefersNativeHls,
} from "../lib/overlay-hls.ts";

describe("hlsPlaylistUrl", () => {
    it("appends index.m3u8 to a MediaMTX page URL", () => {
        assert.equal(
            hlsPlaylistUrl("http://mtx:8888/growcam/"),
            "http://mtx:8888/growcam/index.m3u8",
        );
        assert.equal(
            hlsPlaylistUrl("http://mtx:8888/growcam"),
            "http://mtx:8888/growcam/index.m3u8",
        );
    });

    it("keeps an existing playlist path", () => {
        assert.equal(
            hlsPlaylistUrl("https://cam.example/live/index.m3u8"),
            "https://cam.example/live/index.m3u8",
        );
        assert.equal(
            hlsPlaylistUrl("https://cam.example/live/master.M3U8?token=a"),
            "https://cam.example/live/master.M3U8?token=a",
        );
    });

    it("returns empty for missing or unsafe URLs", () => {
        assert.equal(hlsPlaylistUrl(""), "");
        assert.equal(hlsPlaylistUrl("javascript:alert(1)"), "");
        assert.equal(hlsPlaylistUrl("not-a-url"), "");
    });
});

describe("coverShouldHide", () => {
    it("stays up while fatal, including the 3s floor after recover", () => {
        assert.equal(COVER_MIN_MS, 3000);
        assert.equal(COVER_FADE_MS, 400);
        assert.equal(
            coverShouldHide({fatal: true, playing: false, shownAtMs: 1000, nowMs: 1000}),
            false,
        );
        assert.equal(
            coverShouldHide({fatal: true, playing: true, shownAtMs: 1000, nowMs: 9000}),
            false,
        );
        assert.equal(
            coverShouldHide({fatal: false, playing: true, shownAtMs: 1000, nowMs: 2999}),
            false,
        );
        assert.equal(
            coverShouldHide({fatal: false, playing: true, shownAtMs: 1000, nowMs: 4000}),
            true,
        );
    });

    it("does not show a cover before the first failure", () => {
        assert.equal(
            coverShouldHide({fatal: false, playing: false, shownAtMs: null, nowMs: 0}),
            true,
        );
        assert.equal(
            coverShouldHide({fatal: false, playing: true, shownAtMs: null, nowMs: 500}),
            true,
        );
    });

    it("holds the cover if video is not playing yet after a show", () => {
        assert.equal(
            coverShouldHide({fatal: false, playing: false, shownAtMs: 1000, nowMs: 9000}),
            false,
        );
    });
});

describe("hls live tuning", () => {
    it("syncs by a fixed duration, not by the advertised target duration", () => {
        const config = hlsLiveConfig();
        assert.equal(config.liveSyncDuration, HLS_LIVE_SYNC_S);
        assert.equal(config.liveMaxLatencyDuration, HLS_LIVE_MAX_LATENCY_S);
        assert.ok(config.liveMaxLatencyDuration > config.liveSyncDuration);
        assert.equal(config.lowLatencyMode, false);
        assert.equal("liveSyncDurationCount" in config, false);
    });

    it("prefers native HLS wherever the browser reports it (Safari, iOS)", () => {
        assert.equal(prefersNativeHls("maybe"), true);
        assert.equal(prefersNativeHls("probably"), true);
        assert.equal(prefersNativeHls(""), false);
    });
});

describe("hlsWatchdogAction", () => {
    const base = {attachedAtMs: 10_000, lastProgressMs: 10_000, paused: false, everPlayed: false};

    it("waits for the first frame, then restarts a silent attach", () => {
        assert.equal(hlsWatchdogAction({...base, nowMs: 10_000 + HLS_START_DEADLINE_MS - 1}), "none");
        assert.equal(hlsWatchdogAction({...base, nowMs: 10_000 + HLS_START_DEADLINE_MS}), "restart");
    });

    it("restarts a playing stream whose clock stopped, but not a paused one", () => {
        const playing = {...base, everPlayed: true};
        assert.equal(hlsWatchdogAction({...playing, nowMs: 10_000 + HLS_STALL_MS - 1}), "none");
        assert.equal(hlsWatchdogAction({...playing, nowMs: 10_000 + HLS_STALL_MS}), "restart");
        assert.equal(hlsWatchdogAction({...playing, paused: true, nowMs: 10_000 + HLS_STALL_MS * 5}), "none");
    });
});
