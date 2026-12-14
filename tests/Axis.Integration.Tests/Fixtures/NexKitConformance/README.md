# NexKit engine conformance suite

`nexkit-engine-conformance-7.3.2.json.gz` is the protocol 1.8 conformance suite of NexKit 7.3.2, the release that
`ghcr.io/phuongnse/nexkit-engine:7.3.2` passed. It is the release asset
`nexkit-engine-conformance-7.3.2.json` of the `v7.3.2` release of `phuongnse/nexkit`, compressed with `gzip -9 -n`.
The SHA-256 of the uncompressed file is `d24a5e6d8f2ea54ff34e2bd87e9153dba3df83fc8e61472f5e2ab2aa62b25c00`.

The pinned image holds only a one-case sample of the suite, so the suite is kept here. `EngineConformanceTests` plays
it. When Axis pins another release of the engine, replace the file with that release's asset and change its name, the
version in the test and this note together.
