{{/*
The image of a host. Call with a dict of "root" (the root context) and "repository".
The tag defaults to the chart's appVersion.
*/}}
{{- define "axis.image" -}}
{{- $registry := .root.Values.image.registry | trimSuffix "/" -}}
{{- $tag := .root.Values.image.tag | default .root.Chart.AppVersion -}}
{{- if $registry -}}
{{ $registry }}/{{ .repository }}:{{ $tag }}
{{- else -}}
{{ .repository }}:{{ $tag }}
{{- end -}}
{{- end }}

{{/*
The package hosts, one for each package runner: the runtime and the name that errors use. See
docs/reference/package-runners.md#package-runners. Call with the root context and read it with fromYaml.
*/}}
{{- define "axis.packageHostRuntimes" -}}
dotnet: "C#"
node: "Node.js"
python: "Python"
{{- end }}

{{/*
The package host objects the chart renders: the name of each, the path of its values and the name that errors use.
It lists the host of each runtime and, when applicationPackageHost.enabled is set, the application package host, which
runs under gVisor, see docs/reference/package-runners.md#an-applications-packages. Call with the root context and
read it with fromYaml. The application package host also takes calls from the publisher, which its publisher key marks.
*/}}
{{- define "axis.packageHosts" -}}
{{- range $runtime, $label := include "axis.packageHostRuntimes" . | fromYaml }}
package-host-{{ $runtime }}:
  values: packageHost.{{ $runtime }}
  label: {{ printf "the %s package host" $label | quote }}
{{- end }}
{{- if .Values.applicationPackageHost.enabled }}
application-package-host:
  values: applicationPackageHost
  label: "the application package host"
  sandbox: true
  publisher: true
{{- end }}
{{- end }}

{{/*
The environment entry that points a caller at the application package host, which runs under gVisor, see
docs/reference/package-runners.md#an-applications-packages. It renders nothing while applicationPackageHost.enabled is
off. It sets no Extensions__ApplicationPackages. Call with the root context.
*/}}
{{- define "axis.applicationRunnerEnv" -}}
{{- if .Values.applicationPackageHost.enabled }}
- name: Extensions__Runners__Application
  value: {{ printf "%s-application-package-host:5310" .Release.Name | quote }}
{{- end }}
{{- end }}

{{/* Labels of every object. Call with the root context. */}}
{{- define "axis.labels" -}}
app.kubernetes.io/name: axis
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/* Labels that select the pods of one component. Call with a dict of "root" and "component". */}}
{{- define "axis.selectorLabels" -}}
app.kubernetes.io/name: axis
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end }}

{{/* The pod security context. The images run as a non-root user. */}}
{{- define "axis.podSecurityContext" -}}
runAsNonRoot: true
seccompProfile:
  type: RuntimeDefault
{{- end }}

{{/* The container security context. The images work with a read-only root file system. */}}
{{- define "axis.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop:
    - ALL
{{- end }}

{{/*
The volume of /run/secrets. It projects the Kubernetes Secret keys of the named entries of
.Values.secrets into files named after the setting, as the images read them. Call with a
dict of "root" and "entries", the list of entry names the host needs.
*/}}
{{- define "axis.secretsVolume" -}}
{{- $files := dict "platformConnection" "ConnectionStrings__Platform" "platformSchemaConnection" "ConnectionStrings__PlatformSchema" "platformSecretKey" "Platform__SecretKey" "adminConnection" "Admin__ConnectionString" "scenarioServerConnection" "Scenarios__ServerConnectionString" "identityDatabaseUrl" "KC_DB_URL" "identityDatabaseUsername" "KC_DB_USERNAME" "identityDatabasePassword" "KC_DB_PASSWORD" "identityAdminClientSecret" "IdentityProvider__AdminClientSecret" "backupStorageAccessKeyId" "Cell__BackupStorage__AccessKeyId" "backupStorageSecretAccessKey" "Cell__BackupStorage__SecretAccessKey" "identityCredentialsConnection" "IdentityProvider__DatabaseConnectionString" -}}
{{- $descriptions := dict "platformConnection" "the Kubernetes Secret that holds the platform connection string" "platformSchemaConnection" "the Kubernetes Secret that holds the platform schema connection string" "platformSecretKey" "the Kubernetes Secret that holds the installation key" "adminConnection" "the Kubernetes Secret that holds the admin connection string" "scenarioServerConnection" "the Kubernetes Secret that holds the scenario connection string" "identityDatabaseUrl" "the Kubernetes Secret that holds the JDBC URL of the identity provider's database" "identityDatabaseUsername" "the Kubernetes Secret that holds the identity provider's database user name" "identityDatabasePassword" "the Kubernetes Secret that holds the identity provider's database password" "identityAdminClientSecret" "the Kubernetes Secret that holds the axis-admin client secret" "backupStorageAccessKeyId" "the Kubernetes Secret that holds the access key id of the backup storage" "backupStorageSecretAccessKey" "the Kubernetes Secret that holds the secret access key of the backup storage" "identityCredentialsConnection" "the Kubernetes Secret that holds the connection of the read-only role of the identity provider's database" -}}
name: secrets
projected:
  # Readable by the non-root user of the image.
  defaultMode: 292
  sources:
    {{- range $entry := .entries }}
    {{- $reference := index $.root.Values.secrets $entry }}
    {{- $file := index $files $entry }}
    - secret:
        name: {{ required (printf "secrets.%s.name is required: %s (%s)" $entry (index $descriptions $entry) $file) $reference.name | quote }}
        items:
          - key: {{ $reference.key | default $file | quote }}
            path: {{ $file }}
    {{- end }}
{{- end }}

{{/* The mount of /run/secrets, read-only. */}}
{{- define "axis.secretsVolumeMount" -}}
name: secrets
mountPath: /run/secrets
readOnly: true
{{- end }}

{{/* The volumes of /tmp and, when set, the extension packages. Call with the root context. */}}
{{- define "axis.tmpAndExtensionsVolumes" -}}
- name: tmp
  emptyDir: {}
{{- with .Values.extensions.volume }}
- name: extensions
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end }}

{{/* The mounts of /tmp and, when set, the extension packages, read-only. Call with the root context. */}}
{{- define "axis.tmpAndExtensionsVolumeMounts" -}}
- name: tmp
  mountPath: /tmp
{{- if .Values.extensions.volume }}
- name: extensions
  mountPath: /extensions
  readOnly: true
{{- end }}
{{- end }}

{{/* The volumes of /tmp, extension packages and modules. Call with a dict of "root" and "entries". */}}
{{- define "axis.volumes" -}}
- {{ include "axis.secretsVolume" (dict "root" .root "entries" .entries) | nindent 2 | trim }}
{{ include "axis.tmpAndExtensionsVolumes" .root }}
{{- with .root.Values.modules.volume }}
- name: modules
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end }}

{{/* The volume mounts of a host. Call with the root context. */}}
{{- define "axis.volumeMounts" -}}
- {{ include "axis.secretsVolumeMount" . | nindent 2 | trim }}
{{ include "axis.tmpAndExtensionsVolumeMounts" . }}
{{- if .Values.modules.volume }}
- name: modules
  mountPath: /modules
  readOnly: true
{{- end }}
{{- end }}

{{/* The tenancy settings of every host that reads the tenant directory. Call with the root context. */}}
{{- define "axis.tenancyEnv" -}}
- name: Tenancy__Source
  value: directory
{{- with .Values.tenancy.refreshInterval }}
- name: Tenancy__RefreshInterval
  value: {{ . | quote }}
{{- end }}
{{- end }}

{{/*
The settings of the key service of every host that reads the installation key. Renders nothing without
keyService.kind. Call with the root context or a dict that holds the Values.
*/}}
{{- define "axis.keyServiceEnv" -}}
{{- with .Values.keyService.kind -}}
- name: KeyService__Kind
  value: {{ . | quote }}
- name: KeyService__KeyId
  value: {{ required "keyService.keyId is required with keyService.kind: the AWS KMS key that unwraps the installation key" $.Values.keyService.keyId | quote }}
{{- end -}}
{{- end }}

{{/* The environment settings that server and worker share. Call with the root context. */}}
{{- define "axis.hostEnv" -}}
{{ include "axis.tenancyEnv" . }}
{{- with include "axis.keyServiceEnv" . }}
{{ . }}
{{- end }}
- name: Extensions__Path
  value: /extensions
- name: Modules__Path
  value: /modules
{{- with .Values.cell.id }}
- name: Cell__Id
  value: {{ . | quote }}
{{- end }}
{{- with .Values.cell.region }}
- name: Cell__Region
  value: {{ . | quote }}
{{- end }}
{{- with .Values.cell.tenantDomain }}
- name: Cell__TenantDomain
  value: {{ . | quote }}
{{- end }}
{{- with .Values.cell.internalDomain }}
- name: Cell__InternalDomain
  value: {{ . | quote }}
{{- end }}
{{- with .Values.cell.tenantCap }}
- name: Cell__TenantCap
  value: {{ . | quote }}
{{- end }}
{{- with .Values.cell.consoleHost }}
- name: Cell__ConsoleHost
  value: {{ . | quote }}
{{- end }}
{{- with .Values.cell.internalUrl }}
- name: Cell__InternalUrl
  value: {{ . | quote }}
{{- end }}
{{- with .Values.cell.operatorRealm }}
- name: Cell__OperatorRealm
  value: {{ . | quote }}
{{- end }}
{{- with .Values.cell.operatorRole }}
- name: Cell__OperatorRole
  value: {{ . | quote }}
{{- end }}
{{- with .Values.cell.backupKeyFile }}
- name: Cell__BackupKeyFile
  value: {{ . | quote }}
{{- end }}
{{- range $i, $network := .Values.cell.consoleAllowedNetworks }}
- name: Cell__ConsoleAllowedNetworks__{{ $i }}
  value: {{ $network | quote }}
{{- end }}
{{- end }}

{{/*
The settings that send the runtime connections to PgBouncer. Server and worker only: the publisher
connects to PostgreSQL directly. Renders nothing when PgBouncer is off. Call with the root context.
*/}}
{{- define "axis.pgbouncerEnv" -}}
{{- if .Values.cell.pgbouncer.enabled -}}
- name: Cell__RuntimeDatabaseHost
  value: {{ printf "%s-pgbouncer" .Release.Name | quote }}
- name: Cell__RuntimeDatabasePort
  value: "6432"
{{- end }}
{{- end }}

{{/*
The Studio paths of the server and the publisher, on the volume that both mount at /studio. The write lock is keyed by the full
path, so the two must see the same one. In a cell it is the applications path, and the folders are the listed ones.
Call with the root context.
*/}}
{{- define "axis.studioEnv" -}}
{{- if .Values.cell.id }}
- name: Studio__ApplicationsPath
  value: /studio
{{- end }}
{{- range $i, $folder := .Values.studio.folders }}
- name: Studio__Folders__{{ $i }}
  value: {{ printf "/studio/%s" $folder | quote }}
{{- end }}
{{- end }}

{{/* The probes of a host. Call with the name of the container port. A port named https is probed over HTTPS. */}}
{{- define "axis.probes" -}}
startupProbe:
  httpGet:
    path: /health/live
    port: {{ . }}
    {{- if eq . "https" }}
    scheme: HTTPS
    {{- end }}
  periodSeconds: 5
  failureThreshold: 30
livenessProbe:
  httpGet:
    path: /health/live
    port: {{ . }}
    {{- if eq . "https" }}
    scheme: HTTPS
    {{- end }}
  periodSeconds: 10
readinessProbe:
  httpGet:
    path: /health/ready
    port: {{ . }}
    {{- if eq . "https" }}
    scheme: HTTPS
    {{- end }}
  periodSeconds: 10
{{- end }}

{{/*
NexKit's engine as a container of the pod of the agent host and of the server, which D171 runs authoring requests on. Both pods render it
from this template and take its image from agent.engine.image, so an install gets one engine version. It shares only the pod's loopback
with the host: it listens on 127.0.0.1, so no Service or other pod reaches it, and it mounts no secret, gets no env entry and has its own
/tmp, the volume engine-tmp, which the pod declares. The command replaces the image's entrypoint, which listens on all interfaces. The image
runs as the user 65534. See docs/reference/installation-in-the-cloud.md#in-the-cloud.
*/}}
{{- define "axis.engineContainer" -}}
- name: engine
  image: {{ .Values.agent.engine.image | quote }}
  imagePullPolicy: {{ .Values.image.pullPolicy }}
  command:
    - python
    - /opt/nexkit/cli/nexkit-engine
    - serve
    - --host
    - 127.0.0.1
    - --port
    - "8080"
  securityContext:
    {{- include "axis.containerSecurityContext" . | nindent 4 }}
  volumeMounts:
    - name: engine-tmp
      mountPath: /tmp
{{- end }}
