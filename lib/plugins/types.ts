export const PLUGIN_API_VERSION = 1;
export const PLUGIN_STALE_AFTER_MS = 120_000;
export const PLUGIN_HEARTBEAT_MS = 15_000;
export const PLUGIN_FUTURE_SKEW_MS = 5 * 60_000;
export const PLUGIN_SDK_MAJOR = 1;

export const PLUGIN_UNITS = [
    "W",
    "Wh",
    "kWh",
    "%",
    "C",
    "ppm",
    "umol",
    "s",
    "enum",
    "1",
] as const;

export type PluginUnit = (typeof PLUGIN_UNITS)[number];

export type PluginRuntimeType = "python" | "node" | "docker" | "none";

export type PluginNavPlacement = "site" | "admin" | "none";

export type PluginWidgetSlot =
    | "dashboard"
    | "overlay"
    | "plugin-page"
    | "energy-page"
    | "gallery-page"
    | "archive"
    | "site-chrome"
    | "banner";

export type PluginNetworkPermission = "none" | "lan" | "internet";

export type PluginMetricKind = "gauge" | "counter" | "enum";

export type PluginConfigFieldType = "string" | "integer" | "number" | "boolean" | "enum" | "secret";

export type PluginStatus =
    | "discovered"
    | "invalid"
    | "installed"
    | "enabled"
    | "healthy"
    | "stale"
    | "paused"
    | "disabled";

export type PluginPauseReason = "hash-mismatch" | "admin" | "invalid-manifest" | "runtime";

export type PluginConfigField = {
    type: PluginConfigFieldType;
    label?: string;
    required?: boolean;
    default?: string | number | boolean;
    min?: number;
    max?: number;
    values?: string[];
};

export type PluginMetricSpec = {
    unit: PluginUnit;
    kind: PluginMetricKind;
    min?: number | string;
    max?: number | string;
    sign?: string;
    values?: Record<string, string>;
};

export type PluginPageShell = "site" | "none";
/**
 * How a site page is framed.
 * - "site": the page fills the content column under the site header (default).
 * - "workspace": the core renders the page inside the workspace board next to
 *   the live camera (same frame as Dashboard and Energy). The page supplies only
 *   its panels, placed with the `growcast-area-*` classes.
 */
export type PluginPageLayout = "site" | "workspace";
export type PluginPageViewport = "site" | "broadcast";

export type PluginPageBand = {
    id: string;
    label: string;
};

export type PluginPageSpec = {
    id: string;
    path: string;
    title: string;
    nav: PluginNavPlacement;
    /** Site header order. Lower comes first. Energy 10, Solar 20, Gallery 30. */
    navOrder?: number;
    public?: boolean;
    shell?: PluginPageShell;
    /** Declared layout. Absent means "site" unless a legacy fallback applies (lib/plugins/legacy-workspace.ts). */
    layout?: PluginPageLayout;
    viewport?: PluginPageViewport;
    bands?: PluginPageBand[];
};

export type PluginWidgetSpec = {
    id: string;
    title: string;
    slots: PluginWidgetSlot[];
    size?: string;
};

export type PluginPermissions = {
    network: PluginNetworkPermission;
    publicPages?: boolean;
    media?: boolean;
};

export type PluginRuntimeSpec = {
    type: PluginRuntimeType;
    entry?: string;
    dockerfile?: string;
    image?: string;
    httpPort?: number;
    shmSize?: string;
    extraVolumes?: string[];
    extraEnv?: Record<string, string>;
    command?: string[];
};

export type PluginUiSpec = {
    entry: string;
    styles?: string[];
    sdk: string;
    webComponent?: string;
};

export type PluginExports = {
    liveClimate?: boolean;
    energy?: boolean;
    gallery?: boolean;
    broadcast?: boolean;
    overlayCapture?: boolean;
    tentEnergy?: boolean;
};

export type PluginCompat = {
    meshSettings?: boolean;
    meshState?: boolean;
};

export type PluginManifest = {
    id: string;
    name: string;
    author: string;
    version: string;
    apiVersion: number;
    description?: string;
    homepage?: string;
    repository?: string;
    license?: string;
    runtime?: PluginRuntimeSpec;
    ui?: PluginUiSpec;
    pages: PluginPageSpec[];
    widgets: PluginWidgetSpec[];
    permissions: PluginPermissions;
    config: Record<string, PluginConfigField>;
    metrics: Record<string, PluginMetricSpec>;
    exports?: PluginExports;
    compat?: PluginCompat;
    installer?: PluginInstallerSpec;
    hostModule?: string;
    notices?: Record<string, PluginNotice>;
};

export type DiscoveredPlugin = {
    folderName: string;
    folderPath: string;
    manifest: PluginManifest;
};

export type PluginRegistryRecord = {
    id: string;
    folderName: string;
    status: PluginStatus;
    pinnedHash: string | null;
    currentHash: string;
    hashMatches: boolean;
    enabledAt: string | null;
    installedAt: string | null;
    pausedReason: PluginPauseReason | null;
    pausedAt: string | null;
    versionAtInstall: string | null;
    permissionsAtInstall: PluginPermissions | null;
    tokenPresent: boolean;
};

export type PluginRegistryFile = {
    version: 1;
    plugins: Record<string, Omit<PluginRegistryRecord, "currentHash" | "hashMatches" | "tokenPresent">>;
};

export type PluginMetricSample = {
    value: number;
};

export type PluginIngestBody = {
    apiVersion: number;
    observedAt: string;
    metrics?: Record<string, PluginMetricSample>;
    state?: Record<string, unknown>;
};

export type PluginLiveMetric = {
    value: number | null;
    unit: PluginUnit;
    kind: PluginMetricKind;
    stale: boolean;
};

export type PluginLiveState = {
    pluginId: string;
    observedAt: string | null;
    stale: boolean;
    metrics: Record<string, PluginLiveMetric>;
    state: Record<string, unknown> | null;
};

export type PluginHeartbeat = {
    ok: boolean;
    status?: string;
    at: string;
};

export type PluginSeriesPoint = {
    t: string;
    value: number | null;
};

export type PluginArchiveDataset = {
    id: string;
    label: string;
    description: string;
    /** When omitted, the dataset is selected by default in the archive dialog. */
    defaultOn?: boolean;
};

export type PluginArchiveContext = {
    archiveId: string;
    destDir: string;
    growId: string;
    seededAt: string;
    harvestedAt: string;
    archivedAt: string;
    /** Dataset ids the operator selected for this plugin. Empty means skip. */
    datasets: string[];
};

export const PLUGIN_GROW_ARCHIVE_VERSION = 1;

export type ArchiveStat = {
    label: string;
    value: string;
    hint?: string;
};

export type ArchiveSeriesPoint = {
    t: string;
    value: number | null;
};

export type ArchiveSeriesLine = {
    key: string;
    label: string;
    color?: string;
    unit?: string;
    points: ArchiveSeriesPoint[];
};

export type ArchiveGalleryItem = {
    src: string;
    alt?: string;
};

export type ArchiveAiDay = {
    date: string;
    score: number;
    rating: string;
    headline: string;
    summary: string;
    recommendations: string[];
};

export type ArchiveHistoryFormat =
    | "climate-days"
    | "energy-series"
    | "solar-split"
    | "duty-grid"
    | "water-bars";

export type ArchiveHistoryRange = "day" | "week" | "grow";

export type ArchiveHistorySeries = {
    key: string;
    label: string;
    color?: string;
    unit?: string;
};

export type ArchiveTableColumn = {
    key: string;
    label: string;
};

export type ArchiveTableRow = {
    cells: Record<string, string>;
};

export type ArchiveWidget =
    | {id: string; kind: "stats"; title: string; order?: number; stats: ArchiveStat[]}
    | {id: string; kind: "note"; title: string; order?: number; text: string}
    | {id: string; kind: "markdown"; title: string; order?: number; markdown: string}
    | {
          id: string;
          kind: "series";
          title: string;
          order?: number;
          stacked?: boolean;
          unit?: string;
          series: ArchiveSeriesLine[];
      }
    | {id: string; kind: "gallery"; title: string; order?: number; items: ArchiveGalleryItem[]}
    | {id: string; kind: "video"; title: string; order?: number; src: string}
    | {id: string; kind: "ai-days"; title: string; order?: number; days: ArchiveAiDay[]}
    | {
          id: string;
          kind: "history";
          title: string;
          order?: number;
          file: string;
          format: ArchiveHistoryFormat;
          ranges?: ArchiveHistoryRange[];
          series?: ArchiveHistorySeries[];
          stacked?: boolean;
          unit?: string;
          path?: string;
      }
    | {
          id: string;
          kind: "table";
          title: string;
          order?: number;
          columns: ArchiveTableColumn[];
          rows: ArchiveTableRow[];
      };

/**
 * Snapshot a plugin returns when a grow is archived. Core stores this with the
 * grow and renders `widgets` later without loading the plugin UI bundle.
 */
export type PluginGrowArchive = {
    version: typeof PLUGIN_GROW_ARCHIVE_VERSION;
    pluginId: string;
    pluginName: string;
    title: string;
    files: string[];
    widgets: ArchiveWidget[];
    datasets?: string[];
};

export type PluginClimatePoint = {
    t: string;
    tempC: number | null;
    humidityPct: number | null;
    vpd: number | null;
    co2: number | null;
    ppfd: number | null;
    isDay: boolean | null;
    alarm?: boolean;
};

export type PluginLiveReadings = {
    values: {
        tempC: number | null;
        humidityPct: number | null;
        vpd: number | null;
        co2: number | null;
        ppfd: number | null;
    };
    isDay: boolean | null;
    asOf: string | null;
};

export type PluginMediaSources = {
    snapshotsDir?: string;
    timelapseDir?: string;
};

export type PluginInstallerField = {
    name: string;
    label: string;
    type?: "text" | "password" | "number";
    required?: boolean;
    autoComplete?: string;
    defaultValue?: string;
};

export type PluginInstallerChoose = {
    valueName: string;
    keepNames: string[];
    title?: string;
    line?: string;
};

export type PluginNotice = {
    tone: "success" | "warning" | "danger" | "neutral";
    title: string;
    body: string;
};

export type PluginInstallerSpec = {
    stepId: string;
    sort: number;
    label: string;
    title: string;
    line: string;
    fields?: PluginInstallerField[];
    choose?: PluginInstallerChoose;
};

export type PluginSetupResult =
    | {ok: true; detail?: string}
    | {ok: false; message: string; choose?: Array<{serial: string; name: string; prefix: string}>};

export type PluginOverlayLook = {
    lookCss: string;
    temperatureStyle: Record<string, string | number>;
};

export type PluginHostModule = {
    onIngest?: (input: {
        pluginId: string;
        observedAt: string;
        metrics: Record<string, number | null>;
        state: Record<string, unknown> | null;
    }) => Promise<void> | void;
    fromMeshState?: (raw: unknown) => PluginIngestBody | {error: string};
    meshSettings?: () => Promise<Record<string, unknown>>;
    handleAction?: (request: Request, remainder: string) => Promise<Response>;
    handlePublic?: (request: Request, remainder: string) => Promise<Response>;
    onBoot?: () => Promise<void>;
    /**
     * Preferred grow-archive hook. Called when a grow is ended. Write raw files
     * under `ctx.destDir` (typically `plugins/<id>/…`) and return widgets plus
     * the relative file list. Return null when this plugin has nothing for the grow.
     */
    archiveDatasets?: () => PluginArchiveDataset[] | Promise<PluginArchiveDataset[]>;
    archiveGrow?: (
        ctx: PluginArchiveContext,
    ) => Promise<PluginGrowArchive | null | void>;
    /**
     * Legacy alias of `archiveGrow`. Still invoked when `archiveGrow` is absent.
     * May return a `PluginGrowArchive` or write files and return void.
     */
    onGrowArchived?: (
        ctx: PluginArchiveContext,
    ) => Promise<PluginGrowArchive | null | void>;
    onGrowReset?: (ctx?: Pick<PluginArchiveContext, "datasets">) => Promise<void>;
    archiveMediaSources?: (
        ctx?: Pick<PluginArchiveContext, "datasets">,
    ) => PluginMediaSources | Promise<PluginMediaSources>;
    climatePointsForWindow?: (startMs: number, endMs: number) => Promise<PluginClimatePoint[]>;
    liveReadings?: () => Promise<PluginLiveReadings | null>;
    newestSnapshotStill?: () => Promise<{mime: "image/jpeg"; dataUrl: string} | null>;
    overlayLook?: () => Promise<PluginOverlayLook | null>;
    setupStatus?: () => Promise<{complete: boolean; detail: string | null}>;
    handleSetup?: (formData: FormData) => Promise<PluginSetupResult>;
    authorizePage?: (input: {
        pageId: string;
        searchParams: Record<string, string | string[] | undefined>;
    }) => Promise<boolean>;
};

export const INSTALL_WARNING =
    "This plugin runs its own code on this server and in visitors' browsers. It can see what a logged-in admin sees. Install only plugins you trust.";
