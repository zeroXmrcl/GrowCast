import {safeHttpUrlOrEmpty} from "@/lib/url-policy";

export const COVER_MIN_MS = 3000;
export const COVER_FADE_MS = 400;

export function hlsPlaylistUrl(streamUrl: string): string {
    const safe = safeHttpUrlOrEmpty(streamUrl);
    if (!safe) {
        return "";
    }
    const url = new URL(safe);
    if (url.pathname.toLowerCase().endsWith(".m3u8")) {
        return safe;
    }
    const trimmed = url.pathname.replace(/\/$/, "");
    url.pathname = `${trimmed}/index.m3u8`;
    return url.toString();
}

export function coverShouldHide(input: {
    fatal: boolean;
    playing: boolean;
    shownAtMs: number | null;
    nowMs: number;
}): boolean {
    if (input.fatal) {
        return false;
    }
    if (input.shownAtMs === null) {
        return true;
    }
    if (!input.playing) {
        return false;
    }
    return input.nowMs - input.shownAtMs >= COVER_MIN_MS;
}

/**
 * hls.js live tuning for the site and overlay camera.
 *
 * The playlist's EXT-X-TARGETDURATION can be far larger than the real segment
 * length (MediaMTX derives it from the longest segment it has seen, e.g. 13 s
 * for 2 s segments). hls.js' default liveSyncDurationCount (3) multiplies that
 * by the target duration, which can exceed the whole playlist window, so
 * playback starts at the oldest listed segment: ~25 s behind live, and that
 * segment is often already evicted (404). A fixed duration does not depend on
 * the advertised target duration.
 */
export const HLS_LIVE_SYNC_S = 6;
export const HLS_LIVE_MAX_LATENCY_S = 20;
/** No first frame within this long after attaching: tear down and attach again. */
export const HLS_START_DEADLINE_MS = 6000;
/** Video is "playing" but currentTime has not advanced for this long: attach again. */
export const HLS_STALL_MS = 8000;

export function hlsLiveConfig(): {
    enableWorker: false;
    backBufferLength: number;
    lowLatencyMode: false;
    liveSyncDuration: number;
    liveMaxLatencyDuration: number;
} {
    return {
        enableWorker: false,
        backBufferLength: 30,
        lowLatencyMode: false,
        liveSyncDuration: HLS_LIVE_SYNC_S,
        liveMaxLatencyDuration: HLS_LIVE_MAX_LATENCY_S,
    };
}

/**
 * Safari (macOS and every iOS browser) plays HLS natively and handles
 * MediaMTX's cookie session itself. iOS 17.1+ also exposes ManagedMediaSource,
 * which makes hls.js "supported", but hls.js loads playlists without cookies,
 * and MediaMTX refuses iOS user agents that do not send them back (HTTP 400
 * "HLS on iOS requires the server to set and read cookies"). Prefer native
 * wherever the browser reports it.
 */
export function prefersNativeHls(canPlayType: string): boolean {
    return canPlayType !== "";
}

export type HlsWatchdogInput = {
    attachedAtMs: number;
    nowMs: number;
    everPlayed: boolean;
    lastProgressMs: number;
    paused: boolean;
};

/** What the camera watchdog should do on this tick. */
export function hlsWatchdogAction(input: HlsWatchdogInput): "none" | "restart" {
    if (!input.everPlayed) {
        return input.nowMs - input.attachedAtMs >= HLS_START_DEADLINE_MS ? "restart" : "none";
    }
    if (input.paused) {
        return "none";
    }
    return input.nowMs - input.lastProgressMs >= HLS_STALL_MS ? "restart" : "none";
}
