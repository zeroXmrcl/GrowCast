export type SolarRangeId = "live" | "24h" | "7d" | "30d" | "grow";

export type BatteryCharge = "charging" | "discharging" | "idle";
export type SolarStatus = "ok" | "warning";

export type SolarPublicLive = {
    pvW: number | null;
    batterySoc: number | null;
    batteryCharge: BatteryCharge | null;
    tentW: number | null;
    tentFromPvW: number | null;
    tentFromBatteryW: number | null;
    tentFromGridW: number | null;
    houseSelfSufficiencyPct: number | null;
};

export type SolarPublicTotals = {
    pvKwh: number | null;
    tentKwh: number | null;
};

export type SolarPublicBucket = {
    t: string;
    pvKwh: number | null;
    tentKwh: number | null;
};

export type SolarViewDto = {
    range: SolarRangeId;
    sample: boolean;
    timezone: string;
    updatedAt: string | null;
    stale: boolean;
    status: SolarStatus;
    growRangeAvailable: boolean;
    live: SolarPublicLive;
    today: SolarPublicTotals;
    totals: SolarPublicTotals;
    buckets: SolarPublicBucket[];
    growDisabledHint: string | null;
};
