"use client";

import Hls from "hls.js";
import {useEffect, useRef, useState} from "react";
import {
    COVER_FADE_MS,
    COVER_MIN_MS,
    coverShouldHide,
    hlsLiveConfig,
    hlsPlaylistUrl,
    hlsWatchdogAction,
    prefersNativeHls,
} from "@/lib/overlay-hls";
import type {CSSProperties} from "react";

const RETRY_MS = 2000;
const CLOCK_MS = 250;
const WATCHDOG_MS = 1000;
const SNAPSHOT_MS = 2000;
const POSTER_KEY = "growcast.camera-poster";
const POSTER_SAVE_MS = 20_000;
const NATIVE_HLS_TYPE = "application/vnd.apple.mpegurl";

export default function OverlayCamera({
    streamUrl,
    lookCss,
    temperatureStyle,
    title = "Grow stream",
}: {
    streamUrl: string;
    lookCss?: string;
    temperatureStyle?: CSSProperties;
    title?: string;
}) {
    const playlist = hlsPlaylistUrl(streamUrl);
    const videoRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const tapRef = useRef<(() => void) | null>(null);
    const [fatal, setFatal] = useState(false);
    const [playing, setPlaying] = useState(false);
    const [everPlayed, setEverPlayed] = useState(false);
    const [needsTap, setNeedsTap] = useState(false);
    const [hasFrame, setHasFrame] = useState(false);
    const [shownAtMs, setShownAtMs] = useState<number | null>(null);
    const [nowMs, setNowMs] = useState(() => Date.now());
    const hide = coverShouldHide({fatal, playing, shownAtMs, nowMs});
    // Until the first frame the cover is up (never a bare black box). After
    // that it only returns on a failure, with the usual 3 s floor.
    const showCover = !hide || (!everPlayed && !needsTap);

    useEffect(() => {
        if (!hide || shownAtMs === null) {
            return;
        }
        const timer = window.setTimeout(() => {
            setShownAtMs(null);
        }, 0);
        return () => window.clearTimeout(timer);
    }, [hide, shownAtMs]);

    useEffect(() => {
        if (!showCover) {
            return;
        }
        const timer = window.setInterval(() => {
            setNowMs(Date.now());
        }, CLOCK_MS);
        return () => window.clearInterval(timer);
    }, [showCover]);

    useEffect(() => {
        // Last frame of the previous visit, so a reload or a return from a
        // page without the camera shows the scene (blurred) instead of black.
        const canvas = canvasRef.current;
        if (!canvas) {
            return;
        }
        let poster: string | null = null;
        try {
            poster = window.sessionStorage.getItem(POSTER_KEY);
        } catch {
            poster = null;
        }
        if (!poster) {
            return;
        }
        let cancelled = false;
        const img = new Image();
        img.onload = () => {
            if (cancelled || !canvasRef.current) {
                return;
            }
            const target = canvasRef.current;
            const ctx = target.getContext("2d");
            if (!ctx) {
                return;
            }
            target.width = img.naturalWidth;
            target.height = img.naturalHeight;
            ctx.drawImage(img, 0, 0);
            setHasFrame(true);
        };
        img.src = poster;
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        const video = videoRef.current;
        if (!video || !playlist) {
            return;
        }
        let cancelled = false;
        let hls: Hls | null = null;
        let retry: number | null = null;
        let nativeOnError: (() => void) | null = null;
        let resettingNative = false;
        let attachedAt = Date.now();
        let lastProgress = Date.now();
        let lastSnapshot = 0;
        let lastPosterSave = 0;
        let played = false;
        let blocked = false;
        const native = prefersNativeHls(video.canPlayType(NATIVE_HLS_TYPE));

        const scheduleRetry = (fn: () => void) => {
            if (retry !== null) {
                window.clearTimeout(retry);
            }
            retry = window.setTimeout(() => {
                retry = null;
                if (!cancelled) {
                    fn();
                }
            }, RETRY_MS);
        };

        const savePoster = (canvas: HTMLCanvasElement) => {
            const now = Date.now();
            if (now - lastPosterSave < POSTER_SAVE_MS) {
                return;
            }
            lastPosterSave = now;
            try {
                const thumb = document.createElement("canvas");
                thumb.width = 480;
                thumb.height = Math.round((canvas.height / canvas.width) * 480) || 270;
                thumb.getContext("2d")?.drawImage(canvas, 0, 0, thumb.width, thumb.height);
                window.sessionStorage.setItem(POSTER_KEY, thumb.toDataURL("image/jpeg", 0.5));
            } catch {
                // Storage full, private mode, or a tainted canvas: no poster.
            }
        };

        const snapshot = (force = false) => {
            const canvas = canvasRef.current;
            if (!canvas || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
                return;
            }
            const now = Date.now();
            if (!force && now - lastSnapshot < SNAPSHOT_MS) {
                return;
            }
            lastSnapshot = now;
            const width = video.videoWidth || 1280;
            const height = video.videoHeight || 720;
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
            }
            const ctx = canvas.getContext("2d");
            if (!ctx) {
                return;
            }
            try {
                ctx.drawImage(video, 0, 0, width, height);
                setHasFrame(true);
                savePoster(canvas);
            } catch {
                // Cross-origin native HLS can taint the canvas.
            }
        };

        const onTimeUpdate = () => {
            lastProgress = Date.now();
            snapshot();
        };
        const onPlaying = () => {
            played = true;
            blocked = false;
            lastProgress = Date.now();
            setPlaying(true);
            setEverPlayed(true);
            setNeedsTap(false);
            setFatal(false);
            snapshot(true);
        };
        const onPauseOrWaiting = () => {
            setPlaying(video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !video.paused);
        };

        const fail = () => {
            if (!cancelled) {
                setFatal(true);
                setPlaying(false);
                setShownAtMs((prev) => prev ?? Date.now());
            }
        };

        // Muted inline autoplay is refused in iOS Low Power Mode and by some
        // data-saver settings. Without a control the viewer sees black forever,
        // so offer one tap.
        const tryPlay = () => {
            void video.play().catch((error: unknown) => {
                if (!cancelled && error instanceof DOMException && error.name === "NotAllowedError") {
                    blocked = true;
                    setNeedsTap(true);
                }
            });
        };
        tapRef.current = () => {
            blocked = false;
            setNeedsTap(false);
            tryPlay();
        };

        const attach = () => {
            if (cancelled) {
                return;
            }
            attachedAt = Date.now();
            lastProgress = attachedAt;
            hls?.destroy();
            hls = null;
            if (!native && Hls.isSupported()) {
                hls = new Hls(hlsLiveConfig());
                hls.attachMedia(video);
                hls.on(Hls.Events.MANIFEST_PARSED, () => {
                    tryPlay();
                });
                hls.on(Hls.Events.ERROR, (_event, data) => {
                    if (data.fatal) {
                        hls?.destroy();
                        hls = null;
                        fail();
                        scheduleRetry(attach);
                    }
                });
                hls.loadSource(playlist);
                return;
            }
            if (!nativeOnError) {
                nativeOnError = () => {
                    if (cancelled || resettingNative) {
                        return;
                    }
                    fail();
                    scheduleRetry(restartNative);
                };
                video.addEventListener("error", nativeOnError);
            }
            video.src = playlist;
            tryPlay();
        };

        const restartNative = () => {
            if (cancelled || !nativeOnError) {
                return;
            }
            resettingNative = true;
            video.removeEventListener("error", nativeOnError);
            video.removeAttribute("src");
            video.load();
            video.addEventListener("error", nativeOnError);
            resettingNative = false;
            attach();
        };

        // hls.js can end up idle without a fatal error (for example after a
        // 404 on the first segment), and a stream can stop advancing. Neither
        // reaches the fatal handler, so re-attach from a timer.
        const watchdog = window.setInterval(() => {
            if (cancelled || blocked || retry !== null) {
                return;
            }
            const action = hlsWatchdogAction({
                attachedAtMs: attachedAt,
                nowMs: Date.now(),
                everPlayed: played,
                lastProgressMs: lastProgress,
                paused: video.paused,
            });
            if (action !== "restart") {
                return;
            }
            fail();
            played = false;
            if (hls) {
                attach();
            } else {
                restartNative();
            }
        }, WATCHDOG_MS);

        video.addEventListener("playing", onPlaying);
        video.addEventListener("pause", onPauseOrWaiting);
        video.addEventListener("waiting", onPauseOrWaiting);
        video.addEventListener("timeupdate", onTimeUpdate);
        attach();

        return () => {
            cancelled = true;
            window.clearInterval(watchdog);
            tapRef.current = null;
            if (retry !== null) {
                window.clearTimeout(retry);
            }
            video.removeEventListener("playing", onPlaying);
            video.removeEventListener("pause", onPauseOrWaiting);
            video.removeEventListener("waiting", onPauseOrWaiting);
            video.removeEventListener("timeupdate", onTimeUpdate);
            if (nativeOnError) {
                video.removeEventListener("error", nativeOnError);
            }
            hls?.destroy();
            video.removeAttribute("src");
            video.load();
        };
    }, [playlist]);

    if (!playlist) {
        return null;
    }

    const filter = lookCss?.trim() ?? "";

    return (
        <div className="relative h-full w-full overflow-hidden bg-zinc-950">
            <div className="absolute inset-0" style={{filter: filter || undefined}}>
                <video
                    ref={videoRef}
                    className="absolute inset-0 h-full w-full object-cover"
                    autoPlay
                    muted
                    playsInline
                    title={title}
                />
                <canvas
                    ref={canvasRef}
                    className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                    style={{
                        opacity: showCover && hasFrame ? 1 : 0,
                        filter: "blur(14px)",
                        transform: "scale(1.06)",
                        transitionProperty: "opacity",
                        transitionDuration: `${COVER_FADE_MS}ms`,
                    }}
                    aria-hidden="true"
                />
                <div
                    className="pointer-events-none absolute inset-0 bg-zinc-950"
                    style={{
                        opacity: showCover && !hasFrame ? 1 : 0,
                        transitionProperty: "opacity",
                        transitionDuration: `${COVER_FADE_MS}ms`,
                    }}
                    aria-hidden="true"
                />
                <div
                    aria-hidden
                    className="pointer-events-none absolute inset-0"
                    style={temperatureStyle ?? {display: "none"}}
                />
            </div>
            <div
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3"
                data-cover-min={COVER_MIN_MS}
                style={{
                    background: "rgba(9, 9, 11, 0.42)",
                    opacity: showCover ? 1 : 0,
                    transitionProperty: "opacity",
                    transitionDuration: `${COVER_FADE_MS}ms`,
                }}
                aria-hidden={!showCover}
            >
                <div
                    className="flex items-center gap-3"
                    style={{
                        filter:
                            "drop-shadow(0 1px 2px rgba(0,0,0,0.95)) drop-shadow(0 0 10px rgba(0,0,0,0.8))",
                    }}
                >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/growCastLogo_green.svg" alt="" width={56} height={56} />
                    <span className="text-[36px] font-semibold tracking-tight text-zinc-50">GrowCast</span>
                </div>
                {fatal ? (
                    <p className="growcast-cover-breathe text-xs font-medium uppercase tracking-[0.16em] text-zinc-300">Reconnecting</p>
                ) : (
                    <p className="growcast-cover-breathe text-xs font-medium uppercase tracking-[0.16em] text-zinc-300">Connecting</p>
                )}
            </div>
            {needsTap ? (
                <button
                    type="button"
                    onClick={() => tapRef.current?.()}
                    className="absolute inset-0 flex cursor-pointer items-center justify-center bg-zinc-950/60 text-sm font-medium text-zinc-50"
                >
                    Tap to play
                </button>
            ) : null}
        </div>
    );
}
