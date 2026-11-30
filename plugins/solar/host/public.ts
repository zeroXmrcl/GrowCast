import type {PluginLiveState} from "@/lib/plugins/types";
import type {SolarInstantSplit} from "./allocation";

export type BatteryCharge = "charging" | "discharging" | "idle";
export type SolarStatus = "ok" | "warning";

export function batteryChargeFromW(batteryW: number | null | undefined): BatteryCharge | null {
    if (typeof batteryW !== "number" || !Number.isFinite(batteryW)) {
        return null;
    }
    if (batteryW < 0) {
        return "charging";
    }
    if (batteryW > 0) {
        return "discharging";
    }
    return "idle";
}

export function houseSelfSufficiencyPct(share: number | null | undefined): number | null {
    if (typeof share !== "number" || !Number.isFinite(share)) {
        return null;
    }
    return Math.round(Math.min(1, Math.max(0, share)) * 100);
}

export function solarPublicStatus(stale: boolean): SolarStatus {
    return stale ? "warning" : "ok";
}

export function solarPublicStateFromLive(live: PluginLiveState): {
    batteryCharge: BatteryCharge | null;
    houseSelfSufficiencyPct: number | null;
    status: SolarStatus;
} {
    const batteryW = live.metrics["battery.power"]?.value ?? null;
    const allocation = live.state && typeof live.state.allocation === "object" && live.state.allocation
        ? live.state.allocation as SolarInstantSplit
        : null;
    return {
        batteryCharge: batteryChargeFromW(typeof batteryW === "number" ? batteryW : null),
        houseSelfSufficiencyPct: houseSelfSufficiencyPct(allocation?.solarShareOfHouse),
        status: solarPublicStatus(live.stale),
    };
}

export function toPublicLive(live: PluginLiveState): PluginLiveState {
    const derived = solarPublicStateFromLive(live);
    return {
        pluginId: live.pluginId,
        observedAt: live.observedAt,
        stale: live.stale,
        metrics: live.metrics,
        state: {
            ...(live.state && typeof live.state === "object" ? live.state : {}),
            ...derived,
        },
    };
}
