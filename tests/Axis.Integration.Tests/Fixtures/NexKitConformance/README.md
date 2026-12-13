# NexKit engine conformance suite

`nexkit-engine-conformance-7.3.0.json.gz` is the protocol 1.8 conformance suite of NexKit 7.3.0, the release that
`ghcr.io/phuongnse/nexkit-engine:7.3.0` passed. It is the release asset
`nexkit-engine-conformance-7.3.0.json` of the `v7.3.0` release of `phuongnse/nexkit`, compressed with `gzip -9 -n`.
The SHA-256 of the uncompressed file is `d503d14d871c239280d6db037fd218c78f60aadd3320ecccfdb8c93e0cf9714e`.

The pinned image holds only a one-case sample of the suite, so the suite is kept here. `EngineConformanceTests` plays
it. When Axis pins another release of the engine, replace the file with that release's asset and change its name, the
version in the test and this note together.
