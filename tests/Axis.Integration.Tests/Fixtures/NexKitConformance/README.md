# NexKit engine conformance suite

`nexkit-engine-conformance-7.2.0.json.gz` is the protocol 1.3 conformance suite of NexKit 7.2.0, the release that
`ghcr.io/phuongnse/nexkit-engine:7.2.0` passed. It is the release asset
`nexkit-engine-conformance-7.2.0.json` of the `v7.2.0` release of `phuongnse/nexkit`, compressed with `gzip -9 -n`.
The SHA-256 of the uncompressed file is `4a4e306c8a8d059124b673a7bc5860ce6203800f36126cd1e1304b23646eb782`.

The pinned image holds only a one-case sample of the suite, so the suite is kept here. `EngineConformanceTests` plays
it. When Axis pins another release of the engine, replace the file with that release's asset and change its name, the
version in the test and this note together.
