import {formatKwh, formatShare, formatWatts} from "./format";
import type {SolarViewDto} from "./view-types";

export function TentSplitCard({view}: {view: SolarViewDto}) {
    const live = view.live;
    const tent = live.tentW;
    const fromPv = live.tentFromPvW;
    const fromBatt = live.tentFromBatteryW;
    const fromGrid = live.tentFromGridW;
    const solarW = fromPv !== null && fromBatt !== null ? fromPv + fromBatt : null;
    const share = tent && tent > 0 && solarW !== null ? solarW / tent : null;
    const r = 52;
    const c = 2 * Math.PI * r;
    const solarDash = share === null ? 0 : share * c;
    return (
        <section className="gc-solar-card">
            <h2>Tent split</h2>
            <div className="gc-ring-wrap">
                <svg width="128" height="128" viewBox="0 0 128 128" aria-hidden="true">
                    <circle cx="64" cy="64" r={r} fill="none" stroke="#e4e4e7" strokeWidth="12" />
                    {share !== null ? (
                        <circle
                            cx="64"
                            cy="64"
                            r={r}
                            fill="none"
                            stroke="var(--gc-solar)"
                            strokeWidth="12"
                            strokeDasharray={`${solarDash} ${c}`}
                            transform="rotate(-90 64 64)"
                        />
                    ) : null}
                    {share !== null && share < 1 ? (
                        <circle
                            cx="64"
                            cy="64"
                            r={r}
                            fill="none"
                            stroke="var(--gc-grid)"
                            strokeWidth="12"
                            strokeDasharray={`${c - solarDash} ${c}`}
                            strokeDashoffset={-solarDash}
                            transform="rotate(-90 64 64)"
                        />
                    ) : null}
                    <text x="64" y="62" textAnchor="middle" fontSize="22" fontWeight="600" fill="#18181b">{formatShare(share)}</text>
                    <text x="64" y="80" textAnchor="middle" fontSize="11" fill="#71717a">solar</text>
                </svg>
                <div>
                    <p className="gc-solar-label">Solar share of tent</p>
                    <p className="gc-solar-value" style={{fontSize: "1.75rem"}}>
                        {formatWatts(tent)}
                    </p>
                    <p className="gc-solar-hint">
                        Direct PV {formatWatts(fromPv)} · battery {formatWatts(fromBatt)} · grid {formatWatts(fromGrid)}.
                        {view.range === "live"
                            ? ` Today ${formatKwh(view.today.tentKwh)} tent.`
                            : ` Range ${formatKwh(view.totals.tentKwh)} tent.`}
                    </p>
                </div>
            </div>
        </section>
    );
}
