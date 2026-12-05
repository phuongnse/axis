# Builds Axis from source and runs the server with the purchase request sample. The server is
# the last stage, so it is the default target. The worker stage runs the worker host with its health
# endpoints, the agent stage runs the agent host, the publisher stage runs `axis-admin publisher`, and the purchasing stage runs the purchasing
# system stub from tests/Axis.PurchasingStub.
# The development images hold the built-in modules under modules and the sample modules under samples/modules
# in /modules, each at the id and version of its module.json. They hold the built-in applications under
# applications in /templates, each at the id and version of its template.json. The server, the worker and the publisher hold the
# sample extension packages in /extensions: the C# one built from source and the TypeScript one with its library installed. The
# package-host-node-dev image, which the root compose.yaml runs as the Node.js package host, holds the TypeScript one.
# For local use: the Development environment and the sample credentials are not for production.
#
# The targets axis-server, axis-worker, axis-agent, axis-admin, axis-controlplane, axis-package-host and
# axis-package-host-dotnet, -node and -python are the production images. They run the
# Production environment and hold no sample, sample package, sample module, development realm or
# credential. Build one with `docker build --target axis-server --build-arg AXIS_VERSION=<version> .`.
# AXIS_VERSION is the Axis version, which the images carry as the OCI label
# org.opencontainers.image.version and which `axis-admin version` prints.
# The keycloak-provider target holds only the jar of Axis's Keycloak provider. It is not an image to run, and scripts/lib/build-keycloak-provider.sh
# writes it to artifacts/keycloak-providers.

# The Axis version. It sets only the informational version of the assemblies, not their assembly version.
ARG AXIS_VERSION=0.0.0-dev

# The SPA and the sign-up page. Vite writes the SPA to ../src/Axis.Server/wwwroot, the server's web root, and the sign-up page
# to ../controlplane/src/Axis.ControlPlane/wwwroot, the control plane's.
FROM node:24-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
# The build bundles the configuration schemas. It runs no type check, which belongs to the build and lint checks (D176), see docs/development.md#build.
COPY src/Axis.Configuration/Schemas/ /src/src/Axis.Configuration/Schemas/
RUN npm run build:bundle && npm run build:sign-up

# The built-in and sample modules, installed in /src/artifacts/modules/<id>/<version> by the script that
# scripts/build.sh runs. The id and the version come from each module.json.
FROM node:24-slim AS modules
WORKDIR /src
COPY scripts/lib/install-modules.sh scripts/lib/
COPY samples/modules/ samples/modules/
COPY modules/ modules/
RUN bash scripts/lib/install-modules.sh

# The built-in applications, installed in /src/artifacts/templates/<id>/<version> by the script that
# scripts/build.sh runs. The id and the version come from each template.json.
FROM node:24-slim AS templates
WORKDIR /src
COPY scripts/lib/install-sample-templates.sh scripts/lib/
COPY applications/ applications/
RUN bash scripts/lib/install-sample-templates.sh

# The TypeScript sample extension package, installed in /src/artifacts/extensions/payment-terms/1.0.0 with its library by the script that
# scripts/build.sh runs. The install is offline from the tarball in the package folder, and the build fails without the library.
# The script sources the other two scripts, which only the Python install uses.
FROM node:24-slim AS sample-packages
WORKDIR /src
COPY scripts/lib/install-sample-packages.sh scripts/lib/python-wheels.sh scripts/lib/retry.sh scripts/lib/
COPY samples/packages/ samples/packages/
RUN bash scripts/lib/install-sample-packages.sh node \
    && test -f artifacts/extensions/payment-terms/1.0.0/node_modules/dayjs/package.json

# The server, published with the SPA in its web root, the worker, the agent host, the admin tool, the package host and the sample extension package.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY global.json Directory.Build.props Directory.Packages.props .editorconfig ./
COPY src/ src/
# The server embeds reference pages for the MCP tool read_reference.
COPY docs/reference/ docs/reference/
COPY samples/packages/ samples/packages/
COPY --from=web /src/src/Axis.Server/wwwroot src/Axis.Server/wwwroot
RUN dotnet publish src/Axis.Server/Axis.Server.csproj -c Release -o /app \
    && test -f /app/wwwroot/index.html
RUN dotnet publish src/Axis.Worker/Axis.Worker.csproj -c Release -o /worker
RUN dotnet publish src/Axis.Agent/Axis.Agent.csproj -c Release -o /agent
RUN dotnet publish src/Axis.Admin/Axis.Admin.csproj -c Release -o /admin
RUN dotnet publish src/Axis.PackageHost/Axis.PackageHost.csproj -c Release -o /package-host
# The sample extension package, installed in /src/artifacts/extensions/payment-references/1.0.0.
RUN dotnet build samples/packages/PaymentReferences/PaymentReferences.csproj -c Release \
    && test -f /src/artifacts/extensions/payment-references/1.0.0/axis-package.json

# The ASP.NET Core base, because the worker serves its health endpoints. It has bash but no curl.
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS worker
WORKDIR /app
COPY --from=build /worker .
COPY --from=build /src/artifacts/extensions /extensions
COPY --from=sample-packages /src/artifacts/extensions /extensions
COPY --from=modules /src/artifacts/modules /modules
USER $APP_UID
ENTRYPOINT ["dotnet", "Axis.Worker.dll"]

# The ASP.NET Core base, because the agent host serves its health endpoints. It has bash but no curl.
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS agent
WORKDIR /app
COPY --from=build /agent .
USER $APP_UID
ENTRYPOINT ["dotnet", "Axis.Agent.dll"]

# The development publisher, which runs the publish requests of Studio. It needs the sample extension package and
# module that the purchase request sample declares, so it is not the production axis-admin image, which holds neither.
FROM mcr.microsoft.com/dotnet/runtime:10.0 AS publisher
WORKDIR /app
COPY --from=build /admin .
COPY --from=build /src/artifacts/extensions /extensions
COPY --from=sample-packages /src/artifacts/extensions /extensions
COPY --from=modules /src/artifacts/modules /modules
USER $APP_UID
ENTRYPOINT ["dotnet", "Axis.Admin.dll"]

# The purchasing system stub, a test fixture that stands in for the sample's purchasing system.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS purchasing-build
WORKDIR /src
COPY global.json Directory.Build.props Directory.Packages.props .editorconfig ./
COPY tests/Axis.PurchasingStub/ tests/Axis.PurchasingStub/
RUN dotnet publish tests/Axis.PurchasingStub/Axis.PurchasingStub.csproj -c Release -o /purchasing

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS purchasing
WORKDIR /app
COPY --from=purchasing-build /purchasing .
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Axis.PurchasingStub.dll"]

# The production hosts, published without any samples. The control plane is published with the sign-up page in its web
# root. This stage copies no samples/ folder, and it deletes
# appsettings.Development.json here, so the file is in no layer of a production image.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS production-build
ARG AXIS_VERSION
WORKDIR /src
COPY global.json Directory.Build.props Directory.Packages.props .editorconfig ./
COPY src/ src/
# The server embeds reference pages for the MCP tool read_reference.
COPY docs/reference/ docs/reference/
COPY controlplane/src/ controlplane/src/
COPY --from=web /src/src/Axis.Server/wwwroot src/Axis.Server/wwwroot
COPY --from=web /src/controlplane/src/Axis.ControlPlane/wwwroot controlplane/src/Axis.ControlPlane/wwwroot
RUN dotnet publish src/Axis.Server/Axis.Server.csproj -c Release -p:InformationalVersion=$AXIS_VERSION -o /out/server \
    && test -f /out/server/wwwroot/index.html
RUN dotnet publish src/Axis.Worker/Axis.Worker.csproj -c Release -p:InformationalVersion=$AXIS_VERSION -o /out/worker
RUN dotnet publish src/Axis.Agent/Axis.Agent.csproj -c Release -p:InformationalVersion=$AXIS_VERSION -o /out/agent
RUN dotnet publish src/Axis.Admin/Axis.Admin.csproj -c Release -p:InformationalVersion=$AXIS_VERSION -o /out/admin
RUN dotnet publish controlplane/src/Axis.ControlPlane/Axis.ControlPlane.csproj -c Release -p:InformationalVersion=$AXIS_VERSION -o /out/controlplane \
    && test -f /out/controlplane/wwwroot/sign-up.html
RUN dotnet publish controlplane/src/Axis.ControlPlane.Admin/Axis.ControlPlane.Admin.csproj -c Release -p:InformationalVersion=$AXIS_VERSION -o /out/controlplane-admin
RUN dotnet publish src/Axis.PackageHost/Axis.PackageHost.csproj -c Release -p:InformationalVersion=$AXIS_VERSION -o /out/package-host
RUN rm -f /out/*/appsettings.Development.json

# Production server. It runs as the non-root user of the base image and can run on a read-only root file
# system. Settings come from environment variables and files in /run/secrets. /extensions and /modules are
# empty mount points for extension packages and modules. The image has no curl.
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS axis-server
ARG AXIS_VERSION
LABEL org.opencontainers.image.version=$AXIS_VERSION
ENV DOTNET_ENVIRONMENT=Production ASPNETCORE_ENVIRONMENT=Production
WORKDIR /app
COPY --from=production-build /out/server .
RUN mkdir /extensions /modules
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Axis.Server.dll"]

# Production worker. The ASP.NET Core base serves its health endpoints.
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS axis-worker
ARG AXIS_VERSION
LABEL org.opencontainers.image.version=$AXIS_VERSION
ENV DOTNET_ENVIRONMENT=Production
WORKDIR /app
COPY --from=production-build /out/worker .
RUN mkdir /extensions /modules
USER $APP_UID
ENTRYPOINT ["dotnet", "Axis.Worker.dll"]

# Production agent host. The ASP.NET Core base serves its health endpoints. It runs as the non-root user of the
# base image and can run on a read-only root file system. The image holds no extension package or module.
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS axis-agent
ARG AXIS_VERSION
LABEL org.opencontainers.image.version=$AXIS_VERSION
ENV DOTNET_ENVIRONMENT=Production
WORKDIR /app
COPY --from=production-build /out/agent .
USER $APP_UID
ENTRYPOINT ["dotnet", "Axis.Agent.dll"]

# The PostgreSQL 18 client tools from the PostgreSQL apt repository, for the production admin tool. The stage takes no
# build argument, so its layer is the same for every Axis version and scripts/smoke.sh can save it and reuse it,
# see docs/development.md#smoke-tests. The image scan builds without that saved layer.
FROM mcr.microsoft.com/dotnet/runtime:10.0 AS admin-tools
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-common \
    && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
    && apt-get install -y --no-install-recommends postgresql-client-18 \
    && rm -rf /var/lib/apt/lists/*

# Production admin tool, built on the admin-tools stage so a build with another version reuses the package layer,
# see docs/production-images.md#production-images-and-axisadmin.
FROM admin-tools AS axis-admin
ARG AXIS_VERSION
LABEL org.opencontainers.image.version=$AXIS_VERSION
ENV DOTNET_ENVIRONMENT=Production PATH=/usr/lib/postgresql/18/bin:$PATH
WORKDIR /app
COPY --from=production-build /out/admin .
RUN mkdir /extensions /modules
USER $APP_UID
ENTRYPOINT ["dotnet", "Axis.Admin.dll"]

# Production control plane, which a region runs on a cluster of its own. It runs as the non-root user of the base
# image and can run on a read-only root file system. Settings come from environment variables and files in
# /run/secrets. The image also holds the operator's commands in /app/admin. It has no curl and holds no extension
# package or module.
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS axis-controlplane
ARG AXIS_VERSION
LABEL org.opencontainers.image.version=$AXIS_VERSION
ENV DOTNET_ENVIRONMENT=Production ASPNETCORE_ENVIRONMENT=Production
WORKDIR /app
COPY --from=production-build /out/controlplane .
COPY --from=production-build /out/controlplane-admin ./admin
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Axis.ControlPlane.dll"]

# Trivy at the version that scripts/lib/trivy.sh pins, downloaded and checked against the pinned checksum by the same
# function that scripts/scan-images.sh uses. The stage takes no build argument, so its layer is the same for every Axis version.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS trivy
WORKDIR /src
COPY scripts/lib/retry.sh scripts/lib/trivy.sh scripts/lib/
RUN bash -c 'source scripts/lib/trivy.sh && install_trivy && cp "$trivy" /trivy'

# The Node.js 24 runtime of the runner images, copied from the Node.js image onto the .NET runtime base. It holds no npm, so
# a finding in a build tool lands only in the axis-package-host image, see D177. The stage takes no build argument, so its
# layer is the same for every Axis version.
FROM mcr.microsoft.com/dotnet/runtime:10.0 AS package-host-node
COPY --from=node:24-slim /usr/local/bin/node /usr/local/bin/
RUN node --version

# The Python 3 runtime of the runner images, without pip. The stage takes no build argument, so its layer is the same for
# every Axis version.
FROM mcr.microsoft.com/dotnet/runtime:10.0 AS package-host-python
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 \
    && rm -rf /var/lib/apt/lists/* \
    && python3 --version

# Runner image for C# packages: Axis.PackageHost and the .NET runtime of the base image, with no build tool, see D177. It only
# runs packages, so it runs on a read-only root file system, and `build` in it is refused at once with an error that names
# axis-package-host, because PackageBuild__Enabled is false. It runs as the non-root user of the base image.
FROM mcr.microsoft.com/dotnet/runtime:10.0 AS axis-package-host-dotnet
ARG AXIS_VERSION
LABEL org.opencontainers.image.version=$AXIS_VERSION
ENV DOTNET_ENVIRONMENT=Production Extensions__Path=/extensions PackageBuild__Enabled=false
WORKDIR /app
COPY --from=production-build /out/package-host .
RUN mkdir /extensions
USER $APP_UID
ENTRYPOINT ["dotnet", "Axis.PackageHost.dll"]

# Runner image for Node.js packages: the same as axis-package-host-dotnet, with Node.js and the Node.js runner that the host
# starts for a `node` package, see docs/reference/package-runners.md#the-runner-protocol. It holds no npm and no Trivy.
FROM package-host-node AS axis-package-host-node
ARG AXIS_VERSION
LABEL org.opencontainers.image.version=$AXIS_VERSION
ENV DOTNET_ENVIRONMENT=Production Extensions__Path=/extensions PackageBuild__Enabled=false
WORKDIR /app
COPY --from=production-build /out/package-host .
COPY sdk/node/ ./sdk/node/
RUN mkdir /extensions
USER $APP_UID
ENTRYPOINT ["dotnet", "Axis.PackageHost.dll"]

# The development package host for Node.js packages, which the root compose.yaml runs for the worker. It is the runtime stage
# package-host-node with the development build of Axis.PackageHost, the Node.js runner and the sample extension packages in
# /extensions. It runs host mode, which listens on every interface of its container, on port 5310. It holds no npm and no Trivy,
# so it does not build packages. It is not a production image, so its name does not start with axis-.
FROM package-host-node AS package-host-node-dev
ENV DOTNET_ENVIRONMENT=Development Extensions__Path=/extensions
WORKDIR /app
COPY --from=build /package-host .
COPY sdk/node/ ./sdk/node/
COPY --from=sample-packages /src/artifacts/extensions /extensions
USER $APP_UID
ENTRYPOINT ["dotnet", "Axis.PackageHost.dll"]

# Runner image for Python packages: the same as axis-package-host-dotnet, with Python 3 and the Python runner and SDK in
# /app/sdk/python, see docs/reference/package-runners.md#package-runners. It holds no pip and no Trivy.
FROM package-host-python AS axis-package-host-python
ARG AXIS_VERSION
LABEL org.opencontainers.image.version=$AXIS_VERSION
ENV DOTNET_ENVIRONMENT=Production Extensions__Path=/extensions PackageBuild__Enabled=false
WORKDIR /app
COPY sdk/python/ ./sdk/python/
COPY --from=production-build /out/package-host .
RUN mkdir /extensions
USER $APP_UID
ENTRYPOINT ["dotnet", "Axis.PackageHost.dll"]

# The Node.js 24 runtime with npm and the Python 3 runtime with pip of the package host image that holds every runtime, on the
# .NET runtime base. It is the runtime stage package-host-node with npm copied from the Node.js image and Python 3 and pip
# added. The image carries npm 11.21.2, because the npm of the Node.js image bundles brace-expansion and undici releases with
# known vulnerabilities. The stage takes no build argument, so its layer is the same for every Axis version. Its name does not
# start with axis-, so it is not a production image.
FROM package-host-node AS package-host-every-runtime
COPY --from=node:24-slim /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && npm install -g npm@11.21.2 \
    && rm -rf /root/.npm \
    && apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-pip \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m pip --version \
    && node --version \
    && npm --version

# Production package host for packages of every language: Axis.PackageHost, the .NET runtime of the base image, Node.js with
# npm, Python 3 with pip, the Node.js runner, the Python runner and SDK, and Trivy. It builds, tests and runs an application's
# packages of every language, and the platform runs it as application-package-host under gVisor, see
# docs/reference/installation.md#images and D177. The operator builds a package of any language with it too, with
# `docker run --rm -v <source>:/source:ro -v <extensions>:/extensions axis-package-host build /source`, see
# docs/reference/extension-packages.md#building-a-package. It needs a writable root file system, because the build writes a
# temporary copy to /tmp and Trivy writes its database to its cache.
FROM package-host-every-runtime AS axis-package-host
ARG AXIS_VERSION
LABEL org.opencontainers.image.version=$AXIS_VERSION
ENV DOTNET_ENVIRONMENT=Production Extensions__Path=/extensions
WORKDIR /app
COPY --from=trivy /trivy /usr/local/bin/trivy
COPY --from=production-build /out/package-host .
COPY sdk/node/ ./sdk/node/
COPY sdk/python/ ./sdk/python/
RUN mkdir /extensions
USER $APP_UID
ENTRYPOINT ["dotnet", "Axis.PackageHost.dll"]

# The jars of the pinned Keycloak image, which Axis's Keycloak provider compiles against, so that it is built for exactly the
# Keycloak that loads it. It is the image that scripts/keycloak-image.test.mjs pins, see docs/development.md#keeping-keycloak-pinned.
FROM quay.io/keycloak/keycloak:26.8.2 AS keycloak-lib

# Compiles Axis's Keycloak provider from deploy/keycloak/provider/ against the Keycloak jars on a JDK image. Keycloak 26 runs on
# Java 21. The provider is described in docs/reference/identity-provider.md#axiss-keycloak-provider.
FROM eclipse-temurin:21-jdk AS keycloak-provider-build
COPY --from=keycloak-lib /opt/keycloak/lib/lib/main/ /keycloak-lib/
WORKDIR /src
COPY deploy/keycloak/provider/ ./
RUN javac --release 21 -cp '/keycloak-lib/*' -d /classes $(find src/main/java -name '*.java') \
    && cp -R src/main/resources/. /classes/ \
    && mkdir /out && jar --create --file /out/axis-keycloak-provider.jar -C /classes .

# Holds only the jar of Axis's Keycloak provider, so that `docker build --target keycloak-provider --output` writes it to a folder.
# scripts/lib/build-keycloak-provider.sh does that.
FROM scratch AS keycloak-provider
COPY --from=keycloak-provider-build /out/ /

FROM mcr.microsoft.com/dotnet/aspnet:10.0
# The runtime image has no HTTP client, and Compose uses curl for the server health check.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app .
COPY --from=build /src/artifacts/extensions /extensions
COPY --from=sample-packages /src/artifacts/extensions /extensions
COPY --from=modules /src/artifacts/modules /modules
COPY samples/ /samples/
COPY --from=templates /src/artifacts/templates /templates
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Axis.Server.dll"]
