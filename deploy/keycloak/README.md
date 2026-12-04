# Keycloak files for tenant realms

`password-blacklists/axis-breached-passwords.txt` is the breached-password list that every realm made by
`tenant create` checks new passwords against. Mount the `password-blacklists` folder at
`/opt/keycloak/data/password-blacklists/` in every Keycloak that `tenant create` targets. Without the file, `tenant
create` fails at its realm step.

Realms made by `tenant create` name the login theme `axis`, which `npm run build:keycloak-theme --prefix web` builds into
`artifacts/keycloak-theme`. Mount it at `/opt/keycloak/themes/`. Without it, Keycloak shows its own sign-in page.

`provider/` holds the Java source of Axis's Keycloak provider, a jar that adds the client policy executor
`axis-redirect-addresses` to Keycloak, see
[Axis's Keycloak provider](../../docs/reference/identity-provider.md#axiss-keycloak-provider). `bash
scripts/lib/build-keycloak-provider.sh` builds it into `artifacts/keycloak-providers`, and Keycloak loads it from
`/opt/keycloak/providers`. Every Keycloak that Axis starts loads it: Compose, `scripts/dev.sh`, the integration, performance
and E2E tests, the AI eval stack, load and the Compose smoke test. The registration rules of realms that `tenant create` makes use it.

Every Keycloak that Axis starts also runs with Keycloak's Client ID Metadata Document feature on, see
[Installation](../../docs/reference/identity-provider.md#installation).

The on-premises Compose example in `deploy/compose/` mounts all three: the password list from this folder, the theme
from `AXIS_IDENTITY_THEME_DIR` and the provider from `AXIS_IDENTITY_PROVIDERS_DIR`, see [on premises](../../docs/reference/installation-on-premises.md#on-premises). The Helm chart
mounts them from the volumes `identity.passwordBlacklists.volume`, `identity.theme.volume` and `identity.providers.volume`, see
[in the cloud](../../docs/reference/installation-in-the-cloud.md#in-the-cloud). `scripts/e2e.sh` mounts the password list into the
Keycloak of the E2E run, so a spec can run `tenant create`.

The list comes from the top 1,000,000 passwords of the Xato 10 million password list in
[SecLists](https://github.com/danielmiessler/SecLists/blob/master/Passwords/Common-Credentials/xato-net-10-million-passwords-1000000.txt)
(MIT licence). It keeps only the entries of 12 to 128 characters, because the realm's length rule refuses shorter
passwords anyway. The entries are lowercase, sorted, one per line, with no duplicates, because Keycloak lowercases a
password before it checks the list.
