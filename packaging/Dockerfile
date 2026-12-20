FROM scratch
ARG TARGETARCH
ARG REVISION
ARG VERSION
LABEL org.opencontainers.image.source="https://github.com/miwyf/linkatlas" \
      org.opencontainers.image.title="LinkAtlas" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.version="${VERSION}"
COPY ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY THIRD_PARTY_NOTICES.txt /THIRD_PARTY_NOTICES.txt
COPY --chown=65532:65532 data/ /data/
COPY --chmod=0555 linkatlas-${TARGETARCH} /linkatlas
ENV ATLAS_AUTO_TLS=1 TZ=Asia/Shanghai
USER 65532:65532
ENTRYPOINT ["/linkatlas"]
