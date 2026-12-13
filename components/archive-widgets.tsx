import ReactMarkdown from "react-markdown";
import {ArchiveInfoRow, ArchivePanel} from "@/components/archive-board";
import {ArchiveHistoryWidget} from "@/components/archive-history";
import {archiveRelativePublicUrl} from "@/lib/archive-view";
import {WORKSPACE_HAIRLINE, WORKSPACE_PAD, WORKSPACE_SPLIT_B, WORKSPACE_TITLE} from "@/lib/workspace";
import {markdownUrlTransform} from "@/lib/url-policy";
import type {ArchiveSeriesLine, ArchiveWidget} from "@/lib/plugins/types";

function finite(value: number | null | undefined): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function SeriesChart({
    series,
    stacked = false,
    unit,
}: {
    series: ArchiveSeriesLine[];
    stacked?: boolean;
    unit?: string;
}) {
    const width = 720;
    const height = 180;
    const padL = 36;
    const padR = 12;
    const padT = 10;
    const padB = 24;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;
    const allPoints = series.flatMap((line) => line.points);
    const times = [...new Set(allPoints.map((point) => point.t))].sort();
    if (times.length === 0) {
        return <p className="text-sm text-zinc-500 dark:text-zinc-400">No samples in this series.</p>;
    }
    const index = new Map(times.map((t, i) => [t, i]));
    const max = Math.max(
        1,
        ...times.map((t) => {
            if (stacked) {
                return series.reduce((sum, line) => {
                    const point = line.points.find((item) => item.t === t);
                    return sum + (finite(point?.value) && point.value > 0 ? point.value : 0);
                }, 0);
            }
            return Math.max(
                0,
                ...series.map((line) => {
                    const point = line.points.find((item) => item.t === t);
                    return finite(point?.value) ? Math.abs(point.value) : 0;
                }),
            );
        }),
    );
    const gap = innerW / Math.max(times.length, 1);
    const barW = Math.max(2, gap * 0.7);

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
                            </text>
                        </g>
                    );
                })}
                {stacked
                    ? times.map((t, i) => {
                          let y = padT + innerH;
                          const x = padL + i * gap + (gap - barW) / 2;
                          return series.map((line) => {
                              const point = line.points.find((item) => item.t === t);
                              const value = finite(point?.value) && point.value > 0 ? point.value : 0;
                              if (value <= 0) {
                                  return null;
                              }
                              const h = (value / max) * innerH;
                              y -= h;
                              return (
                                  <rect
                                      key={`${line.key}-${t}`}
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
                          const d = times
                              .map((t, i) => {
                                  const point = line.points.find((item) => item.t === t);
                                  if (!finite(point?.value)) {
                                      return null;
                                  }
                                  const x = padL + (index.get(t) ?? i) * gap + gap / 2;
                                  const y = padT + innerH - (point.value / max) * innerH;
                                  return `${x},${y}`;
                              })
                              .filter((item): item is string => item !== null);
                          if (d.length === 0) {
                              return null;
                          }
                          return (
                              <polyline
                                  key={line.key}
                                  fill="none"
                                  stroke={line.color ?? "#18181b"}
                                  strokeWidth="1.75"
                                  points={d.join(" ")}
                              />
                          );
                      })}
            </svg>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                {series.map((line) => (
                    <li key={line.key} className="inline-flex items-center gap-1.5">
                        <span
                            className="inline-block h-2 w-2"
                            style={{background: line.color ?? "#18181b"}}
                        />
                        {line.label}
                        {line.unit || unit ? ` (${line.unit ?? unit})` : ""}
                    </li>
                ))}
            </ul>
        </div>
    );
}

function ScoreCell({score}: {score: number}) {
    const fill = score >= 80
        ? "bg-emerald-500"
        : score >= 60
          ? "bg-lime-500"
          : score >= 40
            ? "bg-amber-500"
            : "bg-red-500";
    return <span className={`inline-block h-3 w-1.5 ${fill}`} title={`${score}`} />;
}

function ArchiveWidgetBody({
    archiveId,
    pluginId,
    widget,
}: {
    archiveId: string;
    pluginId?: string;
    widget: ArchiveWidget;
}) {
    switch (widget.kind) {
        case "stats":
            return (
                <dl className="space-y-3 text-sm">
                    {widget.stats.map((stat) => (
                        <ArchiveInfoRow
                            key={stat.label}
                            label={stat.label}
                            value={stat.hint ? `${stat.value} (${stat.hint})` : stat.value}
                        />
                    ))}
                </dl>
            );
        case "note":
            return (
                <p className="whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">
                    {widget.text}
                </p>
            );
        case "markdown":
            return (
                <div className="whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">
                    <ReactMarkdown urlTransform={markdownUrlTransform}>{widget.markdown}</ReactMarkdown>
                </div>
            );
        case "series":
            return <SeriesChart series={widget.series} stacked={widget.stacked} unit={widget.unit} />;
        case "gallery": {
            const items = widget.items
                .map((item) => {
                    const url = archiveRelativePublicUrl(archiveId, item.src);
                    return url ? {...item, url} : null;
                })
                .filter((item): item is {src: string; alt?: string; url: string} => item !== null);
            if (items.length === 0) {
                return null;
            }
            return (
                <div className={`-mx-4 -mb-4 grid grid-cols-2 sm:-mx-[18px] sm:-mb-[18px] md:grid-cols-4`}>
                    {items.map((item, index) => (
                        <a
                            key={item.src}
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className={`overflow-hidden ${
                                index < items.length - 1 ? `border-r ${WORKSPACE_HAIRLINE}` : ""
                            } max-md:nth-[2n]:border-r-0 md:nth-[4n]:border-r-0`}
                        >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                                src={item.url}
                                alt={item.alt ?? ""}
                                className="aspect-video w-full object-cover"
                                loading="lazy"
                            />
                        </a>
                    ))}
                </div>
            );
        }
        case "video": {
            const url = archiveRelativePublicUrl(archiveId, widget.src);
            if (!url) {
                return null;
            }
            return (
                <video src={url} controls playsInline className="w-full bg-black" />
            );
        }
        case "table":
            return (
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                        <thead>
                            <tr className={`border-b ${WORKSPACE_HAIRLINE}`}>
                                {widget.columns.map((column) => (
                                    <th
                                        key={column.key}
                                        className="py-2 pr-3 font-medium text-zinc-500 dark:text-zinc-400"
                                    >
                                        {column.label}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {widget.rows.map((row, index) => (
                                <tr key={index} className={`border-b ${WORKSPACE_HAIRLINE} last:border-b-0`}>
                                    {widget.columns.map((column) => (
                                        <td key={column.key} className="py-2 pr-3 tabular-nums text-zinc-900 dark:text-zinc-100">
                                            {row.cells[column.key] ?? "—"}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            );
        case "history":
            if (!pluginId) {
                return null;
            }
            return (
                <ArchiveHistoryWidget
                    archiveId={archiveId}
                    pluginId={pluginId}
                    widget={widget}
                />
            );
        case "ai-days":
            return (
                <div className="space-y-4">
                    <div className="flex flex-wrap items-end gap-[2px]">
                        {widget.days.map((day) => (
                            <ScoreCell key={day.date} score={day.score} />
                        ))}
                    </div>
                    <ol className="space-y-4">
                        {widget.days.slice().reverse().map((day) => (
                            <li key={day.date} className="text-sm">
                                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                                    {day.date} · {day.score} · {day.rating || day.headline}
                                </p>
                                {day.headline ? (
                                    <p className="mt-1 text-zinc-700 dark:text-zinc-300">{day.headline}</p>
                                ) : null}
                                {day.summary ? (
                                    <p className="mt-1 whitespace-pre-wrap text-zinc-600 dark:text-zinc-400">
                                        {day.summary}
                                    </p>
                                ) : null}
                                {day.recommendations.length > 0 ? (
                                    <ul className="mt-2 list-disc space-y-1 pl-4 text-zinc-600 dark:text-zinc-400">
                                        {day.recommendations.map((item) => (
                                            <li key={item}>{item}</li>
                                        ))}
                                    </ul>
                                ) : null}
                            </li>
                        ))}
                    </ol>
                </div>
            );
        default:
            return null;
    }
}

export function ArchiveWidgetList({
    archiveId,
    pluginId,
    widgets,
}: {
    archiveId: string;
    pluginId?: string;
    widgets: ArchiveWidget[];
}) {
    if (widgets.length === 0) {
        return null;
    }
    return (
        <>
            {widgets.map((widget, index) => (
                <div
                    key={widget.id}
                    className={index < widgets.length - 1 ? WORKSPACE_SPLIT_B : undefined}
                >
                    <ArchivePanel title={widget.title}>
                        <ArchiveWidgetBody archiveId={archiveId} pluginId={pluginId} widget={widget} />
                    </ArchivePanel>
                </div>
            ))}
        </>
    );
}

export function ArchivePluginSection({
    archiveId,
    pluginId,
    title,
    pluginName,
    widgets,
}: {
    archiveId: string;
    pluginId: string;
    title: string;
    pluginName: string;
    widgets: ArchiveWidget[];
}) {
    if (widgets.length === 0) {
        return null;
    }
    return (
        <section className="flex flex-col">
            <header className={`${WORKSPACE_PAD} ${WORKSPACE_SPLIT_B}`}>
                <h2 className={`${WORKSPACE_TITLE} mb-0`}>{title}</h2>
                {pluginName && pluginName !== title ? (
                    <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{pluginName}</p>
                ) : null}
            </header>
            <ArchiveWidgetList archiveId={archiveId} pluginId={pluginId} widgets={widgets} />
        </section>
    );
}
