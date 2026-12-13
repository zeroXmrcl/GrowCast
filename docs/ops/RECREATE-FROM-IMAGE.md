# Recreate the GrowCast container from an image

Use this when the running container was patched in place and you need the same fix from a built image. Run it from a checkout of the commit you intend to boot. These commands do not tag, publish, or change repository visibility.

The image build sets `BUILD_STANDALONE=1`. Standalone tracing ships a trimmed `react`/`next` tree. Plugin hosts import `react/jsx-runtime`, `next/*`, `pino`, and other bare packages that Next resolves from `/app/node_modules`. `npm run build` stages the full packages into `.plugin-host-runtime/node_modules` (react, react-dom, next, scheduler, production dependencies, plus any other host externals) and the runner copies that tree.

## Build

From the GrowCast checkout:

```bash
git checkout <commit>
docker compose build growcast
```

Compose tags that image `0xmrcl/growcast:latest`. To keep the previous tag untouched, build a second name:

```bash
docker build -t growcast:release-ready .
```

If you use the second name, set `image: growcast:release-ready` on the `growcast` service for the recreate below, then put the compose image name back when you roll forward for real.

## Verify host runtime packages inside the image

A plain `node -e require(...)` does not use Next's loader. Boot the real server (`docker run` with the image entrypoint) and confirm plugin hosts load. The packages staged at build time are listed in the builder at `.plugin-host-runtime/packages.json`.

Use `0xmrcl/growcast:latest` instead of `growcast:release-ready` when you built with `docker compose build growcast`.

A checkout can check the same files without Docker after `BUILD_STANDALONE=1 npm run build`:

```bash
node scripts/verify-next-entry-shims.mjs
```

## Recreate the container

Stay in the directory that holds `docker-compose.yml` and the existing `./data` mount.

```bash
docker compose up -d --no-deps --force-recreate growcast
```

`--no-deps` leaves `docker-plugin-proxy` running. This does not recreate plugin containers. `./data` and `./plugins` stay on the host.

If the GGS plugin files changed, Admin shows a hash mismatch and GGS stays paused until that hash is confirmed. Confirm it only when you are at the screen.

## Smoke checks

```bash
docker compose ps growcast
docker compose logs --tail=80 growcast
curl -fsS "http://${GROWCAST_BIND:-127.0.0.1}:${GROWCAST_PORT:-3000}/api/data/plugins/ggs/climate-history?range=24h"
```

A healthy history response is JSON with `24h`, `7d`, and `30d`. Ingest returns 409 while a plugin is paused for hash mismatch. The public history route still reads climate files already on disk.

## Rollback

```bash
git checkout <previous-commit>
docker compose build growcast
docker compose up -d --no-deps --force-recreate growcast
```

Leave `./data` in place. Do not delete `data/plugins`.
