import type {SolarPublicBucket, SolarViewDto} from "./view-types";

const H = 260;
const LEFT = 36;
const RIGHT = 36;
const TOP = 12;
const BOTTOM = 28;

function finite(value: number | null | undefined): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function kwhOf(bucket: SolarPublicBucket): number {
    return (bucket.pvKwh ?? 0) + (bucket.tentKwh ?? 0);
}

export function StackedHistory({view}: {view: SolarViewDto}) {
    const buckets = view.buckets;
    const max = Math.max(1, ...buckets.map((bucket) => Math.max(bucket.pvKwh ?? 0, bucket.tentKwh ?? 0, kwhOf(bucket))));
    const width = 1080;
    const inner = width - LEFT - RIGHT;
    const gap = buckets.length > 0 ? inner / buckets.length : inner;
    const barW = Math.max(4, gap * 0.72);

    return (
        <section className="gc-solar-board" style={{padding: "1.125rem"}}>
            <div style={{display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-end", marginBottom: 12}}>
                <div>
                    <h2>{rangeTitle(view.range)}</h2>
                    <p className="gc-solar-hint">Daily kWh of public series only: PV production and tent use.</p>
                </div>
            </div>
            {buckets.length === 0 ? (
                <p className="gc-solar-hint">No samples in this range yet. Gaps stay empty — never filled with 0.</p>
            ) : (
                <svg className="gc-chart" viewBox={`0 0 ${width} ${H + TOP + BOTTOM}`} role="img" aria-label="PV and tent energy">
                    {[0, 0.5, 1].map((frac) => {
                        const y = TOP + H - frac * H;
                        return (
                            <g key={frac}>
                                <line x1={LEFT} x2={width - RIGHT} y1={y} y2={y} stroke="#e4e4e7" />
                                <text x={8} y={y + 4} fontSize="10" fill="#a1a1aa">{(max * frac).toFixed(1)} kWh</text>
                            </g>
                        );
                    })}
                    {buckets.map((bucket, index) => {
                        const x = LEFT + index * gap + (gap - barW) / 2;
                        const pvH = finite(bucket.pvKwh) ? (bucket.pvKwh / max) * H : 0;
                        const tentH = finite(bucket.tentKwh) ? (bucket.tentKwh / max) * H : 0;
                        if (!finite(bucket.pvKwh) && !finite(bucket.tentKwh)) {
                            return null;
                        }
                        return (
                            <g key={bucket.t}>
                                {finite(bucket.pvKwh) ? (
                                    <rect x={x} y={TOP + H - pvH} width={barW / 2} height={Math.max(0, pvH)} fill="var(--gc-solar)" rx="1" />
                                ) : null}
                                {finite(bucket.tentKwh) ? (
                                    <rect x={x + barW / 2} y={TOP + H - tentH} width={barW / 2} height={Math.max(0, tentH)} fill="var(--gc-grid)" rx="1" />
                                ) : null}
                            </g>
                        );
                    })}
                </svg>
            )}
            <div className="gc-legend" style={{padding: "0.75rem 0 0"}}>
                <span><i className="gc-swatch" style={{background: "var(--gc-solar)"}} />PV</span>
                <span><i className="gc-swatch" style={{background: "var(--gc-grid)"}} />Tent</span>
            </div>
        </section>
    );
}

function rangeTitle(range: SolarViewDto["range"]): string {
    switch (range) {
        case "24h":
            return "24 hours";
        case "7d":
            return "7 days";
        case "30d":
            return "30 days";
        case "grow":
            return "This grow";
        default:
            return "Live";
    }
}
