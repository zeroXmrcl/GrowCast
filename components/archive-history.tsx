"use client";

import {useEffect, useMemo, useState} from "react";
import {archivePluginFilePublicUrl} from "@/lib/archive-plugin-file-url";
import type {ArchiveHistoryFormat, ArchiveHistoryRange, ArchiveHistorySeries} from "@/lib/plugins/types";

const RANGE_CHIPS: {key: ArchiveHistoryRange; label: string}[] = [
    {key: "day", label: "Day"},
    {key: "week", label: "Week"},
    {key: "grow", label: "Whole grow"},
];

type HistoryWidget = {
    file: string;
    format: ArchiveHistoryFormat;
    ranges?: ArchiveHistoryRange[];
    series?: ArchiveHistorySeries[];
    stacked?: boolean;
    unit?: string;
    path?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finite(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function rangeMs(range: ArchiveHistoryRange, endMs: number): number {
    if (range === "day") {
        return 24 * 60 * 60 * 1000;
    }
    if (range === "week") {
        return 7 * 24 * 60 * 60 * 1000;
    }
    return Number.POSITIVE_INFINITY;
}

function pickWindow(raw: unknown, pathKey: string | undefined, range: ArchiveHistoryRange): unknown {
    if (!isRecord(raw)) {
        return raw;
    }
    const root = pathKey && isRecord(raw[pathKey]) ? raw[pathKey] : raw;
    if (!isRecord(root)) {
        return raw;
    }
    if (range in root) {
        return root[range];
    }
    if (range === "day" && "today" in root) {
        return root.today;
    }
    if (range === "week" && "7d" in root) {
        return root["7d"];
    }
    return root;
}

type Sample = {t: string; ms: number; values: Record<string, number | null>};

function climateSamples(raw: unknown, keys: string[]): Sample[] {
    if (!isRecord(raw) || !isRecord(raw.days)) {
        return [];
    }
    const samples: Sample[] = [];
    for (const day of Object.values(raw.days)) {
        if (!isRecord(day) || !Array.isArray(day.points)) {
            continue;
        }
        for (const point of day.points) {
            if (!isRecord(point) || typeof point.t !== "string") {
                continue;
            }
            const ms = Date.parse(point.t);
            if (!Number.isFinite(ms)) {
                continue;
            }
            const values: Record<string, number | null> = {};
            for (const key of keys) {
                values[key] = finite(point[key]) ? point[key] : null;
            }
            samples.push({t: point.t, ms, values});
        }
    }
    samples.sort((a, b) => a.ms - b.ms);
    return samples;
}

function energySeriesSamples(raw: unknown): Sample[] {
    const points = isRecord(raw) && Array.isArray(raw.points) ? raw.points : [];
    const samples: Sample[] = [];
    for (const point of points) {
        if (!isRecord(point) || typeof point.t !== "string") {
            continue;
        }
        const ms = Date.parse(point.t);
        if (!Number.isFinite(ms)) {
            continue;
        }
        samples.push({
            t: point.t,
            ms,
            values: {watts: finite(point.watts) ? point.watts : finite(point.value) ? point.value : null},
        });
    }
    return samples;
}

function solarSamples(raw: unknown): Sample[] {
    const buckets = isRecord(raw) && Array.isArray(raw.buckets) ? raw.buckets : [];
    const samples: Sample[] = [];
    for (const bucket of buckets) {
        if (!isRecord(bucket) || typeof bucket.t !== "string") {
            continue;
        }
        const ms = Date.parse(bucket.t);
        if (!Number.isFinite(ms)) {
            continue;
        }
        samples.push({
            t: bucket.t,
            ms,
            values: {
                tentFromPvW: finite(bucket.tentFromPvW) ? bucket.tentFromPvW : null,
                tentFromBatteryW: finite(bucket.tentFromBatteryW) ? bucket.tentFromBatteryW : null,
                tentFromGridW: finite(bucket.tentFromGridW) ? bucket.tentFromGridW : null,
            },
        });
    }
    return samples;
}

function downsample(samples: Sample[], keys: string[], maxPoints: number): Sample[] {
    if (samples.length <= maxPoints) {
        return samples;
    }
    const bucket = samples.length / maxPoints;
    const out: Sample[] = [];
    for (let i = 0; i < maxPoints; i += 1) {
        const start = Math.floor(i * bucket);
        const end = Math.min(samples.length, Math.floor((i + 1) * bucket) || start + 1);
        const slice = samples.slice(start, Math.max(end, start + 1));
        const values: Record<string, number | null> = {};
        for (const key of keys) {
            let sum = 0;
            let count = 0;
            for (const sample of slice) {
                const value = sample.values[key];
                if (finite(value)) {
                    sum += value;
                    count += 1;
                }
            }
            values[key] = count > 0 ? sum / count : null;
        }
        const mid = slice[Math.floor(slice.length / 2)] ?? slice[0];
        if (mid) {
            out.push({t: mid.t, ms: mid.ms, values});
        }
    }
    return out;
}

function LineChart({
    samples,
    series,
    stacked = false,
    unit,
}: {
    samples: Sample[];
    series: ArchiveHistorySeries[];
    stacked?: boolean;
    unit?: string;
}) {
    const width = 720;
    const height = 180;
    const padL = 40;
    const padR = 12;
    const padT = 10;
    const padB = 24;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;
    if (samples.length === 0) {
        return <p className="text-sm text-zinc-500 dark:text-zinc-400">No samples in this range.</p>;
    }
    const max = Math.max(
        1,
        ...samples.map((sample) => {
            if (stacked) {
                return series.reduce((sum, line) => {
                    const value = sample.values[line.key];
                    return sum + (finite(value) && value > 0 ? value : 0);
                }, 0);
            }
            return Math.max(
                0,
                ...series.map((line) => {
                    const value = sample.values[line.key];
                    return finite(value) ? Math.abs(value) : 0;
                }),
            );
        }),
    );
    const gap = innerW / Math.max(samples.length, 1);
    const barW = Math.max(1.5, gap * 0.7);

    return (
        <div>
            <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img">
                {[0, 0.5, 1].map((frac) => {
                    const y = padT + innerH - frac * innerH;
                    return (
                        <g key={frac}>
                            <line
                                x1={padL}
                                x2={width - padR}
                                y1={y}
                                y2={y}
                                className="stroke-zinc-200 dark:stroke-zinc-800"
                            />
                            <text x={4} y={y + 3} fontSize="9" className="fill-zinc-400">
                                {max >= 10 ? Math.round(max * frac) : (max * frac).toFixed(1)}
                                {frac === 1 && unit ? ` ${unit}` : ""}
                            </text>
                        </g>
                    );
                })}
                {stacked
                    ? samples.map((sample, i) => {
                          let y = padT + innerH;
                          const x = padL + i * gap + (gap - barW) / 2;
                          return series.map((line) => {
                              const value = sample.values[line.key];
                              const mag = finite(value) && value > 0 ? value : 0;
                              const h = (mag / max) * innerH;
                              y -= h;
                              return (
                                  <rect
                                      key={`${line.key}-${sample.t}`}
                                      x={x}
                                      y={y}
                                      width={barW}
                                      height={h}
                                      fill={line.color ?? "#71717a"}
                                  />
                              );
                          });
                      })
                    : series.map((line) => {
                          const d = samples
                              .map((sample, i) => {
                                  const value = sample.values[line.key];
                                  if (!finite(value)) {
                                      return null;
                                  }
                                  const x = padL + i * gap + gap / 2;
                                  const y = padT + innerH - (Math.abs(value) / max) * innerH;
                                  return `${x},${y}`;
                              })
                              .filter(Boolean)
                              .join(" ");
                          return (
                              <polyline
                                  key={line.key}
                                  fill="none"
                                  stroke={line.color ?? "#ea580c"}
                                  strokeWidth="1.5"
                                  points={d}
                              />
                          );
                      })}
            </svg>
            <div className="mt-2 flex flex-wrap gap-3 text-xs text-zinc-500 dark:text-zinc-400">
                {series.map((line) => (
                    <span key={line.key} className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-2 w-2" style={{background: line.color ?? "#71717a"}} />
                        {line.label}
                    </span>
                ))}
            </div>
        </div>
    );
}

type FlowRow = {
    label: string;
    cells: Array<{duty: number; alert: number; mark?: string | null}>;
};

function DutyGrid({raw}: {raw: unknown}) {
    if (!isRecord(raw) || !Array.isArray(raw.rows)) {
        return <p className="text-sm text-zinc-500 dark:text-zinc-400">No actuator runtime in this range.</p>;
    }
    const rows: FlowRow[] = raw.rows.map((row) => {
        const record = isRecord(row) ? row : {};
        const cells = Array.isArray(record.cells)
            ? record.cells.map((cell) => {
                  const item = isRecord(cell) ? cell : {};
                  return {
                      duty: finite(item.duty) ? Math.min(1, Math.max(0, item.duty)) : 0,
                      alert: finite(item.alert) ? Math.min(1, Math.max(0, item.alert)) : 0,
                      mark: typeof item.mark === "string" ? item.mark : null,
                  };
              })
            : [];
        return {
            label: typeof record.label === "string" ? record.label : "Device",
            cells,
        };
    });
    if (rows.length === 0) {
        return <p className="text-sm text-zinc-500 dark:text-zinc-400">No actuator runtime in this range.</p>;
    }
    return (
        <div className="space-y-2">
            {rows.map((row) => {
                const last = row.cells[row.cells.length - 1];
                const active = row.cells.some((cell) => cell.duty > 0);
                const alarmed = last?.alert && last.alert > 0;
                return (
                    <div key={row.label} className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-3">
                        <p
                            className={`truncate rounded-lg px-2 py-1 text-[11px] ${
                                alarmed
                                    ? "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300"
                                    : active
                                      ? "bg-[#0c7700]/15 text-[#0c7700] dark:bg-[#0c7700]/35 dark:text-[#cfe3c6]"
                                      : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                            }`}
                        >
                            {row.label}
                            {last?.mark ? ` ${last.mark}` : ""}
                        </p>
                        <div className="flex h-3.5 overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800">
                            {row.cells.map((cell, index) => {
                                const rest = Math.max(0, 1 - cell.duty - cell.alert);
                                return (
                                    <div key={index} className="flex min-w-0 flex-1">
                                        {cell.duty > 0 ? (
                                            <div className="bg-[#0c7700]" style={{flex: cell.duty}} />
                                        ) : null}
                                        {cell.alert > 0 ? (
                                            <div className="bg-[#8b2e2e]" style={{flex: cell.alert}} />
                                        ) : null}
                                        {rest > 0 ? <div style={{flex: rest}} /> : null}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

function WaterBars({raw}: {raw: unknown}) {
    if (!isRecord(raw) || !Array.isArray(raw.cells)) {
        return <p className="text-sm text-zinc-500 dark:text-zinc-400">No humidifier use in this range.</p>;
    }
    const cells = raw.cells.map((cell) => {
        const item = isRecord(cell) ? cell : {};
        return {
            liters: finite(item.liters) ? item.liters : 0,
            empty: item.empty === true,
        };
    });
    const max = Math.max(0.05, ...cells.map((cell) => cell.liters));
    const total = finite(raw.liters) ? raw.liters : cells.reduce((sum, cell) => sum + cell.liters, 0);
    if (cells.length === 0) {
        return <p className="text-sm text-zinc-500 dark:text-zinc-400">No humidifier use in this range.</p>;
    }
    return (
        <div>
            <p className="mb-2 text-sm tabular-nums text-zinc-700 dark:text-zinc-300">
                {total >= 1 ? `${total.toFixed(2)} L` : `${Math.round(total * 1000)} ml`} humidifier water
            </p>
            <div className="flex h-28 items-end gap-[2px]">
                {cells.map((cell, index) => (
                    <div key={index} className="relative min-w-0 flex-1">
                        {cell.empty ? (
                            <span className="absolute -top-3 left-1/2 -translate-x-1/2 text-[10px] text-red-600">
                                empty
                            </span>
                        ) : null}
                        <div
                            className={`w-full ${cell.empty ? "bg-red-700/80" : "bg-sky-600"}`}
                            style={{height: `${Math.max(2, (cell.liters / max) * 100)}%`}}
                        />
                    </div>
                ))}
            </div>
        </div>
    );
}

export function ArchiveHistoryWidget({
    archiveId,
    pluginId,
    widget,
}: {
    archiveId: string;
    pluginId: string;
    widget: HistoryWidget;
}) {
    const ranges = widget.ranges && widget.ranges.length > 0 ? widget.ranges : RANGE_CHIPS.map((chip) => chip.key);
    const [range, setRange] = useState<ArchiveHistoryRange>(ranges[0] ?? "grow");
    const [raw, setRaw] = useState<unknown>(null);
    const [error, setError] = useState(false);
    const url = archivePluginFilePublicUrl(archiveId, pluginId, widget.file);

    useEffect(() => {
        if (!url) {
            setError(true);
            return;
        }
        let cancelled = false;
        fetch(url, {cache: "force-cache"})
            .then((response) => (response.ok ? response.json() : Promise.reject(new Error("missing"))))
            .then((body: unknown) => {
                if (!cancelled) {
                    setRaw(body);
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setError(true);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [url]);

    const climateKeys = (widget.series ?? [
        {key: "tempC", label: "Temperature"},
        {key: "humidityPct", label: "Humidity"},
        {key: "vpd", label: "VPD"},
    ]).map((item) => item.key);

    const climate = useMemo(() => {
        if (widget.format !== "climate-days" || !raw) {
            return [];
        }
        const samples = climateSamples(raw, climateKeys);
        if (samples.length === 0) {
            return samples;
        }
        const endMs = samples[samples.length - 1]?.ms ?? 0;
        const window = rangeMs(range, endMs);
        const startMs = Number.isFinite(window) ? endMs - window : samples[0]?.ms ?? 0;
        return downsample(
            samples.filter((sample) => sample.ms >= startMs),
            climateKeys,
            720,
        );
    }, [climateKeys, raw, range, widget.format]);

    if (error || !url) {
        return <p className="text-sm text-zinc-500 dark:text-zinc-400">Archive file is missing.</p>;
    }
    if (raw === null) {
        return <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading history...</p>;
    }

    const windowed = pickWindow(raw, widget.path, range);

    return (
        <div>
            <div className="mb-3 flex flex-wrap gap-2">
                {RANGE_CHIPS.filter((chip) => ranges.includes(chip.key)).map((chip) => (
                    <button
                        key={chip.key}
                        type="button"
                        onClick={() => setRange(chip.key)}
                        className={
                            range === chip.key
                                ? "h-8 border border-zinc-900 px-3 text-xs text-zinc-900 dark:border-zinc-100 dark:text-zinc-100"
                                : "h-8 border border-zinc-200 px-3 text-xs text-zinc-500 hover:border-zinc-400 dark:border-zinc-800 dark:text-zinc-400"
                        }
                    >
                        {chip.label}
                    </button>
                ))}
            </div>
            {widget.format === "climate-days" ? (
                <LineChart
                    samples={climate}
                    series={
                        widget.series ?? [
                            {key: "tempC", label: "Temperature", color: "#ea580c", unit: "C"},
                            {key: "humidityPct", label: "Humidity", color: "#0284c7", unit: "%"},
                            {key: "vpd", label: "VPD", color: "#7c3aed", unit: "kPa"},
                        ]
                    }
                    unit={widget.unit}
                />
            ) : null}
            {widget.format === "energy-series" ? (
                <LineChart
                    samples={energySeriesSamples(windowed)}
                    series={widget.series ?? [{key: "watts", label: "Power", color: "#0c7700", unit: "W"}]}
                    unit={widget.unit ?? "W"}
                />
            ) : null}
            {widget.format === "solar-split" ? (
                <LineChart
                    samples={solarSamples(windowed)}
                    series={
                        widget.series ?? [
                            {key: "tentFromPvW", label: "Tent from PV", color: "#16a34a"},
                            {key: "tentFromBatteryW", label: "Tent from battery", color: "#0c7700"},
                            {key: "tentFromGridW", label: "Tent from grid", color: "#0369a1"},
                        ]
                    }
                    stacked={widget.stacked !== false}
                    unit={widget.unit ?? "W"}
                />
            ) : null}
            {widget.format === "duty-grid" ? <DutyGrid raw={windowed} /> : null}
            {widget.format === "water-bars" ? <WaterBars raw={windowed} /> : null}
        </div>
    );
}
