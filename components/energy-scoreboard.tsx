"use client";

import {useEffect, useState, useSyncExternalStore} from "react";
import {APP_TIMEZONE} from "@/lib/app-timezone";
import {berlinHour} from "@/lib/energy/berlin";
import {ENERGY_POLL_MS, fetchEnergyDto, shouldPollEnergy} from "@/lib/energy/poll";
import EnergyFlowmap from "@/components/energy-flowmap";
import EnergyWater from "@/components/energy-water";
import {
    formatEur,
    formatHoursOn,
    formatKwh,
    formatSharePct,
    formatWatts,
} from "@/lib/energy/format";
import type {
    EnergyPublicDto,
    EnergySeries,
    EnergySeriesWindows,
    EnergyWindow,
} from "@/lib/energy/types";
import {
    PUBLIC_AXIS_LABEL,
    PUBLIC_CHIP_OFF,
    PUBLIC_CHIP_ON,
    PUBLIC_EMPTY_BODY,
    PUBLIC_FOCUS_INSET,
} from "@/lib/public-ui";
import {
    WORKSPACE_AREA,
    WORKSPACE_HAIRLINE,
    WORKSPACE_PAD,
    WORKSPACE_TITLE,
    WORKSPACE_VT,
} from "@/lib/workspace";

type WindowKey = keyof EnergySeriesWindows;

const WINDOW_KEYS: WindowKey[] = ["today", "7d", "30d", "grow"];
const GRAPH_WINDOW_SLOT = "growcast.energy.graphWindow";
const WATER_WINDOW_SLOT = "growcast.energy.waterWindow";

function parseWindowKey(value: string | null): WindowKey | null {
    return WINDOW_KEYS.find((key) => key === value) ?? null;
}

function persistWindowKey(slot: string, key: WindowKey): void {
    try {
        sessionStorage.setItem(slot, key);
    } catch {
        // private mode
    }
}

const persistListeners = new Map<string, Set<() => void>>();

function subscribePersistedWindowKey(slot: string, onChange: () => void): () => void {
    let listeners = persistListeners.get(slot);
    if (!listeners) {
        listeners = new Set();
        persistListeners.set(slot, listeners);
    }
    listeners.add(onChange);
    return () => {
        listeners.delete(onChange);
        if (listeners.size === 0) {
            persistListeners.delete(slot);
        }
    };
}

function notifyPersistedWindowKey(slot: string): void {
    persistListeners.get(slot)?.forEach((listener) => listener());
}

function readPersistedWindowKey(slot: string): WindowKey {
    try {
        return parseWindowKey(sessionStorage.getItem(slot)) ?? "today";
    } catch {
        return "today";
    }
}

function usePersistedWindowKey(slot: string): [WindowKey, (key: WindowKey) => void] {
    const windowKey = useSyncExternalStore<WindowKey>(
        (onChange) => subscribePersistedWindowKey(slot, onChange),
        () => readPersistedWindowKey(slot),
        () => "today",
    );
    function onWindowKey(key: WindowKey) {
        persistWindowKey(slot, key);
        notifyPersistedWindowKey(slot);
    }
    return [windowKey, onWindowKey];
}

const CHIPS: {key: WindowKey; label: string}[] = [
    {key: "today", label: "24h"},
    {key: "7d", label: "7 days"},
    {key: "30d", label: "30 days"},
    {key: "grow", label: "This grow"},
];

const PLOT_H = 160;
const PLOT_W = 600;

function WindowTile({
    title,
    window,
}: {
    title: string;
    window: EnergyWindow;
}) {
    return (
        <div className={`border-b p-4 last:border-b-0 lg:border-b-0 lg:border-r lg:last:border-r-0 ${WORKSPACE_HAIRLINE}`}>
            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                {title}
            </p>
            <p className="mt-2 text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                {formatKwh(window.kWh)} kWh
            </p>
            <p className="mt-1 text-sm tabular-nums text-zinc-600 dark:text-zinc-300">
                {window.costEur === null ? "—" : `${formatEur(window.costEur)} €`}
            </p>
        </div>
    );
}

function DeviceTable({dto, flush = false}: {dto: EnergyPublicDto; flush?: boolean}) {
    return (
        <section
            className={
                flush
                    ? `${WORKSPACE_AREA.table} ${WORKSPACE_VT.table}`
                    : "overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950"
            }
        >
            <div className={`${WORKSPACE_PAD} pb-0`}>
                <h2 className={`${WORKSPACE_TITLE} mb-0`}>Device totals</h2>
            </div>
            <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] text-left text-sm">
                <thead className="border-b border-zinc-200 bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                    <tr>
                        <th className="px-4 py-3 font-semibold">Device</th>
                        <th className="px-4 py-3 font-semibold">Hours on</th>
                        <th className="px-4 py-3 font-semibold">kWh</th>
                        <th className="px-4 py-3 font-semibold">€</th>
                        <th className="px-4 py-3 font-semibold">Share</th>
                    </tr>
                </thead>
                <tbody>
                    {dto.devices.length === 0 ? (
                        <tr>
                            <td
                                className="px-4 py-6 text-zinc-500 dark:text-zinc-400"
                                colSpan={5}
                            >
                                No actuator runtime logged for this grow yet.
                            </td>
                        </tr>
                    ) : (
                        dto.devices.map((row) => (
                            <tr
                                key={`${row.name}:${row.label}`}
                                className="border-t border-zinc-200 dark:border-zinc-800"
                            >
                                <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">
                                    <span className="font-medium">{row.label}</span>
                                    <span className="mt-0.5 block text-xs text-zinc-500 dark:text-zinc-400">
                                        {row.name}
                                    </span>
                                </td>
                                <td className="px-4 py-3 tabular-nums text-zinc-700 dark:text-zinc-300">
                                    {formatHoursOn(row.hoursOn)}
                                </td>
                                <td className="px-4 py-3 tabular-nums text-zinc-700 dark:text-zinc-300">
                                    {formatKwh(row.kWh)}
                                </td>
                                <td className="px-4 py-3 tabular-nums text-zinc-700 dark:text-zinc-300">
                                    {row.costEur === null ? "—" : formatEur(row.costEur)}
                                </td>
                                <td className="px-4 py-3 tabular-nums text-zinc-700 dark:text-zinc-300">
                                    {formatSharePct(row.sharePct)}
                                </td>
                            </tr>
                        ))
                    )}
                </tbody>
                </table>
            </div>
        </section>
    );
}

function padHour(hour: number): string {
    return String(hour).padStart(2, "0");
}

function formatDayLabel(iso: string, withYear: boolean): string {
    return new Intl.DateTimeFormat("en-GB", {
        timeZone: APP_TIMEZONE,
        day: "numeric",
        month: "short",
        ...(withYear ? {year: "numeric"} : {}),
    }).format(new Date(iso));
}

function berlinYear(iso: string): number {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: APP_TIMEZONE,
        year: "numeric",
    }).formatToParts(new Date(iso));
    return Number(parts.find((part) => part.type === "year")?.value);
}

function axisLabels(series: EnergySeries): {start: string; mid: string; end: string} {
    const points = series.points;
    if (points.length === 0) {
        return {start: "", mid: "", end: ""};
    }
    const mid = points[Math.floor((points.length - 1) / 2)];
    if (series.kind === "hour") {
        return {
            start: padHour(berlinHour(Date.parse(points[0].t))),
            mid: padHour(berlinHour(Date.parse(mid.t))),
            end: "now",
        };
    }
    if (series.kind === "slot6h") {
        const withYear = berlinYear(points[0].t) !== berlinYear(points[points.length - 1].t);
        return {
            start: formatDayLabel(points[0].t, withYear),
            mid: formatDayLabel(mid.t, withYear),
            end: "now",
        };
    }
    const withYear = berlinYear(points[0].t) !== berlinYear(points[points.length - 1].t);
    return {
        start: formatDayLabel(points[0].t, withYear),
        mid: formatDayLabel(mid.t, withYear),
        end: formatDayLabel(points[points.length - 1].t, withYear),
    };
}

function tooltipLabel(series: EnergySeries, index: number): string {
    const point = series.points[index];
    const watts = `${formatWatts(point.watts)} W`;
    if (series.kind === "hour" || series.kind === "slot6h") {
        return `${padHour(berlinHour(Date.parse(point.t)))}:00 · ${watts}`;
    }
    return `${formatDayLabel(point.t, false)} · ${watts}`;
}

function n(value: number): number {
    return Math.round(value * 100) / 100;
}

type LaidOut = {
    x0: number;
    x1: number;
    y: number;
    held: boolean;
};

function layoutPoints(points: EnergySeries["points"], yMax: number): LaidOut[] {
    const count = Math.max(points.length, 1);
    return points.map((point, i) => ({
        x0: (i / count) * PLOT_W,
        x1: ((i + 1) / count) * PLOT_W,
        y: PLOT_H - (point.watts / yMax) * PLOT_H,
        held: Boolean(point.held),
    }));
}

function groupRuns(layout: LaidOut[]): LaidOut[][] {
    const runs: LaidOut[][] = [];
    let current: LaidOut[] = [];
    let held: boolean | null = null;
    for (const point of layout) {
        if (held === null || point.held !== held) {
            if (current.length > 0) {
                runs.push(current);
            }
            current = [point];
            held = point.held;
        } else {
            current.push(point);
        }
    }
    if (current.length > 0) {
        runs.push(current);
    }
    return runs;
}

function fillPath(run: LaidOut[]): string {
    const first = run[0];
    const last = run[run.length - 1];
    let d = `M${n(first.x0)} ${n(PLOT_H)} L${n(first.x0)} ${n(first.y)} H${n(first.x1)}`;
    for (let i = 1; i < run.length; i += 1) {
        d += ` V${n(run[i].y)} H${n(run[i].x1)}`;
    }
    d += ` L${n(last.x1)} ${n(PLOT_H)} Z`;
    return d;
}

function strokePath(run: LaidOut[], prevY: number | null): string {
    const first = run[0];
    let d =
        prevY === null
            ? `M${n(first.x0)} ${n(first.y)}`
            : `M${n(first.x0)} ${n(prevY)} V${n(first.y)}`;
    d += ` H${n(first.x1)}`;
    for (let i = 1; i < run.length; i += 1) {
        d += ` V${n(run[i].y)} H${n(run[i].x1)}`;
    }
    return d;
}

function EnergyWattsPlot({series}: {series: EnergySeries}) {
    const points = series.points;
    const peak = points.reduce((max, point) => Math.max(max, point.watts), 0);
    const yMax = Math.max(peak, 1);
    const layout = layoutPoints(points, yMax);
    const runs = groupRuns(layout);
    const labels = axisLabels(series);
    const peakLabel = String(Math.round(yMax));
    const midLabel = String(Math.round(yMax / 2));

    return (
        <div>
            <div className="flex">
                <div
                    className={`flex w-9 shrink-0 flex-col justify-between pr-1 text-right ${PUBLIC_AXIS_LABEL}`}
                    style={{height: PLOT_H}}
                >
                    <span>{peakLabel}</span>
                    <span>{midLabel}</span>
                    <span>0 W</span>
                </div>
                <div className="relative min-w-0 flex-1" style={{height: PLOT_H}}>
                    <svg
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 h-full w-full"
                        viewBox={`0 0 ${PLOT_W} ${PLOT_H}`}
                        preserveAspectRatio="none"
                    >
                        <line
                            x1={0}
                            x2={PLOT_W}
                            y1={0}
                            y2={0}
                            className="stroke-zinc-200 dark:stroke-zinc-800"
                            strokeWidth={1}
                            vectorEffect="nonScalingStroke"
                        />
                        <line
                            x1={0}
                            x2={PLOT_W}
                            y1={PLOT_H / 2}
                            y2={PLOT_H / 2}
                            className="stroke-zinc-200 dark:stroke-zinc-800"
                            strokeWidth={1}
                            vectorEffect="nonScalingStroke"
                        />
                        <line
                            x1={0}
                            x2={PLOT_W}
                            y1={PLOT_H}
                            y2={PLOT_H}
                            className="stroke-zinc-200 dark:stroke-zinc-800"
                            strokeWidth={1}
                            vectorEffect="nonScalingStroke"
                        />
                        {runs.map((run, index) => {
                            if (run[0].held) {
                                return null;
                            }
                            return (
                                <path
                                    key={`fill-${index}`}
                                    d={fillPath(run)}
                                    className="fill-[rgba(22,163,74,0.12)] dark:fill-[rgba(74,222,128,0.15)]"
                                />
                            );
                        })}
                        {runs.map((run, index) => {
                            const prev = index === 0 ? null : runs[index - 1];
                            const prevY = prev ? prev[prev.length - 1].y : null;
                            return (
                                <path
                                    key={`line-${index}`}
                                    d={strokePath(run, prevY)}
                                    fill="none"
                                    strokeWidth={2}
                                    strokeLinejoin="miter"
                                    strokeLinecap="butt"
                                    strokeDasharray={run[0].held ? "5 4" : undefined}
                                    vectorEffect="nonScalingStroke"
                                    className="stroke-[#16a34a] dark:stroke-[#4ade80]"
                                />
                            );
                        })}
                    </svg>
                    <div className="absolute inset-0 flex">
                        {points.map((point, index) => {
                            const label = tooltipLabel(series, index);
                            return (
                                <button
                                    key={point.t ?? index}
                                    type="button"
                                    aria-label={label}
                                    className={`group relative z-[1] h-full min-w-0 flex-1 border-0 bg-transparent p-0 ${PUBLIC_FOCUS_INSET}`}
                                >
                                    <span className="pointer-events-none absolute inset-y-0 left-1/2 hidden w-px -translate-x-1/2 bg-zinc-900/40 group-hover:block group-focus:block dark:bg-zinc-100/40"/>
                                    <span className="pointer-events-none absolute left-1/2 top-1 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-zinc-900 px-2 py-1 text-xs tabular-nums text-white group-hover:block group-focus:block dark:bg-zinc-100 dark:text-zinc-900">
                                        {label}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            </div>
            <div className={`mt-2 flex justify-between pl-9 ${PUBLIC_AXIS_LABEL}`}>
                <span>{labels.start}</span>
                <span>{labels.mid}</span>
                <span>{labels.end}</span>
            </div>
        </div>
    );
}

function EnergyGraphCard({
    series,
    windowKey,
    onWindowKey,
}: {
    series: EnergySeriesWindows;
    windowKey: WindowKey;
    onWindowKey: (key: WindowKey) => void;
}) {
    const selected = series[windowKey] ?? series.today;

    return (
        <section className={`${WORKSPACE_AREA.watts} ${WORKSPACE_VT.mid} ${WORKSPACE_PAD}`}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className={`${WORKSPACE_TITLE} mb-0`}>Power</h2>
            </div>
            <div className="relative z-10 mb-4 flex flex-wrap gap-2">
                {CHIPS.map((chip) => {
                    const pressed = chip.key === windowKey;
                    return (
                        <button
                            key={chip.key}
                            type="button"
                            aria-pressed={pressed}
                            onPointerDown={(event) => {
                                event.preventDefault();
                                onWindowKey(chip.key);
                            }}
                            onClick={() => onWindowKey(chip.key)}
                            className={pressed ? PUBLIC_CHIP_ON : PUBLIC_CHIP_OFF}
                        >
                            {chip.label}
                        </button>
                    );
                })}
            </div>
            <EnergyWattsPlot series={selected}/>
        </section>
    );
}

function usePolledEnergyDto(initial: EnergyPublicDto | null): EnergyPublicDto | null {
    const [dto, setDto] = useState(initial);
    const [prevInitial, setPrevInitial] = useState(initial);
    if (initial !== prevInitial) {
        setPrevInitial(initial);
        setDto(initial);
    }
    useEffect(() => {
        let cancelled = false;
        async function tick() {
            if (!shouldPollEnergy(document.visibilityState === "visible")) {
                return;
            }
            const next = await fetchEnergyDto();
            if (!cancelled && next) {
                setDto(next);
            }
        }
        void tick();
        const id = window.setInterval(() => {
            void tick();
        }, ENERGY_POLL_MS);
        function onVisibility() {
            if (document.visibilityState === "visible") {
                void tick();
            }
        }
        document.addEventListener("visibilitychange", onVisibility);
        return () => {
            cancelled = true;
            window.clearInterval(id);
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, []);
    return dto;
}

export default function EnergyScoreboard({dto: initial = null}: {dto?: EnergyPublicDto | null}) {
    const dto = usePolledEnergyDto(initial);
    const [graphWindow, setGraphWindow] = usePersistedWindowKey(GRAPH_WINDOW_SLOT);
    const [waterWindow, setWaterWindow] = usePersistedWindowKey(WATER_WINDOW_SLOT);
    if (!dto) {
        return (
            <>
                <section
                    className={`${WORKSPACE_AREA.kwh} ${WORKSPACE_VT.side} ${WORKSPACE_PAD}`}
                    aria-busy="true"
                >
                    <h2 className={WORKSPACE_TITLE}>Energy</h2>
                    <p className={PUBLIC_EMPTY_BODY}>Loading live energy…</p>
                </section>
                <section className={`${WORKSPACE_AREA.watts} ${WORKSPACE_VT.mid} ${WORKSPACE_PAD}`} />
                <section className={`${WORKSPACE_AREA.flow} ${WORKSPACE_VT.flow} ${WORKSPACE_PAD}`} />
                <section className={`${WORKSPACE_AREA.water} ${WORKSPACE_VT.water} ${WORKSPACE_PAD}`} />
                <section className={`${WORKSPACE_AREA.table} ${WORKSPACE_VT.table}`} />
            </>
        );
    }
    return (
        <>
            {dto.empty ? (
                <section className={`${WORKSPACE_AREA.kwh} ${WORKSPACE_VT.side} ${WORKSPACE_PAD}`}>
                    <h2 className={WORKSPACE_TITLE}>Energy</h2>
                    <p className={PUBLIC_EMPTY_BODY}>
                        Energy starts when live devices are flowing.
                    </p>
                </section>
            ) : dto.windows ? (
                <>
                    <section className={`${WORKSPACE_AREA.kwh} ${WORKSPACE_VT.side} grid h-full grid-cols-2 lg:grid-cols-5`}>
                        <div className={`border-b p-4 lg:border-b-0 lg:border-r ${WORKSPACE_HAIRLINE}`}>
                            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                                Now
                            </p>
                            <p
                                className={`mt-2 text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 ${
                                    dto.nowWattsStale ? "opacity-50" : ""
                                }`}
                            >
                                {dto.nowWatts === null ? "—" : `${formatWatts(dto.nowWatts)} W`}
                            </p>
                        </div>
                        <WindowTile title="24h" window={dto.windows.today}/>
                        <WindowTile title="7 days" window={dto.windows["7d"]}/>
                        <WindowTile title="30 days" window={dto.windows["30d"]}/>
                        <WindowTile title="This grow" window={dto.windows.grow}/>
                    </section>
                    {dto.series ? (
                        <EnergyGraphCard
                            series={dto.series}
                            windowKey={graphWindow}
                            onWindowKey={setGraphWindow}
                        />
                    ) : null}
                    {dto.flow ? <EnergyFlowmap flow={dto.flow} flush/> : null}
                    {dto.water ? (
                        <EnergyWater
                            water={dto.water}
                            windowKey={waterWindow}
                            onWindowKey={setWaterWindow}
                            flush
                        />
                    ) : null}
                    <DeviceTable dto={dto} flush/>
                </>
            ) : (
                <DeviceTable dto={dto} flush/>
            )}
        </>
    );
}

export function EnergyArchiveSection({dto}: {dto: EnergyPublicDto}) {
    if (dto.empty) {
        return null;
    }

    return (
        <section className="space-y-4">
            <article className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
                <h2 className="mb-4 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                    Energy
                </h2>
                <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                            This grow
                        </p>
                        <p className="mt-2 text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                            {formatKwh(dto.kWh)} kWh
                        </p>
                        <p className="mt-1 text-sm tabular-nums text-zinc-600 dark:text-zinc-300">
                            {dto.costEur === null ? "—" : `${formatEur(dto.costEur)} €`}
                        </p>
                    </div>
                </div>
            </article>
            <DeviceTable dto={dto}/>
        </section>
    );
}
