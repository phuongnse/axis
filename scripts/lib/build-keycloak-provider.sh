#!/usr/bin/env bash
# Builds Axis's Keycloak provider from deploy/keycloak/provider/ into artifacts/keycloak-providers/axis-keycloak-provider.jar.
# Keycloak loads it from /opt/keycloak/providers, see docs/reference/identity-provider.md#axiss-keycloak-provider. Every script
# that starts Keycloak runs this one beside its theme build: bash scripts/lib/build-keycloak-provider.sh. It needs Docker
# with BuildKit, which compiles the provider in the keycloak-provider stage of the root Dockerfile.
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/lib/retry.sh

mkdir -p artifacts/keycloak-providers
retry 3 docker build --target keycloak-provider --output type=local,dest=artifacts/keycloak-providers .
# The export creates the folder readable by its owner alone, and Keycloak runs as another user in its container.
chmod -R a+rX artifacts/keycloak-providers
