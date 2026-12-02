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
