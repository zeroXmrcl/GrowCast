FROM node:24-alpine AS base
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --include=optional installs sharp's musl prebuilds on Alpine.
RUN npm ci --include=optional

FROM base AS builder
WORKDIR /app
ENV BUILD_STANDALONE=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN apk add --no-cache su-exec \
    && addgroup -g 1001 -S growcast \
    && adduser -S -u 1001 -G growcast growcast

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
# plugins/ggs is not in this image. GrowCast-GGS is bind-mounted at runtime
# and ships ui/dist/style.css for the classes its UI uses.
COPY --from=builder /app/plugins ./plugins
# File tracing often omits @img/sharp-libvips-* (libvips-cpp.so). Copy the
# full Alpine musl prebuilds from the deps/build install.
COPY --from=builder /app/node_modules/@img ./node_modules/@img
COPY --from=builder /app/node_modules/sharp ./node_modules/sharp
COPY --from=builder /app/node_modules/webp-wasm ./node_modules/webp-wasm
COPY --from=builder /app/node_modules/jpeg-js ./node_modules/jpeg-js
# Standalone tracing keeps next/dist but drops most of it, including
# dist/client/components/navigation that next/navigation.js requires.
# Plugin hosts createRequire() next/navigation, next/server, next/headers,
# and next/cache at runtime, so copy the complete package like sharp.
COPY --from=builder /app/node_modules/next ./node_modules/next
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh \
    && chmod +x /usr/local/bin/docker-entrypoint.sh \
    && mkdir -p /app/public/setup /app/public/yourPictures /app/plugins /app/data \
    && chown -R growcast:growcast /app

# Entrypoint starts as root so bind mounts can be chowned, then su-exec to growcast.
ENTRYPOINT ["docker-entrypoint.sh"]
EXPOSE 3000
CMD ["node", "server.js"]
