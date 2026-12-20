FROM scratch
COPY --chmod=0555 linkatlas /linkatlas
USER 65532:65532
ENTRYPOINT ["/linkatlas"]
