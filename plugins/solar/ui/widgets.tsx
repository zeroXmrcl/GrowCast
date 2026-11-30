import {useState, type ReactNode} from "react";
import {usePluginLive, useTheme} from "@growcast/plugin-sdk/ui";
import {formatShare, formatWatts} from "./format";
import {useSolarView} from "./use-solar-view";
import type {BatteryCharge} from "./view-types";

function useOverlay(): boolean {
    const [overlay] = useState(() => (
        typeof document !== "undefined" && Boolean(document.querySelector("[data-overlay-root]"))
    ));
    return overlay;
}

function Shell({children}: {children: ReactNode}) {
    const overlay = useOverlay();
    useTheme();
    return (
        <div className="gc-solar" data-overlay={overlay ? "1" : "0"}>
            {children}
        </div>
    );
}

function chargeLabel(charge: BatteryCharge | null | undefined): string {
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

function useWidgetLive() {
    const live = usePluginLive();
    const view = useSolarView("live");
    if (view) {
        return {
            pv: view.live.pvW,
            tent: view.live.tentW,
            soc: view.live.batterySoc,
            charge: view.live.batteryCharge,
            fromPv: view.live.tentFromPvW,
            fromBatt: view.live.tentFromBatteryW,
        };
    }
    const charge = live.state && typeof live.state.batteryCharge === "string"
        ? live.state.batteryCharge as BatteryCharge
        : null;
    return {
        pv: live.v("pv.power"),
        tent: live.v("tent.power"),
        soc: live.v("battery.soc"),
        charge,
        fromPv: live.v("tent.from_pv"),
        fromBatt: live.v("tent.from_battery"),
    };
}

export function EnergyFlowWidget() {
    const now = useWidgetLive();
    return (
        <Shell>
            <div className="gc-widget">
                <p className="gc-solar-label">Solar</p>
                <p className="big">{formatWatts(now.pv)} <span className="gc-solar-unit">PV</span></p>
                <div className="gc-house-split" style={{marginTop: 8}}>
                    <div>
                        <p className="gc-solar-label">Battery</p>
                        <p className="gc-solar-value">{now.soc === null ? "—" : `${Math.round(now.soc)}%`}</p>
                        <p className="gc-solar-hint">{chargeLabel(now.charge)}</p>
                    </div>
                </div>
            </div>
        </Shell>
    );
}

export function BatteryWidget() {
    const now = useWidgetLive();
    return (
        <Shell>
            <div className="gc-widget">
                <p className="gc-solar-label">Battery</p>
                <p className="big">{now.soc === null ? "—" : `${Math.round(now.soc)}%`}</p>
                <p className="gc-solar-hint">{chargeLabel(now.charge)}</p>
                <div className="gc-bar">
                    <span style={{width: `${Math.max(0, Math.min(100, now.soc ?? 0))}%`}} />
                </div>
            </div>
        </Shell>
    );
}

export function TentSolarShareWidget() {
    const now = useWidgetLive();
    const solar = now.fromPv !== null && now.fromBatt !== null ? now.fromPv + now.fromBatt : null;
    const share = now.tent && now.tent > 0 && solar !== null ? solar / now.tent : null;
    const r = 28;
    const c = 2 * Math.PI * r;
    const dash = share === null ? 0 : share * c;
    return (
        <Shell>
            <div className="gc-widget">
                <p className="gc-solar-label">Solar share of tent</p>
                <div className="gc-ring-wrap">
                    <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true">
                        <circle cx="36" cy="36" r={r} fill="none" stroke="#e4e4e7" strokeWidth="8" />
                        {share !== null ? (
                            <circle
                                cx="36"
                                cy="36"
                                r={r}
                                fill="none"
                                stroke="var(--gc-solar)"
                                strokeWidth="8"
                                strokeDasharray={`${dash} ${c}`}
                                transform="rotate(-90 36 36)"
                            />
                        ) : null}
                    </svg>
                    <div>
                        <p className="big">{formatShare(share)}</p>
                        <p className="gc-solar-hint">{formatWatts(now.tent)}{share === 1 ? " · all solar" : ""}</p>
                    </div>
                </div>
            </div>
        </Shell>
    );
}
