FROM --platform=$BUILDPLATFORM node:24.24.0-alpine AS page
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY scripts/build.ts scripts/
COPY web web
RUN node scripts/build.ts

FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine AS server
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY server server
COPY --from=page /src/server/dist server/dist
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags='-s -w' -o /needle-web-player ./server && mkdir /shares

FROM scratch
# For a Navidrome behind https.
COPY --from=server /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=server /needle-web-player /needle-web-player
# A volume put here belongs to the user below.
COPY --from=server --chown=65532:65532 /shares /shares
USER 65532:65532
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s CMD ["/needle-web-player", "-health"]
ENTRYPOINT ["/needle-web-player"]
