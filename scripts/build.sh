#!/usr/bin/env bash
# Builds the SPA into the server web root, checks its size against web/bundle-budget.json and its font files
# and license texts, then writes the open source licence lists (the public wwwroot/licences.json and the server's
# licences.json with versions) from the SPA's lock file and the NuGet project assets, then builds the Keycloak login theme `axis` into artifacts/keycloak-theme and checks its
# files and fonts, and builds the email theme `axis` beside it and checks its files, then builds the sign-up page into the
# control plane's web root and checks it and its fonts, then builds the .NET solution,
# which installs the C# sample extension package in artifacts/extensions. Before that build it installs the Python and the
# TypeScript sample extension packages there with their libraries, the Python one offline from the wheels that scripts/setup.sh
# keeps and the TypeScript one offline from the tarball in its folder, and checks their files. Then installs the built-in and sample modules in artifacts/modules and the sample templates and the built-in
# applications in artifacts/templates. Then writes the server's OpenAPI document to artifacts/openapi.
# With --no-type-check, the SPA is bundled without the tsc -b type check, which the test checks do not need. The build and
# lint checks keep the type check, see D176 and docs/development.md#build.
set -euo pipefail
cd "$(dirname "$0")/.."

type_check=1
for argument in "$@"; do
  case "$argument" in
    --no-type-check) type_check=0 ;;
    *)
      echo "Unknown option '$argument'. The only option is --no-type-check." >&2
      exit 2
      ;;
  esac
done

if [ "$type_check" = 1 ]; then
  npm run build --prefix web
else
  npm run build:bundle --prefix web
fi
node scripts/check-bundle.mjs src/Axis.Server/wwwroot
node scripts/check-fonts.mjs src/Axis.Server/wwwroot
node scripts/write-licences.mjs
test -f src/Axis.Server/wwwroot/licences.json
test -f src/Axis.Server/licences.json
npm run build:keycloak-theme --prefix web
theme=artifacts/keycloak-theme/axis/login
test -f "$theme/theme.properties"
test -f "$theme/frame.ftl"
test -f "$theme/login.ftl"
test -f "$theme/login-otp.ftl"
test -f "$theme/login-reset-password.ftl"
test -f "$theme/login-update-password.ftl"
test -f "$theme/login-config-totp.ftl"
test -f "$theme/logout-confirm.ftl"
test -f "$theme/info.ftl"
test -f "$theme/error.ftl"
test -f "$theme/login-page-expired.ftl"
test -f "$theme/saml-post-form.ftl"
test -f "$theme/frontchannel-logout.ftl"
test -f "$theme/select-authenticator.ftl"
test -f "$theme/login-update-profile.ftl"
test -f "$theme/idp-review-user-profile.ftl"
test -f "$theme/terms.ftl"
test -f "$theme/login-oauth-grant.ftl"
test -f "$theme/resources/assets/axis-sign-in.js"
node scripts/check-fonts.mjs "$theme/resources"
email=artifacts/keycloak-theme/axis/email
test -f "$email/theme.properties"
test -f "$email/html/template.ftl"
test -f "$email/html/executeActions.ftl"
test -f "$email/html/password-reset.ftl"
test -f "$email/text/executeActions.ftl"
test -f "$email/text/password-reset.ftl"
test -f "$email/messages/messages_en.properties"
test -f "$email/messages/messages_vi.properties"
npm run build:sign-up --prefix web
test -f controlplane/src/Axis.ControlPlane/wwwroot/sign-up.html
node scripts/check-fonts.mjs controlplane/src/Axis.ControlPlane/wwwroot
# Before the build, because the integration tests' project copies these files to its output.
bash scripts/lib/install-sample-packages.sh
phone_numbers=artifacts/extensions/phone-numbers/1.0.0
test -f "$phone_numbers/axis-package.json"
test -f "$phone_numbers/adapter.py"
test -f "$phone_numbers/phonenumbers/__init__.py"
payment_terms=artifacts/extensions/payment-terms/1.0.0
test -f "$payment_terms/axis-package.json"
test -f "$payment_terms/index.js"
test -f "$payment_terms/node_modules/dayjs/package.json"
dotnet build Axis.slnx -c Release --no-restore
# The scripts run the Node.js package host from this output, and its runner sits beside the dll.
test -f src/Axis.PackageHost/bin/Release/net10.0/sdk/node/runner.js
bash scripts/lib/install-modules.sh
test -f artifacts/modules/department-budgets/1.2.0/module.json
test -f artifacts/modules/organization/1.0.1/module.json
test -f artifacts/modules/approvals/1.0.1/module.json
bash scripts/lib/install-sample-templates.sh
test -d artifacts/templates
dotnet run --project tests/Axis.OpenApiDocument -c Release --no-build -- artifacts/openapi/axis-server.json
test -f artifacts/openapi/axis-server.json
