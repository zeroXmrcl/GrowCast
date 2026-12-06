# Plugin Host API v1

Base: `/api/plugins/v1/:id/`

Auth: `Authorization: Bearer <per-plugin token>` (minted on enable). Fail-closed.

First-party plugins (GGS, Timelapse, Restream, Solar) also accept the shared mesh token (`GROWCAST_MESH_TOKEN` or `data/mesh.token`) as a temporary fallback. New plugins must use the per-plugin token.

| Method | Path | Result |
|--------|------|--------|
| GET | `config` | Plugin config including secrets (backend only) |
| POST | `ingest` | Metrics + optional state. **204** / **422** / **429** |
| POST | `heartbeat` | `{ ok, status? }` → **204** |
| GET/POST | `x/*` | Admin proxy to the plugin host module |
| GET | `/api/data/plugins/:id` | Public live model |
| GET | `/api/data/plugins/:id/stream` | SSE |

Ingest body:

```json
{
  "apiVersion": 1,
  "observedAt": "2026-11-17T10:00:00Z",
  "metrics": { "pv.power": { "value": 6240 } },
  "state": {}
}
```

Validator: declared keys only, finite numbers, gauge bounds (including `config.field` expressions), secret-key denylist, `observedAt` not more than 5 minutes in the future. Missing metrics are omitted, never coerced to 0. Counter drops are treated as a reset (204), not negative energy. Faster than `config.intervalS` → 429.

## Page layout (manifest)

Plugin pages are declared in `plugin.json` `pages`. `layout: "workspace"` asks the host to frame a public site page in the workspace board with the live camera (the frame Dashboard and Energy use). See [README.md](./README.md#page-fields-in-pluginjson) for the field list, the panel grid areas and compatibility rules.

## Live data in the page SDK

`usePluginLive()` is backed by one shared feed per plugin id for the whole page: the first mounted widget or page opens `GET /api/data/plugins/:id` and the SSE stream, later ones reuse it, and it closes shortly after the last one unmounts. Plugin code does not need to (and should not) open its own `EventSource` on the public stream.

## Grow archive contract

Plugin data is archived **only when a grow is ended** (Admin → Archives → Archive grow). Core does not copy plugin series continuously. The operator can uncheck individual installed plugins in the archive dialog; unchecked plugins are left out of that grow.

### Host hooks

Prefer `archiveGrow`. `onGrowArchived` is the legacy alias and is used only when `archiveGrow` is missing.

```ts
archiveGrow?(ctx: PluginArchiveContext): Promise<PluginGrowArchive | null | void>
onGrowArchived?(ctx: PluginArchiveContext): Promise<PluginGrowArchive | null | void>
onGrowReset?(): Promise<void>
archiveMediaSources?(): PluginMediaSources
```

`PluginArchiveContext`:

| Field | Meaning |
|-------|---------|
| `archiveId` | Public id, also the folder name under `data/archives/` |
| `destDir` | Staging directory. Write raw files here before returning |
| `growId` | Current grow id |
| `seededAt` | Grow start date (`YYYY-MM-DD`) |
| `harvestedAt` | Harvest date (`YYYY-MM-DD`) |
| `archivedAt` | ISO timestamp of the archive action |

Core calls every **installed** plugin that implements a hook (enabled, disabled, or hash-paused). Only plugins selected in the dialog are invoked. Return `null` when this grow has nothing to keep.

### What to store

Store **all raw data** for the grow window, not only totals:

1. Copy day files, series, images, or other source records under `destDir/plugins/<pluginId>/…` (use `writePluginArchiveFile` in `lib/plugins/archive-contract.ts`).
2. Return a `PluginGrowArchive` with `files` (relative paths from `destDir`) and `widgets` that the Past Grows page can render **without the plugin being enabled later**.

Do not put secrets in the archive. Media already collected through `archiveMediaSources` (snapshots and timelapse directories) is copied by core; return gallery/video widgets that point at `snapshots/<file>` or `timelapse/<file>`.

### Widget schema

Widgets are JSON. Core renders them on `/grows/:archiveId` from `grow.json` even if the plugin folder is gone.

| `kind` | Fields | Use |
|--------|--------|-----|
| `stats` | `stats: [{label, value, hint?}]` | Totals and key facts |
| `series` | `series: [{key, label, color?, unit?, points}]`, optional `stacked`, `unit` | History charts. Keep this payload small; raw points belong in files |
| `gallery` | `items: [{src, alt?}]` | Image grids. `src` is archive-relative (`snapshots/1000.webp`, `harvest/…`) |
| `video` | `src` | One video (`timelapse/latest_timelapse.mp4`) |
| `note` | `text` | Plain notes |
| `markdown` | `markdown` | Markdown notes |
| `ai-days` | `days: [{date, score, rating, headline, summary, recommendations}]` | Daily assessments (core also writes `ai-summary.json`) |

Omit a widget when its data is empty. Core skips empty widgets.

### Example return

```json
{
  "version": 1,
  "pluginId": "community.example",
  "pluginName": "Example",
  "title": "Example",
  "files": ["plugins/community.example/series/2026-04-01.jsonl"],
  "widgets": [
    {
      "id": "totals",
      "kind": "stats",
      "title": "Totals",
      "stats": [{"label": "Energy", "value": "12.4 kWh"}]
    }
  ]
}
```

Core stores the array as `pluginArchives` on `grow.json`. Existing archives without that field still load: core synthesizes widgets from `climate.json`, `ai-summary.json`, and the snapshot/timelapse/picture folders when present.

### Reset after archive

`onGrowReset` runs only for plugins that were included in this archive. Use it for grow-scoped live data (for example climate day files). Do not delete house-level series that other grows still need.

First-party implementations in this repository: Solar (`plugins/solar/host/archive.ts`), Timelapse (`archiveGrow` next to `archiveMediaSources`). GGS lives in its own repository; the in-repo test fixture at `tests/fixtures/ggs-host` is the reference for climate and tent energy day files.
