# D44. Packaging for on-premises and cloud installation

Status: **Agreed**

## Context

An organization must be able to install Axis on one machine or in Kubernetes and upgrade it safely.
The development images hold the samples and development credentials, which would weaken every
installation that ran them.

## Decision

- **Production images,** separate from the development images: the four host images `axis-server`,
  `axis-worker`, `axis-agent` and `axis-admin`, and the package host images that run extension
  packages, which [installation](../reference/installation.md#images) lists. They hold no sample and
  no credential, run as a non-root user, and read settings only from the environment and secret
  files. Except as the next bullet says, they run on a read-only root file system. `axis-admin`
  holds the PostgreSQL client tools for backup and restore.
- **`axis-package-host` also builds packages,** so its `build` command needs a writable root file
  system: the build writes a temporary copy to `/tmp`, and Trivy writes its database to its cache.
  Its `host` command runs on a read-only root.
- **On premises, a Compose example** runs the hosts, with PostgreSQL outside it. Migrations run as
  the one-shot command `admin migrate`. A smoke test installs it, as the end-to-end proof of the
  images.
- **In the cloud, a Helm chart** runs the server and the worker with their probes and runs `migrate`
  before an upgrade. It is checked statically, against the Kubernetes schemas.
- **Both run Axis's identity provider,** as [D99](d99-axis-ships-its-own-identity-provider.md) says.
- **An upgrade migrates first,** then rolls out the new hosts, as
  [D43](d43-tenant-provisioning-and-migrations-across-tenant-databases.md) orders. Migrations are
  never reversed: a rollback restores the backup and runs the old images.
- **CI scans the images,** as
  [D107](d107-the-dependency-scan-runs-now-and-images-are-scanned-and-signed.md) says.
- **A release workflow publishes the images** _(planned for M32)_, each signed, as D107 says.

Several replicas are [D49](d49-several-server-replicas-behind-a-tls-proxy.md). The package host
images are [D148](d148-packages-in-c-typescript-or-python-run-in-runners-that-axis-or-the-customer-hosts.md)
and [D177](d177-the-package-hosts-that-run-an-installations-packages-carry-only-their-runtime-and-one-package-host-image-carries-every-runtime-with-the-build-tools.md).
Another production image, `axis-controlplane`, is the image of the [control plane](../reference/control-plane.md#image-and-chart),
which each region runs on a cluster of its own. It is not part of an installation, as
[D168](d168-billing-is-the-operators-own-system-and-axis-keeps-plans-as-quotas-the-clock-and-a-billing-api.md) says. The steps and every setting are in
[installation](../reference/installation.md).

## Consequences

- No installation can start with a sample credential.
- A host refuses a tenant on another schema version, so an upgrade is safe without reversing
  migrations, and a restored backup is the only rollback.
- Helm is a new tool in `scripts/setup.sh`, and no test runs the chart on a live cluster.
- A workflow that publishes images is a change in `.github/`, which NexKit may not make.
