# The released image. GoReleaser puts the binaries it built for the archives
# into the build context, one directory per platform. The Dockerfile next to
# the README builds the same image from source.
FROM --platform=$BUILDPLATFORM alpine:3.25 AS certs
RUN apk add --no-cache ca-certificates && mkdir /shares

FROM scratch
ARG TARGETPLATFORM
# For a Navidrome behind https.
COPY --from=certs /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY $TARGETPLATFORM/needle-web-player /needle-web-player
# A volume put here belongs to the user below.
COPY --from=certs --chown=65532:65532 /shares /shares
USER 65532:65532
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s CMD ["/needle-web-player", "-health"]
ENTRYPOINT ["/needle-web-player"]
