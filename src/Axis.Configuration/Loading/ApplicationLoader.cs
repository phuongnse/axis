using System.Globalization;
using System.Text;
using System.Text.Json;
using Axis.Configuration.Diagnostics;
using Axis.Configuration.Releases;
using Axis.Configuration.Resources;

namespace Axis.Configuration.Loading;

/// <summary>
/// Loads an application folder: every <c>*.json</c> file outside <c>packages/</c> is parsed, validated
/// against the schema for its <c>kind</c> and turned into a typed resource. Every file under
/// <c>packages/</c> is read as text and set aside as a package file, see
/// <see cref="ApplicationLoadResult.PackageFiles"/>. Every problem is reported; loading never
/// stops at the first one. A folder that cannot be listed, or has a subfolder that cannot be
/// listed, is reported as <see cref="DiagnosticCodes.UnlistableFolder"/> and nothing in it is
/// loaded, so no file is ever left out silently. Loading does not throw for an unreadable folder.
/// Resources held in memory, such as those stored in a release, go through the same checks.
/// </summary>
public static class ApplicationLoader
{
    public const string ManifestFileName = "application.json";

    /// <summary>The folder at the root of a release that holds the files of its pinned modules, as <c>modules/&lt;id&gt;/</c>.</summary>
    public const string ModulesFolderPrefix = "modules/";

    /// <summary>The folder at the root of an application that holds its own extension packages, as <c>packages/&lt;id&gt;/</c>. No file in it is a resource.</summary>
    public const string PackagesFolderPrefix = "packages/";

    /// <summary>The folder at the root of an application's working folder that holds Studio's saved run inputs, as <c>run-inputs/&lt;package&gt;.json</c>. The loader skips it.</summary>
    public const string RunInputsFolderPrefix = "run-inputs/";

    private static readonly JsonDocumentOptions _documentOptions = new() { AllowDuplicateProperties = false };

    private static readonly UTF8Encoding _strictUtf8 = new(false, true);

    internal static readonly JsonSerializerOptions SerializerOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = false,
        Converters = { new IntegralNumberConverter(), new DataSourceGroupConverter(), new InputMappingConverter(), new RepeatItemsConverter() },
    };

    public static ApplicationLoadResult Load(string folderPath)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(folderPath);

        var files = EnumerateResourceFiles(folderPath);
        if (files is null)
        {
            // The message names no path: diagnostics are shown to application authors.
            return new ApplicationLoadResult(
                null,
                [],
                [],
                [],
                [],
                [],
                [],
                [],
                [],
                [],
                [],
                [],
                [],
                [],
                [new Diagnostic(DiagnosticCodes.UnlistableFolder, "The application folder could not be listed.", File: "", Path: "")],
                new HashSet<string>(StringComparer.OrdinalIgnoreCase),
                new HashSet<string>(StringComparer.OrdinalIgnoreCase),
                new HashSet<string>(StringComparer.OrdinalIgnoreCase),
                new HashSet<string>(StringComparer.OrdinalIgnoreCase),
                new HashSet<string>(StringComparer.OrdinalIgnoreCase),
                new HashSet<string>(StringComparer.OrdinalIgnoreCase),
                new HashSet<string>(StringComparer.Ordinal));
        }

        return Load(files.ConvertAll(file => new ResourceSource(file, () => File.OpenRead(Path.Combine(folderPath, file)))));
    }

    /// <summary>
    /// Loads resources held in memory, such as the stored resources of a release, with the same
    /// checks as a folder. Each path is relative with <c>/</c> separators, as in a folder.
    /// </summary>
    /// <exception cref="ArgumentException">A path appears more than once.</exception>
    public static ApplicationLoadResult Load(IReadOnlyList<ResourceContent> resources)
    {
        ArgumentNullException.ThrowIfNull(resources);

        // A folder cannot hold the same path twice, and neither can a release, so a repeat is a caller error.
        var paths = new HashSet<string>(StringComparer.Ordinal);
        foreach (var resource in resources)
        {
            if (!paths.Add(resource.Path))
            {
                throw new ArgumentException($"The resource path '{resource.Path}' appears more than once.", nameof(resources));
            }
        }

        return Load(resources
            .OrderBy(resource => resource.Path, StringComparer.Ordinal)
            .Select(resource => new ResourceSource(resource.Path, () => new MemoryStream(Encoding.UTF8.GetBytes(resource.Content))))
            .ToList());
    }

    /// <summary>Loads resources in the given order, which is path order.</summary>
    private static ApplicationLoadResult Load(IReadOnlyList<ResourceSource> sources)
    {
        var diagnostics = new List<Diagnostic>();
        ApplicationManifest? application = null;
        var entities = new List<EntityResource>();
        var sites = new List<SiteResource>();
        var pages = new List<PageResource>();
        var texts = new List<TextResource>();
        var seeds = new List<SeedResource>();
        var dataSources = new List<DataSourceResource>();
        var rules = new List<RuleResource>();
        var sequences = new List<SequenceResource>();
        var processes = new List<ProcessResource>();
        var forms = new List<FormResource>();
        var roles = new List<RoleResource>();
        var policies = new List<PolicyResource>();
        var connectors = new List<ConnectorResource>();
        var identityProviders = new List<IdentityProviderResource>();
        var events = new List<EventResource>();
        var endpoints = new List<EndpointResource>();
        var triggers = new List<TriggerResource>();
        var webhooks = new List<WebhookResource>();
        var migrations = new List<MigrationResource>();
        var layers = new List<LayerResource>();
        var scenarios = new List<ScenarioResource>();
        var resources = new List<ResourceContent>();
        var packageFiles = new List<ResourceContent>();
        var manifestFiles = new List<(string File, Guid? ResourceId)>();
        var firstFileById = new Dictionary<string, string>(StringComparer.Ordinal);
        var firstFileByKindAndName = new Dictionary<(string Kind, string Name), string>();
        var unloadedEntityNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var unloadedPageNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var unloadedDataSourceNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var unloadedSequenceNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var unloadedFormNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var unloadedProcessNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var unloadedConnectorNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var unloadedEndpointNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var unloadedIdentityProviderNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var unloadedEventNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        // Role names are lower case only and are matched exactly.
        var unloadedRoleNames = new HashSet<string>(StringComparer.Ordinal);

        // Set when the root application.json is already reported as unreadable or as the wrong kind,
        // so the folder is not also told that its manifest is missing.
        var manifestFileReported = false;

        foreach (var source in sources)
        {
            var file = source.Path;
            if (file.StartsWith(RunInputsFolderPrefix, StringComparison.Ordinal))
            {
                // Studio's saved run inputs, see docs/reference/studio-packages.md#the-authoring-api. They are neither loaded
                // nor added to the release, so no compile, release or content hash holds them. No diagnostic: the folder is reserved.
                continue;
            }

            if (file.StartsWith(ModulesFolderPrefix, StringComparison.Ordinal))
            {
                // Releases keep the files of pinned modules under this folder, so an application file there
                // would be read back as a module copy. It is neither loaded nor added to the release.
                diagnostics.Add(new Diagnostic(
                    DiagnosticCodes.ReservedModulesFolder,
                    $"Releases reserve the folder '{ModulesFolderPrefix}' for the files of pinned modules, so an application file cannot be placed in it.",
                    file,
                    ""));
                continue;
            }

            if (file.StartsWith(PackagesFolderPrefix, StringComparison.Ordinal))
            {
                // An application's own package: its files are text of any kind, so none is parsed as a resource.
                if (ReadPackageFile(source, diagnostics) is { } content)
                {
                    packageFiles.Add(new ResourceContent(file, content));
                }

                continue;
            }

            using var document = Parse(source, diagnostics);
            if (document is null)
            {
                manifestFileReported |= file == ManifestFileName;
                continue;
            }

            var root = document.RootElement;
            var resourceId = ReadResourceId(root);
            var kind = ReadKind(file, root, resourceId, diagnostics);
            if (file == ManifestFileName)
            {
                manifestFileReported |= kind is null || !CheckManifestFileKind(file, kind, resourceId, diagnostics);
            }

            // Only a module holds a contract, so one here is reported and set aside without more checks.
            if (kind == ResourceKinds.Contract)
            {
                diagnostics.Add(new Diagnostic(
                    DiagnosticCodes.ContractOutsideModule,
                    $"Only a module holds a '{ResourceKinds.Contract}' resource. Move the file into a module.",
                    file,
                    "/kind",
                    resourceId));
                continue;
            }

            var schemaValid = false;
            if (kind is not null)
            {
                schemaValid = Validate(file, root, kind, resourceId, diagnostics);
                if (kind == ResourceKinds.Application)
                {
                    manifestFiles.Add((file, resourceId));
                }
            }

            CheckDuplicates(file, root, kind, resourceId, firstFileById, firstFileByKindAndName, diagnostics);

            if (kind == ResourceKinds.Entity && !schemaValid && ReadName(root) is { } unloadedName)
            {
                unloadedEntityNames.Add(unloadedName);
            }

            if (kind == ResourceKinds.Page && !schemaValid && ReadName(root) is { } unloadedPageName)
            {
                unloadedPageNames.Add(unloadedPageName);
            }

            if (kind == ResourceKinds.DataSource && !schemaValid && ReadName(root) is { } unloadedDataSourceName)
            {
                unloadedDataSourceNames.Add(unloadedDataSourceName);
            }

            if (kind == ResourceKinds.Sequence && !schemaValid && ReadName(root) is { } unloadedSequenceName)
            {
                unloadedSequenceNames.Add(unloadedSequenceName);
            }

            if (kind == ResourceKinds.Form && !schemaValid && ReadName(root) is { } unloadedFormName)
            {
                unloadedFormNames.Add(unloadedFormName);
            }

            if (kind == ResourceKinds.Process && !schemaValid && ReadName(root) is { } unloadedProcessName)
            {
                unloadedProcessNames.Add(unloadedProcessName);
            }

            if (kind == ResourceKinds.Role && !schemaValid && ReadName(root) is { } unloadedRoleName)
            {
                unloadedRoleNames.Add(unloadedRoleName);
            }

            if (kind == ResourceKinds.Connector && !schemaValid && ReadName(root) is { } unloadedConnectorName)
            {
                unloadedConnectorNames.Add(unloadedConnectorName);
            }

            if (kind == ResourceKinds.IdentityProvider && !schemaValid && ReadName(root) is { } unloadedIdentityProviderName)
            {
                unloadedIdentityProviderNames.Add(unloadedIdentityProviderName);
            }

            if (kind == ResourceKinds.Event && !schemaValid && ReadName(root) is { } unloadedEventName)
            {
                unloadedEventNames.Add(unloadedEventName);
            }

            if (kind == ResourceKinds.Endpoint && !schemaValid && ReadName(root) is { } unloadedEndpointName)
            {
                unloadedEndpointNames.Add(unloadedEndpointName);
            }

            if (schemaValid)
            {
                // Sources come in path order, so the contents do too. A file that fails
                // validation is already an error, so it never becomes part of a release.
                // Scenarios compile with the application but stay out of the release and its content hash (D32).
                if (kind != ResourceKinds.Scenario)
                {
                    resources.Add(new ResourceContent(file, JsonCanonicalizer.Canonicalize(root)));
                }

                switch (kind)
                {
                    case ResourceKinds.Application when file == ManifestFileName:
                        application = root.Deserialize<ApplicationManifest>(SerializerOptions)! with { File = file };
                        break;
                    case ResourceKinds.Entity:
                        entities.Add(root.Deserialize<EntityResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Site:
                        sites.Add(root.Deserialize<SiteResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Page:
                        pages.Add(root.Deserialize<PageResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Text:
                        texts.Add(root.Deserialize<TextResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Seed:
                        seeds.Add(root.Deserialize<SeedResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.DataSource:
                        dataSources.Add(root.Deserialize<DataSourceResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Rule:
                        rules.Add(root.Deserialize<RuleResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Sequence:
                        sequences.Add(root.Deserialize<SequenceResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Process:
                        processes.Add(root.Deserialize<ProcessResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Form:
                        forms.Add(root.Deserialize<FormResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Role:
                        roles.Add(root.Deserialize<RoleResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Policy:
                        policies.Add(root.Deserialize<PolicyResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Connector:
                        connectors.Add(root.Deserialize<ConnectorResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.IdentityProvider:
                        identityProviders.Add(root.Deserialize<IdentityProviderResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Event:
                        events.Add(root.Deserialize<EventResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Endpoint:
                        endpoints.Add(root.Deserialize<EndpointResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Trigger:
                        triggers.Add(root.Deserialize<TriggerResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Webhook:
                        webhooks.Add(root.Deserialize<WebhookResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Migration:
                        migrations.Add(root.Deserialize<MigrationResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Layer:
                        layers.Add(root.Deserialize<LayerResource>(SerializerOptions)! with { File = file });
                        break;
                    case ResourceKinds.Scenario:
                        scenarios.Add(root.Deserialize<ScenarioResource>(SerializerOptions)! with { File = file });
                        break;
                }
            }
        }

        CheckManifests(manifestFiles, manifestFileReported, diagnostics);

        return new ApplicationLoadResult(
            application,
            entities,
            sites,
            pages,
            texts,
            seeds,
            dataSources,
            rules,
            sequences,
            processes,
            forms,
            roles,
            policies,
            resources,
            DiagnosticOrder.Sort(diagnostics),
            unloadedEntityNames,
            unloadedPageNames,
            unloadedDataSourceNames,
            unloadedSequenceNames,
            unloadedFormNames,
            unloadedProcessNames,
            unloadedRoleNames)
        {
            Connectors = connectors,
            UnloadedConnectorNames = unloadedConnectorNames,
            IdentityProviders = identityProviders,
            UnloadedIdentityProviderNames = unloadedIdentityProviderNames,
            Events = events,
            UnloadedEventNames = unloadedEventNames,
            Endpoints = endpoints,
            UnloadedEndpointNames = unloadedEndpointNames,
            Triggers = triggers,
            Webhooks = webhooks,
            Migrations = migrations,
            Layers = layers,
            Scenarios = scenarios,
            PackageFiles = packageFiles,
        };
    }

    /// <summary>
    /// Lists the <c>*.json</c> files and every file under <c>packages/</c> in path order, or returns null
    /// when the folder or one of its subfolders does not exist or cannot be opened.
    /// </summary>
    private static List<string>? EnumerateResourceFiles(string folderPath)
    {
        // Hidden files and folders (such as .git) are skipped by the default attributes to skip.
        // Inaccessible folders are not: a folder that cannot be listed must fail the load, not
        // silently drop its files.
        var options = new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = false };
        try
        {
            // The enumeration is lazy, so it must run to the end inside the try.
            return Directory.EnumerateFiles(folderPath, "*", options)
                .Select(path => Path.GetRelativePath(folderPath, path).Replace(Path.DirectorySeparatorChar, '/'))
                .Where(path => path.EndsWith(".json", StringComparison.OrdinalIgnoreCase) || path.StartsWith(PackagesFolderPrefix, StringComparison.Ordinal))
                .Order(StringComparer.Ordinal)
                .ToList();
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            // DirectoryNotFoundException is an IOException.
            return null;
        }
    }

    /// <summary>Reads a package file as UTF-8 text, exactly as written. A file that cannot be read or is not UTF-8 is reported and gives null.</summary>
    private static string? ReadPackageFile(ResourceSource source, List<Diagnostic> diagnostics)
    {
        try
        {
            using var stream = source.Open();
            using var memory = new MemoryStream();
            stream.CopyTo(memory);
            return _strictUtf8.GetString(memory.GetBuffer(), 0, (int)memory.Length);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            // The exception message names the absolute path, so it is never passed on.
            diagnostics.Add(new Diagnostic(DiagnosticCodes.UnreadableFile, "The file could not be read.", source.Path, ""));
            return null;
        }
        catch (DecoderFallbackException)
        {
            diagnostics.Add(new Diagnostic(DiagnosticCodes.UnreadableFile, "The file is not UTF-8 text.", source.Path, ""));
            return null;
        }
    }

    private static JsonDocument? Parse(ResourceSource source, List<Diagnostic> diagnostics)
    {
        var file = source.Path;
        try
        {
            using var stream = source.Open();
            return JsonDocument.Parse(stream, _documentOptions);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            diagnostics.Add(new Diagnostic(
                DiagnosticCodes.UnreadableFile,
                // The exception message names the absolute path, so it is never passed on.
                "The file could not be read.",
                file,
                ""));
            return null;
        }
        catch (JsonException exception)
        {
            // Syntax errors carry a zero-based position; a duplicate property does not.
            var message = exception.LineNumber is { } line
                ? $"The file is not valid JSON (line {line + 1}, byte {exception.BytePositionInLine + 1})."
                : DescribeDuplicateProperty(source);
            diagnostics.Add(new Diagnostic(DiagnosticCodes.InvalidJson, message, file, ""));
            return null;
        }
    }

    /// <summary>
    /// Names the first repeated property and where it is, without the exception text, by parsing
    /// the file again with duplicates allowed.
    /// </summary>
    private static string DescribeDuplicateProperty(ResourceSource source)
    {
        try
        {
            using var stream = source.Open();
            using var document = JsonDocument.Parse(stream, new JsonDocumentOptions { AllowDuplicateProperties = true });
            if (FindDuplicateProperty(document.RootElement, "") is { } duplicate)
            {
                var location = duplicate.Pointer.Length == 0 ? "" : $" at {duplicate.Pointer}";
                return $"The file is not valid JSON: property '{duplicate.Name}' appears more than once{location}.";
            }
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException)
        {
            // InvalidOperationException is thrown for a property name that cannot be unescaped.
        }

        return "The file is not valid JSON: a property appears more than once.";
    }

    /// <summary>Finds the first repeated property name in document order, with the pointer of its object.</summary>
    private static (string Name, string Pointer)? FindDuplicateProperty(JsonElement element, string pointer)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                var names = new HashSet<string>(StringComparer.Ordinal);
                foreach (var property in element.EnumerateObject())
                {
                    if (!names.Add(property.Name))
                    {
                        return (property.Name, pointer);
                    }

                    var escaped = property.Name.Replace("~", "~0", StringComparison.Ordinal).Replace("/", "~1", StringComparison.Ordinal);
                    if (FindDuplicateProperty(property.Value, $"{pointer}/{escaped}") is { } duplicate)
                    {
                        return duplicate;
                    }
                }

                break;
            case JsonValueKind.Array:
                var index = 0;
                foreach (var item in element.EnumerateArray())
                {
                    if (FindDuplicateProperty(item, string.Create(CultureInfo.InvariantCulture, $"{pointer}/{index++}")) is { } duplicate)
                    {
                        return duplicate;
                    }
                }

                break;
        }

        return null;
    }

    private static Guid? ReadResourceId(JsonElement root) =>
        root.ValueKind == JsonValueKind.Object
        && root.TryGetProperty("id", out var id)
        && id.ValueKind == JsonValueKind.String
        && Guid.TryParse(id.GetString(), out var value)
            ? value
            : null;

    private static string? ReadName(JsonElement root) =>
        root.ValueKind == JsonValueKind.Object
        && root.TryGetProperty("name", out var name)
        && name.ValueKind == JsonValueKind.String
            ? name.GetString()
            : null;

    private static string? ReadKind(string file, JsonElement root, Guid? resourceId, List<Diagnostic> diagnostics)
    {
        if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("kind", out var kindElement))
        {
            diagnostics.Add(new Diagnostic(
                DiagnosticCodes.MissingKind,
                "A resource must be a JSON object with a 'kind' property.",
                file,
                "",
                resourceId));
            return null;
        }

        if (kindElement.ValueKind != JsonValueKind.String)
        {
            diagnostics.Add(new Diagnostic(
                DiagnosticCodes.MissingKind,
                "The 'kind' property must be a string.",
                file,
                "/kind",
                resourceId));
            return null;
        }

        var kind = kindElement.GetString()!;
        if (!ResourceSchemas.TryGet(kind, out _))
        {
            diagnostics.Add(new Diagnostic(
                DiagnosticCodes.UnknownKind,
                $"Unknown resource kind '{kind}'. Expected '{ResourceKinds.Application}', '{ResourceKinds.Entity}', '{ResourceKinds.Site}', '{ResourceKinds.Page}', '{ResourceKinds.Text}', '{ResourceKinds.Seed}', '{ResourceKinds.DataSource}', '{ResourceKinds.Rule}', '{ResourceKinds.Sequence}', '{ResourceKinds.Process}', '{ResourceKinds.Form}', '{ResourceKinds.Role}', '{ResourceKinds.Policy}', '{ResourceKinds.Connector}', '{ResourceKinds.IdentityProvider}', '{ResourceKinds.Event}', '{ResourceKinds.Endpoint}', '{ResourceKinds.Migration}', '{ResourceKinds.Scenario}', '{ResourceKinds.Trigger}', '{ResourceKinds.Layer}' or '{ResourceKinds.Webhook}'.",
                file,
                "/kind",
                resourceId));
            return null;
        }

        return kind;
    }

    private static bool CheckManifestFileKind(string file, string kind, Guid? resourceId, List<Diagnostic> diagnostics)
    {
        if (kind == ResourceKinds.Application)
        {
            return true;
        }

        diagnostics.Add(new Diagnostic(
            DiagnosticCodes.MisplacedManifest,
            $"'{ManifestFileName}' at the folder root is reserved for the '{ResourceKinds.Application}' manifest, but its kind is '{kind}'.",
            file,
            "/kind",
            resourceId));
        return false;
    }

    private static bool Validate(string file, JsonElement root, string kind, Guid? resourceId, List<Diagnostic> diagnostics)
    {
        ResourceSchemas.TryGet(kind, out var schema);
        var valid = SchemaDiagnostics.Validate(schema, root, DiagnosticCodes.SchemaViolation, file, resourceId, diagnostics);
        return valid && (kind != ResourceKinds.Scenario || CheckScenarioNow(file, root, resourceId, diagnostics));
    }

    /// <summary>
    /// Checks that the <c>now</c> of a scenario is a real moment. The schema pattern limits each part's
    /// range, and this rejects a date the calendar does not have, such as 30 February.
    /// </summary>
    private static bool CheckScenarioNow(string file, JsonElement root, Guid? resourceId, List<Diagnostic> diagnostics)
    {
        if (root.TryGetProperty("now", out var now)
            && now.GetString() is { } text
            && !DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
        {
            diagnostics.Add(new Diagnostic(
                DiagnosticCodes.SchemaViolation,
                $"The value '{text}' is not a real date and time. Use an RFC 3339 timestamp such as 2026-03-01T09:00:00Z.",
                file,
                "/now",
                resourceId));
            return false;
        }

        return true;
    }

    private static void CheckDuplicates(
        string file,
        JsonElement root,
        string? kind,
        Guid? resourceId,
        Dictionary<string, string> firstFileById,
        Dictionary<(string Kind, string Name), string> firstFileByKindAndName,
        List<Diagnostic> diagnostics)
    {
        if (root.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        // Ids are compared as UUIDs when they parse, so letter case does not hide a duplicate.
        if (root.TryGetProperty("id", out var idElement) && idElement.ValueKind == JsonValueKind.String)
        {
            var id = resourceId?.ToString("D") ?? idElement.GetString()!;
            if (!firstFileById.TryAdd(id, file))
            {
                diagnostics.Add(new Diagnostic(
                    DiagnosticCodes.DuplicateId,
                    $"The id '{idElement.GetString()}' is already used by '{firstFileById[id]}'.",
                    file,
                    "/id",
                    resourceId));
            }
        }

        // Names are unique per kind, ignoring letter case.
        if (kind is not null && root.TryGetProperty("name", out var nameElement) && nameElement.ValueKind == JsonValueKind.String)
        {
            var name = nameElement.GetString()!;
            var key = (kind, name.ToUpperInvariant());
            if (!firstFileByKindAndName.TryAdd(key, file))
            {
                diagnostics.Add(new Diagnostic(
                    DiagnosticCodes.DuplicateName,
                    $"The {kind} name '{name}' is already used by '{firstFileByKindAndName[key]}'.",
                    file,
                    "/name",
                    resourceId));
            }
        }
    }

    private static void CheckManifests(
        List<(string File, Guid? ResourceId)> manifestFiles,
        bool manifestFileReported,
        List<Diagnostic> diagnostics)
    {
        // Only the root application.json is the manifest. Another application resource is extra when
        // that file exists, and misplaced when it does not.
        var hasManifest = manifestFiles.Exists(manifest => manifest.File == ManifestFileName);
        if (!hasManifest && !manifestFileReported && manifestFiles.Count == 0)
        {
            diagnostics.Add(new Diagnostic(
                DiagnosticCodes.ManifestMissing,
                $"The application folder has no '{ResourceKinds.Application}' manifest. Add '{ManifestFileName}' at the folder root.",
                ManifestFileName,
                ""));
            return;
        }

        foreach (var (file, resourceId) in manifestFiles.Where(manifest => manifest.File != ManifestFileName))
        {
            diagnostics.Add(hasManifest
                ? new Diagnostic(
                    DiagnosticCodes.MultipleManifests,
                    $"Only one '{ResourceKinds.Application}' manifest is allowed; '{ManifestFileName}' is already the manifest.",
                    file,
                    "/kind",
                    resourceId)
                : new Diagnostic(
                    DiagnosticCodes.MisplacedManifest,
                    $"The '{ResourceKinds.Application}' manifest must be '{ManifestFileName}' at the folder root, not '{file}'.",
                    file,
                    "/kind",
                    resourceId));
        }
    }

    /// <summary>One resource to load: its relative path and a way to open its bytes.</summary>
    private sealed record ResourceSource(string Path, Func<Stream> Open);
}
