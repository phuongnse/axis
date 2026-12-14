# NexKit engine conformance suite

`nexkit-engine-conformance-7.3.1.json.gz` is the protocol 1.8 conformance suite of NexKit 7.3.1, the release that
`ghcr.io/phuongnse/nexkit-engine:7.3.1` passed. It is the release asset
`nexkit-engine-conformance-7.3.1.json` of the `v7.3.1` release of `phuongnse/nexkit`, compressed with `gzip -9 -n`.
The SHA-256 of the uncompressed file is `1b6aed0b5bb899cd8c625f387640b1395e28bbf52d99178530555e2b3148ae68`.

The pinned image holds only a one-case sample of the suite, so the suite is kept here. `EngineConformanceTests` plays
it. When Axis pins another release of the engine, replace the file with that release's asset and change its name, the
version in the test and this note together.
