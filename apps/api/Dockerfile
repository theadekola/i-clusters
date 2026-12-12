FROM node:24-alpine AS runtime
WORKDIR /app
COPY package*.json ./
RUN apk upgrade --no-cache \
 && npm ci --omit=dev \
 && rm -rf /usr/local/lib/node_modules /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/corepack
COPY src ./src
FROM runtime AS controller
COPY scripts ./scripts
ARG ICLUSTERS_BUILD_NUMBER
ARG ICLUSTERS_BUILD_DATE
ARG ICLUSTERS_BUILD_REVISION
RUN node scripts/write-build-info.mjs
RUN mkdir -p /app/runtime
ENV PORT=6000
EXPOSE 6000
LABEL org.opencontainers.image.authors="The Adekola Team" org.opencontainers.image.vendor="The Adekola Team"
CMD ["node","src/server.js"]
