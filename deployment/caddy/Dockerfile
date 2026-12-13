# Rebuild the upstream release with patched HTTP/2, zstd and JWK-parsing dependencies. Go's module
# checksum database validates downloaded modules; CI scans the resulting binary.
FROM golang:1.27.3-alpine AS builder
WORKDIR /build
COPY main.go .
RUN go mod init iclusters.local/caddy-build \
 && go get github.com/caddyserver/caddy/v2/cmd/caddy@v2.11.7 github.com/caddy-dns/cloudflare@v0.2.4 \
 && go get golang.org/x/net@v0.62.0 \
 && go get github.com/go-jose/go-jose/v4@v4.1.6 \
 && go get github.com/klauspost/compress@v1.20.2 \
 && go mod tidy \
 && CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /out/caddy .

FROM caddy:2.11.7-alpine
RUN apk upgrade --no-cache
COPY --from=builder /out/caddy /usr/bin/caddy
LABEL org.opencontainers.image.authors="The Adekola Team" org.opencontainers.image.vendor="The Adekola Team"
