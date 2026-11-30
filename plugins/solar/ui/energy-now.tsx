import {formatKwh, formatShare, formatWatts} from "./format";
import type {SolarViewDto} from "./view-types";

function chargeLabel(charge: SolarViewDto["live"]["batteryCharge"]): string {
    if (charge === "charging") {
        return "Charging";
    }
    if (charge === "discharging") {
        return "Discharging";
    }
    if (charge === "idle") {
        return "Idle";
    }
    return "—";
}

export function EnergyNow({view}: {view: SolarViewDto}) {
    const live = view.live;
    const tent = live.tentW;
    const fromPv = live.tentFromPvW;
    const fromBatt = live.tentFromBatteryW;
    const fromGrid = live.tentFromGridW;
    const tentSolar = fromPv !== null && fromBatt !== null ? fromPv + fromBatt : null;
    const tentShare = tent && tent > 0 && tentSolar !== null ? tentSolar / tent : null;

    return (
        <section className="gc-solar-board">
            <div style={{padding: "1.125rem 1.125rem 0.5rem", display: "flex", justifyContent: "space-between", gap: 12}}>
                <div>
                    <h2>Energy now</h2>
                    <p className="gc-solar-hint">Live PV, battery, and tent.</p>
                </div>
                <div className="gc-chips">
                    <span className="gc-chip">{view.status === "warning" ? "Warning" : "OK"}</span>
                </div>
            </div>
            <div className="gc-flow">
                <div className="gc-flow-pv">
                    <div className="gc-node gc-node-pv">
                        <p className="gc-solar-label"><i className="gc-pip gc-pip-solar" />PV array</p>
                        <p className="gc-solar-value" style={{fontSize: "1.35rem", margin: "0.35rem 0 0"}}>{formatWatts(live.pvW)}</p>
                        <p className="gc-solar-hint">Producing now</p>
                    </div>
                </div>
                <div className="gc-flow-row">
                    <div className="gc-node">
                        <p className="gc-solar-label"><i className="gc-pip gc-pip-battery" />Battery</p>
                        <p className="gc-solar-value" style={{fontSize: "1.5rem", margin: "0.35rem 0 0"}}>
                            {live.batterySoc !== null ? formatShare(live.batterySoc / 100) : "—"}
                        </p>
                        <p className="gc-solar-hint">{chargeLabel(live.batteryCharge)}</p>
                    </div>
                    <div className="gc-node">
                        <p className="gc-solar-label"><i className="gc-pip gc-pip-house" />Tent</p>
                        <p className="gc-solar-value" style={{fontSize: "1.25rem", margin: "0.35rem 0 0"}}>
                            {formatWatts(tent)}
                            <span className="gc-solar-unit"> · {formatShare(tentShare)} solar</span>
                        </p>
                        <div className="gc-house-split">
                            <div>
                                <p className="gc-solar-label">Direct PV</p>
                                <p className="gc-solar-value">{formatWatts(fromPv)}</p>
                            </div>
                            <div>
                                <p className="gc-solar-label">Battery</p>
                                <p className="gc-solar-value">{formatWatts(fromBatt)}</p>
                            </div>
                            <div>
                                <p className="gc-solar-label">Grid</p>
                                <p className="gc-solar-value">{formatWatts(fromGrid)}</p>
                            </div>
                        </div>
                    </div>
                    <div className="gc-node">
                        <p className="gc-solar-label">House self-sufficiency</p>
                        <p className="gc-solar-value" style={{fontSize: "1.25rem", margin: "0.35rem 0 0"}}>
                            {live.houseSelfSufficiencyPct === null ? "—" : `${live.houseSelfSufficiencyPct}%`}
                        </p>
                        <p className="gc-solar-hint">Share of house load covered by solar.</p>
                    </div>
                </div>
            </div>
            <div className="gc-legend">
                <span><i className="gc-swatch" style={{background: "var(--gc-solar)"}} />Solar (PV + battery discharge)</span>
                <span><i className="gc-swatch" style={{background: "var(--gc-battery)"}} />Battery</span>
                <span><i className="gc-swatch" style={{background: "var(--gc-grid)"}} />Tent from grid</span>
            </div>
            <div className="gc-totals">
                <div>
                    <p className="gc-solar-label">Today · PV</p>
                    <span className="gc-solar-value">{formatKwh(view.today.pvKwh).replace(" kWh", "")}<span className="gc-solar-unit">kWh</span></span>
                    <p className="gc-solar-hint">Produced</p>
                </div>
                <div>
                    <p className="gc-solar-label">Today · tent</p>
                    <span className="gc-solar-value">{formatKwh(view.today.tentKwh).replace(" kWh", "")}<span className="gc-solar-unit">kWh</span></span>
                    <p className="gc-solar-hint">Aggregate tent use</p>
                </div>
                <div>
                    <p className="gc-solar-label">Battery</p>
                    <span className="gc-solar-value">{live.batterySoc !== null ? formatShare(live.batterySoc / 100) : "—"}</span>
                    <p className="gc-solar-hint">{chargeLabel(live.batteryCharge)}</p>
                </div>
            </div>
        </section>
    );
}
