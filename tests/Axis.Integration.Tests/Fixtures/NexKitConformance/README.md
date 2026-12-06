# NexKit engine conformance suite

`nexkit-engine-conformance-7.1.1.json.gz` is the protocol 1.1 conformance suite of NexKit 7.1.1, the release that
`ghcr.io/phuongnse/nexkit-engine:7.1.1` passed. It is the release asset
`nexkit-engine-conformance-7.1.1.json` of the `v7.1.1` release of `phuongnse/nexkit`, compressed with `gzip -9 -n`.
The SHA-256 of the uncompressed file is `0b2dcabe823686516c8298d9ecf6147600599dc276005fc1db56c969112ff5be`.

The pinned image holds only a one-case sample of the suite, so the suite is kept here. `EngineConformanceTests` plays
it. When Axis pins another release of the engine, replace the file with that release's asset and change its name, the
version in the test and this note together.
