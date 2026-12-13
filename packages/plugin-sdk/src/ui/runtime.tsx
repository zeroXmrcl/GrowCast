"use client";

import {
    createContext,
    createElement,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
    useSyncExternalStore,
    type ComponentType,
    type ReactNode,
} from "react";
import {
    emptyLive,
    liveStore,
    parseGrowCycle,
    type GrowCycle,
    type PluginLiveView,
} from "./live-store";

export type {GrowCycle, PluginLiveView};

export type PluginRole = "visitor" | "admin";

export type PluginDefinition = {
    pages: Record<string, ComponentType>;
    widgets: Record<string, ComponentType>;
};

export type PluginRuntimeValue = {
    pluginId: string;
    pageId?: string;
    widgetId?: string;
    role: PluginRole;
    publicPage: boolean;
    pageData?: Record<string, unknown>;
};

type RuntimeValue = PluginRuntimeValue;

const RuntimeContext = createContext<RuntimeValue | null>(null);
const LiveContext = createContext<PluginLiveView | null>(null);

export function definePlugin(definition: PluginDefinition): PluginDefinition {
    return definition;
}

export function PluginRuntimeProvider({
    pluginId,
    pageId,
    widgetId,
    role,
    publicPage,
    pageData,
    children,
}: RuntimeValue & {children: ReactNode}) {
    const subscribe = useCallback(
        (listener: () => void) => liveStore().subscribe(pluginId, listener),
        [pluginId],
    );
    const live = useSyncExternalStore(
        subscribe,
        () => liveStore().snapshot(pluginId),
        () => liveStore().snapshot(pluginId),
    );
    const runtime = useMemo(
        () => ({pluginId, pageId, widgetId, role, publicPage, pageData}),
        [pluginId, pageId, widgetId, role, publicPage, pageData],
    );
    return createElement(
        RuntimeContext.Provider,
        {value: runtime},
        createElement(LiveContext.Provider, {value: live}, children),
    );
}

export const ENERGY_TOKENS = {
    solar: "#16a34a",
    battery: "#0c7700",
    grid: "#0369a1",
} as const;

export function useTheme() {
    return {
        colors: {
            bg: "var(--background)",
            fg: "var(--foreground)",
            solar: "var(--gc-solar, #16a34a)",
            battery: "var(--gc-battery, #0c7700)",
            grid: "var(--gc-grid, #0369a1)",
        },
        fonts: {
            sans: "var(--font-geist-sans)",
            mono: "var(--font-geist-mono)",
        },
        links: {
            pluginAdmin: typeof window === "undefined" ? "/admin/plugins" : window.location.pathname,
        },
        dark: false,
    };
}

export function useGrowCycle(): GrowCycle {
    const live = usePluginLive();
    const fromState = live.state && typeof live.state === "object"
        ? (live.state as {growCycle?: unknown}).growCycle
        : null;
    const fromLive = parseGrowCycle(fromState);
    const [fetched, setFetched] = useState<GrowCycle | null>(null);
    useEffect(() => {
        let cancelled = false;
        void liveStore().fetchGrowCycle().then((cycle) => {
            if (!cancelled && cycle) {
                setFetched(cycle);
            }
        });
        return () => {
            cancelled = true;
        };
    }, []);
    return fetched ?? fromLive;
}

export function usePluginRuntime(): PluginRuntimeValue {
    return useContext(RuntimeContext) ?? {
        pluginId: "",
        role: "visitor",
        publicPage: true,
    };
}

export function usePluginLive(): PluginLiveView {
    const live = useContext(LiveContext);
    const runtime = useContext(RuntimeContext);
    return live ?? emptyLive(runtime?.pluginId || "unknown");
}

export function usePluginSeries(keys?: string[], opts?: {window?: string}) {
    void keys;
    void opts;
    return [] as Array<{t: string; value: number | null}>;
}

export function usePluginCounters(keys?: string[], opts?: {windows?: string[]}) {
    void keys;
    void opts;
    return {today: {}, "7d": {}, "30d": {}} as Record<string, Record<string, number | null>>;
}

export function usePluginApi() {
    const runtime = useContext(RuntimeContext);
    const pluginId = runtime?.pluginId ?? "";
    return {
        async get(path: string) {
            const res = await fetch(`/api/plugins/v1/${encodeURIComponent(pluginId)}/x/${path.replace(/^\//, "")}`, {
                credentials: "include",
                cache: "no-store",
            });
            return res.json();
        },
        async post(path: string, body: unknown) {
            const res = await fetch(`/api/plugins/v1/${encodeURIComponent(pluginId)}/x/${path.replace(/^\//, "")}`, {
                method: "POST",
                credentials: "include",
                headers: {"content-type": "application/json"},
                body: JSON.stringify(body),
            });
            return res.json();
        },
    };
}

export function useCoreData(name: string) {
    const live = usePluginLive();
    if (name === "energy") {
        const energy = live.state && typeof live.state === "object"
            ? (live.state as {tentEnergy?: unknown}).tentEnergy
            : null;
        return energy;
    }
    if (name === "grow") {
        const grow = live.state && typeof live.state === "object"
            ? (live.state as {growCycle?: unknown}).growCycle
            : null;
        return grow ?? null;
    }
    return null;
}

export function useAuth(): {role: PluginRole; publicPage: boolean} {
    const runtime = useContext(RuntimeContext);
    return {role: runtime?.role ?? "visitor", publicPage: runtime?.publicPage ?? true};
}
