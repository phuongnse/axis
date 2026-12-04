# Upgrade

This page says in what order a platform operator upgrades an Axis installation. It belongs to
[installation](installation.md), which says how to install Axis.

## Upgrade

An upgrade has a fixed order, because a host serves only the tenants on its own schema version. So
move the identity provider first, migrate second and roll out the hosts third. Only the latest version of Axis gets security fixes, so
an operator upgrades to get one, see [D108](../decisions/d108-reporting-a-vulnerability-and-security-fixes.md).

1. Back up the platform database and every tenant database. For example, run `pg_dump` from the admin
   image. Back up each tenant with [`tenant backup`](tenant-backup-and-restore.md#tenant-backup).
2. If the installation has no key service yet, wrap its keys. A host outside Development and Testing does not start
   without `KeyService:Kind`, and the new admin image refuses a plain `Platform:SecretKey`, so do this before `migrate`.
   Make the key file, see [the key service](installation-on-premises.md#the-secret-files), or the AWS KMS key, see
   [the key service](installation-in-the-cloud.md#the-key-service). Wrap `Platform:SecretKey`, and
   `Platform:PreviousSecretKey` if it is set, with `platform key wrap --purpose installation-key` from the new admin image. Wrap the agent
   host's key file with `--purpose agent-host-key` when AI authoring is on. Put the wrapped values in place of the plain ones,
   and set `KeyService:Kind` with `KeyService:KeyFile` or `KeyService:KeyId` on every host that reads them. Roll the wrapped
   keys and the new images out together, because an old host does not read a wrapped key.
3. Move the identity provider to the image that the new release pins. The `realm` step of `migrate` gives the clients of
   each tenant realm the scope `kc-admin-api`, which only that release's Keycloak has, see [migrate](administration.md#migrate).
   Build Axis's Keycloak provider from the new release's source with `bash scripts/lib/build-keycloak-provider.sh` and put it
   in the folder or volume that the identity provider mounts at `/opt/keycloak/providers`, because it is compiled against
   the Keycloak that the release pins, see [Axis's Keycloak provider](identity-provider.md#axiss-keycloak-provider).
   - With Helm, the migrate Job is a `pre-upgrade` hook of the same run that rolls out the hosts, so upgrade twice. First
     run `helm upgrade axis <the installed chart> --reuse-values --set identity.image=<the new image>`, and wait until the
     identity provider is ready. The second run is step 4.
   - With Compose, put the new release's Compose file and `AXIS_VERSION` in place, then run `docker compose up -d identity` and wait until
     `https://<AXIS_IDENTITY_HOST>/realms/master/.well-known/openid-configuration` answers `200`.
4. Run `migrate` with the new admin image, with the `IdentityProvider` settings that [administration](administration.md#settings) lists.
   - With Helm, run `helm upgrade axis deploy/helm/axis -f my-values.yaml`. Its migrate Job runs `migrate` before the
     Deployments roll out, see [jobs](installation-in-the-cloud.md#jobs).
   - With Compose, run `docker compose run --rm admin migrate`.
5. Roll out the new server, the new worker, the new agent host and the new publisher. With Compose, run `docker compose up -d`.

Between steps 4 and 5, migrated tenants answer `503`. A tenant whose migration failed keeps its old
version. See [migrate](administration.md#migrate) for the window and for failed tenants.

The admin image checks the same connection strings as the hosts, see [TLS](installation.md#tls), so `migrate` in
step 4 needs them in their final form too.

**No downgrade.** Migrations are not reversed. To roll back, restore the backup from step 1 and run
the old images.
