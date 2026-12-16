# NexKit engine conformance suite

`nexkit-engine-conformance-7.4.0.json.gz` is the protocol 1.9 conformance suite of NexKit 7.4.0, the release that
`ghcr.io/phuongnse/nexkit-engine:7.4.0` passed. It is the release asset
`nexkit-engine-conformance-7.4.0.json` of the `v7.4.0` release of `phuongnse/nexkit`, compressed with `gzip -9 -n`.
The SHA-256 of the uncompressed file is `0ffb698a808b21b835a8366f47d8519a92d8aea78c6a1f2768ef9796b9bf907c`.

The pinned image holds only a one-case sample of the suite, so the suite is kept here. `EngineConformanceTests` plays
it. When Axis pins another release of the engine, replace the file with that release's asset and change its name, the
version in the test and this note together.
