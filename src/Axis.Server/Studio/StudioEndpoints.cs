using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Configuration.Compilation;
using Axis.Configuration.Diagnostics;
using Axis.Configuration.Loading;
using Axis.Configuration.Modules;
using Axis.Configuration.Packages;
using Axis.Configuration.Releases;
using Axis.Configuration.Resources;
using Axis.Core.Tenancy;
using Axis.Data.Profiles;
using Axis.Hosting.Problems;
using Axis.Server.Http;
using Axis.Server.Tenancy;
using Axis.Server.Users;
using Axis.Studio;
using Axis.Tenancy;
using Json.Patch;
using Microsoft.Net.Http.Headers;

namespace Axis.Server.Studio;

/// <summary>
/// The authoring API, for an author who edits the application folders in
/// <c>Studio:Folders</c>. <c>GET /api/studio/apps</c> lists the application names of those folders, as
/// <c>{ items: [{ name }] }</c> in folder order. A folder without a readable manifest name is left out,
/// and a name repeated ignoring letter case appears once. It checks the session (401) and the author role
/// (403) like the routes below. <c>GET /api/studio/apps/{application}/resources</c> lists every resource of
/// the folder, sorted by file, each with its <c>id</c>, <c>kind</c>, <c>name</c>, <c>file</c>, <c>version</c> and
/// <c>usedBy</c> count. <c>GET /api/studio/apps/{application}/resources/{id}</c> returns one resource with its
/// JSON <c>content</c>, and its <c>version</c> as a quoted <c>ETag</c>. The version is the SHA-256 of the
/// file's bytes. A request is checked in order: session (401), author role with Studio on (403),
/// application (404), then resource (404). The problem titles never contain text from the request.
/// Only real <c>*.json</c> files inside a listed folder are reachable.
/// <c>GET /api/studio/apps/{application}/diagnostics</c> compiles the folder in memory against the installed
/// extension packages and modules and answers every compile diagnostic. It touches no database and activates nothing.
/// <c>GET /api/studio/apps/{application}/names</c> answers every name the application defines, module names
/// included, from the same compile. It touches no database and answers even when the folder has errors.
/// <c>GET /api/studio/apps/{application}/policy-matrix</c> answers what each role may do on each root entity, data
/// source, process and endpoint, from the same compile, and answers even when the folder has errors.
/// <c>GET /api/studio/apps/{application}/modules/{module}/resources/{id}</c> answers one file of the module version the
/// application pins, the highest installed version in its range, in the shape of a resource read, with <c>file</c> as
/// <c>modules/&lt;module&gt;/&lt;path&gt;</c> and no <c>ETag</c>. Its <c>content</c> has the application's layer applied, and it adds
/// <c>layer</c> (<c>{ id, file, version }</c> or null), <c>marks</c> and <c>removed</c>, see <see cref="StudioModuleLayers"/>. It answers 404 for an unknown application, a module the
/// application does not pin and an unknown resource, and never answers <c>module.json</c>. The page metadata route of
/// <see cref="StudioPageMetadataEndpoints"/> finds a module page with the same lookup.
/// <c>PUT /api/studio/apps/{application}/modules/{module}/resources/{id}</c> takes the edited module resource whole and
/// writes the application's customization layer for it with only what differs from the pinned module version, or deletes
/// the layer when nothing differs. It answers <c>{ file, version, diagnostics }</c>, with <c>file</c> and <c>version</c> null
/// when no layer is left. After the lookup above it answers 428 without <c>If-Match</c> or <c>If-None-Match</c>, 400 for both,
/// 415 for another content type, 400 for a body that is not an object, a module scenario, an ambiguous name, an edit that
/// cannot be a layer and a contract edit beyond added states and transitions, 409 for a stale version and 503 when the
/// write lock cannot be taken.
/// <c>POST /api/studio/apps/{application}/modules/{module}/resources/{id}/reset</c> takes <c>{ list, key }</c> and puts one
/// element of the module resource back as the module has it, or drops it when the layer added it, and rewrites the layer as
/// the difference that is left. It needs <c>If-Match</c> with the layer's version and answers like the save. After the lookup
/// above it answers 428 without <c>If-Match</c>, 415 for another content type, 400 for a body that is not exactly two string
/// properties <c>list</c> and <c>key</c>, a module scenario and an ambiguous name, 409 for a stale version or no layer, 400 for
/// a layer that removes the whole resource or that cannot be read back, 404 for a list or key that names no element and 503 when
/// the write lock cannot be taken. "Reset all" is the delete of the layer resource below.
/// <c>GET /api/studio/apps/{application}/resources/{id}/references</c> answers <c>{ uses, usedBy }</c> from the same
/// compile's reference index, and <c>GET /api/studio/apps/{application}/texts/{key}/references</c> answers
/// <c>{ usedBy }</c>. A text key that nothing defines or uses answers 404.
/// <c>PATCH /api/studio/apps/{application}/resources/{id}</c> applies an RFC 6902 JSON Patch to one file
/// when <c>If-Match</c> holds the file's current version, and answers <c>{ version, diagnostics }</c>.
/// After the checks above it answers 428 without <c>If-Match</c>, 415 for another content type, 400 for a
/// bad patch or a patch that changes <c>id</c> or <c>kind</c>, and 409 for a stale version. A schema or
/// compile error never blocks the save.
/// <c>POST /api/studio/apps/{application}/resources</c> writes a new resource from its JSON body into its
/// kind's folder and answers 201 with <c>{ id, kind, name, file, version, diagnostics }</c>. After the checks
/// above it answers 415 for a content type other than <c>application/json</c>, 400 for a body that is not
/// a resource or whose <c>id</c>, <c>kind</c> or <c>name</c> cannot form a safe file name, and 409 when the
/// <c>id</c> or the file exists. <c>DELETE /api/studio/apps/{application}/resources/{id}</c> removes one
/// file when <c>If-Match</c> holds its current version and answers <c>{ diagnostics }</c>. It answers 428
/// without <c>If-Match</c>, 409 for a stale version and 400 for the manifest.
/// <c>PUT /api/studio/apps/{application}/texts/{key}</c> sets one text key in every locale's text resource from
/// <c>{ texts: { &lt;locale&gt;: &lt;text&gt; } }</c> and answers <c>{ resources: [{ id, locale, version }], diagnostics }</c>.
/// After the checks above it answers 415 for a content type other than <c>application/json</c>, 400 for a body that
/// does not name exactly the folder's locales with string texts, 409 for a text resource whose <c>texts</c> is not an
/// object and 503 when the write lock cannot be taken. It takes no <c>If-Match</c>.
/// <c>POST /api/studio/apps/{application}/changes</c> applies 1 to 20 creates and patches in one call under one write
/// lock, checks every change before it writes any, and answers <c>{ items: [{ id, version }], diagnostics }</c>.
/// The read routes above build their answers in <see cref="ListResources"/>, <see cref="ReadResource"/> and
/// <see cref="ReadModuleResource"/>, which the read tools of the MCP server also call, so a tool and its route answer alike.
/// The routes that validate and publish are in <see cref="StudioPublishEndpoints"/>, the revision list, diff and undo are in
/// <see cref="StudioRevisionEndpoints"/>, and the expression check is in
/// <see cref="StudioExpressionEndpoints"/>, the template list is in <see cref="StudioTemplateEndpoints"/>, and the package file routes are in
/// <see cref="StudioPackageFileEndpoints"/>.
/// In a cell, the create, patch, <c>changes</c>, module resource save, module resource reset, text write and package file save routes check the tenant's storage
/// quota (403 <c>quota-exceeded</c>) right after the session, and a delete, a package file delete included, never does, see
/// <c>docs/reference/tenant-quotas.md#refusals</c>.
/// <c>GET /api/studio/apps/{application}/releases</c> answers the application's release history in this tenant,
/// newest first, as <c>{ active, folderContentHash, changes, partChanges, items }</c>. <c>active</c> is the active release or null, and
/// <c>folderContentHash</c> is the content hash the folder compiles to now, or null when it has errors. <c>changes</c>
/// lists the files that differ from the active release, see <see cref="StudioReleaseChanges"/>, and is null when nothing
/// is active. <c>partChanges</c> lists the modules and packages that differ from it, compared as the release route does, see
/// <see cref="StudioReleaseEndpoints"/>, and is null when nothing is active. Each item has
/// <c>offStandard</c> and <c>relaxed: [{ module, point, reason, moduleTitle, part, entityTitles, titles }]</c>, read from the
/// <c>application.json</c> stored with that release, with the words that <see cref="StudioRelaxedWords"/> reads from its module
/// copies. It reads the tenant database and changes nothing. It takes no list parameters: the band, Publishing and the release
/// page read the whole history from it, and the Releases table pages <c>GET /api/studio/apps/{application}/release-list</c> instead.
/// <c>GET /api/studio/apps/{application}/releases/{number}</c> and the release list are in <see cref="StudioReleaseEndpoints"/>.
/// <c>GET /api/studio/apps/{application}/kinds/{kind}/resources</c>, the page of a kind's list, is in <see cref="StudioKindListEndpoints"/>.
/// </summary>
internal static class StudioEndpoints
{
    public static void MapStudioEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/studio/apps", AppsAsync);
        endpoints.MapGet("/api/studio/apps/{application}/resources", ListAsync);
        endpoints.MapGet("/api/studio/apps/{application}/resources/{id}", GetAsync);
        endpoints.MapGet("/api/studio/apps/{application}/modules/{module}/resources/{id}", ModuleResourceAsync);
        endpoints.MapPut("/api/studio/apps/{application}/modules/{module}/resources/{id}", ModuleResourceSaveAsync).WithStorageQuota();
        endpoints.MapPost("/api/studio/apps/{application}/modules/{module}/resources/{id}/reset", ModuleResourceResetAsync).WithStorageQuota();
        endpoints.MapPost("/api/studio/apps/{application}/resources", CreateAsync).WithStorageQuota();
        endpoints.MapPost("/api/studio/apps/{application}/changes", ChangesAsync).WithStorageQuota();
        endpoints.MapGet("/api/studio/apps/{application}/diagnostics", DiagnosticsAsync);
        endpoints.MapGet("/api/studio/apps/{application}/names", NamesAsync);
        endpoints.MapGet("/api/studio/apps/{application}/policy-matrix", PolicyMatrixAsync);
        endpoints.MapGet("/api/studio/apps/{application}/releases", ReleasesAsync);
        endpoints.MapGet("/api/studio/apps/{application}/resources/{id}/references", ResourceReferencesAsync);
        endpoints.MapGet("/api/studio/apps/{application}/texts/{key}/references", TextReferencesAsync);
        endpoints.MapPatch("/api/studio/apps/{application}/resources/{id}", PatchAsync).WithStorageQuota();
        endpoints.MapDelete("/api/studio/apps/{application}/resources/{id}", DeleteAsync);
        endpoints.MapPut("/api/studio/apps/{application}/texts/{key}", TextWriteAsync).WithStorageQuota();
        endpoints.MapStudioPublishEndpoints();
        endpoints.MapStudioAuthoringRequestEndpoints();
        endpoints.MapStudioRevisionEndpoints();
        endpoints.MapStudioReleaseEndpoints();
        endpoints.MapStudioExpressionEndpoints();
        endpoints.MapStudioPageMetadataEndpoints();
        endpoints.MapStudioTemplateEndpoints();
        endpoints.MapStudioCatalogEndpoints();
        endpoints.MapStudioApplicationEndpoints();
        endpoints.MapStudioSettingsEndpoints();
        endpoints.MapStudioActivityEndpoints();
        endpoints.MapStudioKindListEndpoints();
        endpoints.MapStudioPackageFileEndpoints();
        endpoints.MapStudioRunInputEndpoints();
    }

    private static async Task<IResult> AppsAsync(HttpContext httpContext, StudioOptions options)
    {
        if (await RefuseAsync(httpContext, options) is { } refusal)
        {
            return refusal;
        }

        return Results.Ok(ListApplications(ForRequest(httpContext, options)));
    }

    /// <summary>The applications in the Studio folders of <paramref name="options"/>, which <c>GET /api/studio/apps</c> and the MCP tool <c>list_applications</c> both answer.</summary>
    internal static StudioApplicationListResponse ListApplications(StudioOptions options) =>
        new([.. StudioFolder.ApplicationFolders(options)
            .Select(application =>
            {
                var (titles, descriptions) = StudioApplicationTexts.Read(application.Folder);
                return new StudioApplicationItem(application.Name, StudioFolder.ReadManifest(application.Folder)?.Id, titles, descriptions);
            })]);

    private static async Task<IResult> ListAsync(
        string application,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        return Results.Ok(ListResources(StudioFolder.List(folder), StudioReferences.Compile(folder, packages, modules)));
    }

    /// <summary>
    /// The resource list of <paramref name="files"/> with the <c>usedBy</c> counts of <paramref name="references"/>, which
    /// <c>GET .../resources</c> and the MCP tool <c>list_resources</c> both answer.
    /// </summary>
    internal static StudioResourceListResponse ListResources(IReadOnlyList<StudioFile> files, ReferenceIndex references)
    {
        var usedBy = references.Edges
            .Select(edge => edge.To)
            .OfType<ResourceNode>()
            .GroupBy(node => node.Id)
            .ToDictionary(group => group.Key, group => group.Count());
        var titles = StudioResourceTitles.Read(files);
        var items = files
            .Select(file => new StudioResourceItem(
                file.Id.ToString("D"),
                file.Kind,
                file.Name,
                file.File,
                file.Version,
                usedBy.GetValueOrDefault(file.Id),
                titles[file.Id].Titles,
                titles[file.Id].Descriptions,
                titles[file.Id].Locale))
            .ToList();
        return new StudioResourceListResponse(items);
    }

    private static async Task<IResult> ResourceReferencesAsync(
        string application,
        string id,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        if (FindResource(folder, id) is not { } found)
        {
            return NotFound(NoResource);
        }

        var edges = StudioReferences.Compile(folder, packages, modules).Edges;
        return Results.Ok(new StudioReferencesResponse(
            StudioReferences.Uses(edges.Where(edge => edge.From.Id == found.Id)),
            StudioReferences.UsedBy(edges.Where(edge => edge.To is ResourceNode target && target.Id == found.Id))));
    }

    private static async Task<IResult> TextReferencesAsync(
        string application,
        string key,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        var usedBy = StudioReferences.Compile(folder, packages, modules).UsedBy(new TextKeyNode(key));
        if (usedBy.Count == 0)
        {
            return NotFound(NoTextKey);
        }

        return Results.Ok(new StudioTextReferencesResponse(StudioReferences.UsedBy(usedBy)));
    }

    private static async Task<IResult> GetAsync(string application, string id, HttpContext httpContext, StudioOptions options)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        if (FindResource(folder, id) is not { } found)
        {
            return NotFound(NoResource);
        }

        httpContext.Response.Headers.ETag = $"\"{found.Version}\"";
        return Results.Ok(ReadResource(found));
    }

    /// <summary>The answer to a resource read for <paramref name="found"/>, which <c>GET .../resources/{id}</c> and the MCP tool <c>read_resource</c> both give.</summary>
    internal static StudioResourceResponse ReadResource(StudioFile found)
    {
        using var content = JsonDocument.Parse(found.Bytes);
        return new StudioResourceResponse(
            found.Id.ToString("D"), found.Kind, found.Name, found.File, found.Version, content.RootElement.Clone());
    }

    private static async Task<IResult> ModuleResourceAsync(
        string application,
        string module,
        string id,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        var (resource, notFound) = ReadModuleResource(folder, module, id, packages, modules);
        return resource is null ? notFound! : Results.Ok(resource);
    }

    /// <summary>
    /// The module resource <paramref name="id"/> of the module version the folder pins, with the folder's layer applied, or
    /// the 404 problem. <c>GET .../modules/{module}/resources/{id}</c> and the MCP tool <c>read_module_resource</c> both answer it.
    /// </summary>
    internal static (StudioModuleResourceResponse? Resource, IResult? NotFound) ReadModuleResource(
        string folder, string module, string id, PackageCatalog packages, ModuleCatalog modules)
    {
        var (found, notFound) = FindModuleFile(
            ApplicationCompiler.Compile(folder, packages.Versions, modules.Modules), modules, module, id);
        return found is null ? (null, notFound) : (StudioModuleLayers.Read(folder, module, found), null);
    }

    /// <summary>One file of an installed module version: its file id, kind, name, path, text and parsed root.</summary>
    internal sealed record ModuleFile(
        Guid Id, string Kind, string? Name, string Path, string Text, JsonElement Root, InstalledModule Module);

    // The file with this id, written in the file, in the module version the compile pins, or the 404 problem. The id is not
    // the one derived for the application. The module's manifest is never a resource.
    internal static (ModuleFile? File, IResult? NotFound) FindModuleFile(
        CompilationResult compiled, ModuleCatalog modules, string module, string id)
    {
        var installed = PinnedModule(compiled, modules, module);
        if (installed is null)
        {
            return (null, NotFound("The application uses no module with this id."));
        }

        if (id is not { Length: 36 } || !Guid.TryParseExact(id, "D", out var guid))
        {
            return (null, NotFound(NoModuleResource));
        }

        return ModuleResources(installed).FirstOrDefault(file => file.Id == guid) is { } found
            ? (found, null)
            : (null, NotFound(NoModuleResource));
    }

    /// <summary>
    /// The module resource that a layer named by <paramref name="target"/>, <c>&lt;module id&gt;/&lt;name&gt;</c>, changes in the
    /// module version <paramref name="compiled"/> pins: the one resource whose name matches ignoring letter case. Null when the
    /// module is not pinned, no resource has the name, more than one kind has it, or it is a scenario, the same targets
    /// <see cref="LayerChecker"/> rejects. See <c>docs/reference/authoring-requests.md#routes</c>.
    /// </summary>
    internal static ModuleFile? FindLayerTarget(CompilationResult compiled, ModuleCatalog modules, string target)
    {
        var slash = target.IndexOf('/', StringComparison.Ordinal);
        if (slash < 0 || PinnedModule(compiled, modules, target[..slash]) is not { } installed)
        {
            return null;
        }

        var name = target[(slash + 1)..];
        var named = ModuleResources(installed)
            .Where(file => string.Equals(file.Name, name, StringComparison.OrdinalIgnoreCase))
            .ToList();
        var kinds = named.Select(file => file.Kind).Distinct(StringComparer.Ordinal).ToList();
        return kinds is [var kind] && kind != ResourceKinds.Scenario ? named[0] : null;
    }

    // The installed module version that the compile pins for this module id, or null when the application uses no such module.
    private static InstalledModule? PinnedModule(CompilationResult compiled, ModuleCatalog modules, string module)
    {
        var pin = compiled.ModulePins.FirstOrDefault(pin => string.Equals(pin.Id, module, StringComparison.Ordinal));
        return pin is null
            ? null
            : modules.Modules.FirstOrDefault(item => item.Manifest.Id == pin.Id && item.Manifest.Version == pin.Version);
    }

    // The resource files of an installed module, in the order its files list them. The manifest is never a resource.
    private static IEnumerable<ModuleFile> ModuleResources(InstalledModule installed) =>
        installed.Files
            .Where(file => file.Path != ModuleCatalog.ManifestFileName)
            .Select(file => ModuleResource(installed, file))
            .OfType<ModuleFile>();

    // The file as a module resource, or null when its text is not a JSON object with a UUID id and a kind.
    private static ModuleFile? ModuleResource(InstalledModule installed, ResourceContent file)
    {
        try
        {
            using var document = JsonDocument.Parse(file.Content);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object
                || !root.TryGetProperty("kind", out var kind) || kind.ValueKind != JsonValueKind.String
                || !root.TryGetProperty("id", out var fileId) || fileId.ValueKind != JsonValueKind.String
                || !Guid.TryParseExact(fileId.GetString(), "D", out var fileGuid))
            {
                return null;
            }

            var name = root.TryGetProperty("name", out var nameProperty) && nameProperty.ValueKind == JsonValueKind.String
                ? nameProperty.GetString()
                : null;
            return new ModuleFile(fileGuid, kind.GetString()!, name, file.Path, file.Content, root.Clone(), installed);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static async Task<IResult> ModuleResourceSaveAsync(
        string application,
        string module,
        string id,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules,
        IStudioWriteLock writeLock)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        var (found, notFound) = FindModuleFile(
            ApplicationCompiler.Compile(folder, packages.Versions, modules.Modules), modules, module, id);
        if (found is null)
        {
            return notFound!;
        }

        var request = httpContext.Request;
        var hasIfMatch = request.Headers.IfMatch.Count > 0;
        var hasIfNoneMatch = request.Headers.IfNoneMatch.Count > 0;
        if (!hasIfMatch && !hasIfNoneMatch)
        {
            return Problem(
                ProblemTypes.VersionRequired,
                "The save needs the layer's version in If-Match, or If-None-Match: * when there is no layer.");
        }

        if (hasIfMatch && hasIfNoneMatch)
        {
            return Problem(ProblemTypes.InvalidRequest, "Send If-Match or If-None-Match, not both.");
        }

        if (!MediaTypeHeaderValue.TryParse(request.ContentType, out var mediaType)
            || !mediaType.MediaType.Equals("application/json", StringComparison.OrdinalIgnoreCase))
        {
            return Problem(ProblemTypes.UnsupportedMediaType, "The body must be application/json.");
        }

        JsonDocument body;
        try
        {
            body = await JsonDocument.ParseAsync(request.Body, cancellationToken: httpContext.RequestAborted);
        }
        catch (JsonException)
        {
            return Problem(ProblemTypes.InvalidRequest, "The body is not a resource.");
        }

        using (body)
        {
            if (body.RootElement.ValueKind != JsonValueKind.Object)
            {
                return Problem(ProblemTypes.InvalidRequest, "The body is not a resource.");
            }

            var (changes, layerRefusal) = LayerChanges(found, module, body.RootElement);
            if (layerRefusal is not null)
            {
                return Problem(ProblemTypes.InvalidRequest, layerRefusal);
            }

            // A tag other than * in If-None-Match matches no state of the layer, so the save is stale.
            if (hasIfNoneMatch && request.Headers.IfNoneMatch.ToString() != "*")
            {
                return Problem(ProblemTypes.StaleVersion, StaleLayer);
            }

            var outcome = await StudioWrites.WriteLayerAsync(
                writeLock,
                await RevisionsAsync(httpContext, options, folder),
                folder,
                module,
                found.Name!,
                changes,
                hasIfMatch ? request.Headers.IfMatch.ToString() : null,
                hasIfNoneMatch,
                httpContext.RequestAborted);
            return await LayerAnswerAsync(httpContext, folder, packages, modules, outcome);
        }
    }

    /// <summary>
    /// The layer changes that save <paramref name="edited"/> over the module's file, null when nothing differs, or the title of
    /// the 400 refusal. The save route and the MCP tool <c>write_layer</c> both check an edit through it, see
    /// <c>docs/reference/module-resource-saves.md#the-save</c>.
    /// </summary>
    internal static (JsonObject? Changes, string? Refusal) LayerChanges(ModuleFile found, string module, JsonElement edited)
    {
        if (found.Kind == ResourceKinds.Scenario || found.Name is null)
        {
            return (null, "A layer cannot change this resource.");
        }

        if (LayerChecker.KindsByName(found.Module)[found.Name].Distinct(StringComparer.Ordinal).Count() > 1)
        {
            return (null, "The module has more than one resource with this name.");
        }

        var difference = LayerDifference.Compare(found.Kind, found.Root, edited);
        if (difference.Refusal is not null)
        {
            return (null, "The edit cannot be saved as a layer.");
        }

        return LayerAllowed(found, module, difference.Changes)
            ? (difference.Changes, null)
            : (null, "A layer on a contract only adds states and transitions.");
    }

    // A layer on a contract only adds states and transitions, so any other change is refused before it is written.
    private static bool LayerAllowed(ModuleFile found, string module, JsonObject? changes)
    {
        if (found.Kind != ResourceKinds.Contract || changes is null)
        {
            return true;
        }

        var layer = new LayerResource
        {
            Id = Guid.Empty,
            Kind = "layer",
            FormatVersion = 1,
            Target = $"{module}/{found.Name}",
            Changes = JsonSerializer.SerializeToElement(changes),
        };
        var problems = new List<Diagnostic>();
        ContractLayerChecker.CheckAdditions(found.Root, layer, problems);
        return !problems.Any(problem => problem.Code == DiagnosticCodes.ContractLayerNotAddition);
    }

    // The answer of a layer write, a save or a reset: the refusal of the write, or the new file and version with the diagnostics.
    private static async Task<IResult> LayerAnswerAsync(
        HttpContext httpContext, string folder, PackageCatalog packages, ModuleCatalog modules, StudioLayerOutcome outcome)
    {
        switch (outcome.Refusal)
        {
            case StudioWriteRefusal.Unavailable:
                return Problem(ProblemTypes.WriteLockUnavailable, WriteLockUnavailable);
            case StudioWriteRefusal.UnsafePath:
                return Problem(ProblemTypes.InvalidRequest, "The file name leads outside the application folder.");
            case not null:
                return Problem(ProblemTypes.StaleVersion, StaleLayer);
        }

        if (outcome.Version is not null)
        {
            httpContext.Response.Headers.ETag = $"\"{outcome.Version}\"";
        }

        // A reset that leaves no layer wrote no file, so it has no writer to record.
        if (outcome.File is not null && outcome.Version is not null)
        {
            await StudioWriteRecords.RecordAsync(httpContext, folder, [(outcome.File, outcome.Version)]);
        }

        return Results.Ok(new StudioModuleSaveResponse(
            outcome.File, outcome.Version, StudioDiagnostics.Compile(folder, packages, modules)));
    }

    private static async Task<IResult> ModuleResourceResetAsync(
        string application,
        string module,
        string id,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules,
        IStudioWriteLock writeLock)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        var (found, notFound) = FindModuleFile(
            ApplicationCompiler.Compile(folder, packages.Versions, modules.Modules), modules, module, id);
        if (found is null)
        {
            return notFound!;
        }

        var request = httpContext.Request;
        if (request.Headers.IfMatch.Count == 0)
        {
            return Problem(ProblemTypes.VersionRequired, "The reset needs the layer's version in If-Match.");
        }

        if (!MediaTypeHeaderValue.TryParse(request.ContentType, out var mediaType)
            || !mediaType.MediaType.Equals("application/json", StringComparison.OrdinalIgnoreCase))
        {
            return Problem(ProblemTypes.UnsupportedMediaType, "The body must be application/json.");
        }

        JsonNode? body;
        try
        {
            body = await JsonNode.ParseAsync(request.Body, cancellationToken: httpContext.RequestAborted);
        }
        catch (JsonException)
        {
            body = null;
        }

        if (body is not JsonObject { Count: 2 } fields
            || fields["list"] is not JsonValue listValue || !listValue.TryGetValue<string>(out var list)
            || fields["key"] is not JsonValue keyValue || !keyValue.TryGetValue<string>(out var key))
        {
            return Problem(ProblemTypes.InvalidRequest, "The body must be { list, key } with two strings.");
        }

        if (found.Kind == ResourceKinds.Scenario || found.Name is null)
        {
            return Problem(ProblemTypes.InvalidRequest, "A layer cannot change this resource.");
        }

        if (LayerChecker.KindsByName(found.Module)[found.Name].Distinct(StringComparer.Ordinal).Count() > 1)
        {
            return Problem(ProblemTypes.InvalidRequest, "The module has more than one resource with this name.");
        }

        var ifMatch = request.Headers.IfMatch.ToString();
        var reset = StudioModuleLayers.Reset(folder, module, found, list, key, ifMatch);
        switch (reset.Refusal)
        {
            case StudioModuleResetRefusal.Stale:
                return Problem(ProblemTypes.StaleVersion, StaleLayer);
            case StudioModuleResetRefusal.WholeResource:
                return Problem(ProblemTypes.InvalidRequest, "The layer removes the whole resource. Use Reset all.");
            case StudioModuleResetRefusal.Unreadable:
                return Problem(ProblemTypes.InvalidRequest, "The layer cannot be read back as a difference. Use Reset all.");
            case StudioModuleResetRefusal.NotFound:
                return NotFound("The resource has no element with this key in this list.");
        }

        var difference = LayerDifference.Compare(found.Kind, found.Root, reset.Edited!.Value);
        if (difference.Refusal is not null)
        {
            return Problem(ProblemTypes.InvalidRequest, "The reset cannot be saved as a layer.");
        }

        if (!LayerAllowed(found, module, difference.Changes))
        {
            return Problem(ProblemTypes.InvalidRequest, "A layer on a contract only adds states and transitions.");
        }

        var outcome = await StudioWrites.WriteLayerAsync(
            writeLock,
            await RevisionsAsync(httpContext, options, folder),
            folder,
            module,
            found.Name,
            difference.Changes,
            ifMatch,
            ifNoneMatch: false,
            httpContext.RequestAborted);
        return await LayerAnswerAsync(httpContext, folder, packages, modules, outcome);
    }

    private const string StaleLayer = "The layer has changed since this version, or it exists already. Read it again.";

    private static async Task<IResult> DiagnosticsAsync(
        string application,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        // The compile step of activation, before it touches a database. The folder is read from disk as
        // activation reads it, not through the filtered list of the other routes.
        return Results.Ok(new StudioDiagnosticsResponse(StudioDiagnostics.Compile(folder, packages, modules)));
    }

    private static async Task<IResult> NamesAsync(
        string application,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        return Results.Ok(ApplicationCompiler.Compile(folder, packages.Versions, modules.Modules).Names);
    }

    private static async Task<IResult> PolicyMatrixAsync(
        string application,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        return Results.Ok(ApplicationCompiler.Compile(folder, packages.Versions, modules.Modules).PolicyMatrix);
    }

    private static async Task<IResult> ReleasesAsync(
        string application,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules,
        TenantDatabase database)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        // A folder without a readable manifest id has never been activated, so its history is empty.
        var applicationId = StudioFolder.List(folder).FirstOrDefault(file => file.File == "application.json")?.Id;
        var compiled = ApplicationCompiler.Compile(folder, packages.Versions, modules.Modules);
        if (applicationId is not { } id)
        {
            return Results.Ok(new StudioReleaseHistoryResponse(null, compiled.ContentHash, null, null, []));
        }

        var cancellationToken = httpContext.RequestAborted;
        var store = new ActiveReleaseStore(await database.GetConfigurationAsync(cancellationToken));
        var active = await store.FindByApplicationIdAsync(id, cancellationToken);
        var activations = await store.ListActivationsAsync(id, cancellationToken);
        var live = active is null ? null : await store.GetReleaseAsync(active.ReleaseId, cancellationToken);
        var changes = live is null
            ? null
            : StudioReleaseChanges.Compare(
                StudioFolder.Snapshot(folder), [.. live.Resources.Select(resource => new ResourceContent(resource.Path, resource.Content))]);
        var folderParts = StudioReleaseEndpoints.FolderParts(compiled, modules, packages);
        var partChanges = live is null
            ? null
            : StudioReleaseEndpoints.PartChanges(folderParts.Modules, folderParts.Packages, live, packages);

        // A release can be in the history more than once, always with one number, so the first row of it has it.
        var activeRelease = active is null
            ? null
            : activations.FirstOrDefault(row => row.ReleaseId == active.ReleaseId) is { } current
                ? new StudioActiveRelease(current.ReleaseId, current.Number, current.ContentHash)
                : null;
        var items = await ReleaseItemsAsync(store, database, activations, cancellationToken);
        return Results.Ok(new StudioReleaseHistoryResponse(activeRelease, compiled.ContentHash, changes, partChanges, items));
    }

    // One item for each activation, with the name of who activated it and the points its release relaxed.
    internal static async Task<IReadOnlyList<StudioReleaseItem>> ReleaseItemsAsync(
        ActiveReleaseStore store, TenantDatabase database, IReadOnlyList<ReleaseActivation> activations, CancellationToken cancellationToken)
    {
        var names = await UserProfiles.FindDisplayNamesAsync(
            await database.GetConnectionAsync(cancellationToken), [.. activations.Select(row => row.Actor)], cancellationToken);
        var relaxedPoints = await StudioRelaxedWords.ReadAsync(store, [.. activations.Select(row => row.ReleaseId).Distinct()], cancellationToken);
        return
        [
            .. activations.Select(row =>
            {
                var relaxed = relaxedPoints.GetValueOrDefault(row.ReleaseId) ?? [];
                return new StudioReleaseItem(
                    row.ReleaseId, row.Number, row.ContentHash, row.ActivatedAt, row.Actor, names.GetValueOrDefault(row.Actor) ?? row.ActorName, row.Label, row.Note, row.RequestId,
                    relaxed.Count > 0, relaxed);
            }),
        ];
    }

    private static async Task<IResult> PatchAsync(
        string application,
        string id,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules,
        IStudioWriteLock writeLock)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        if (FindResource(folder, id) is not { } found)
        {
            return NotFound(NoResource);
        }

        var request = httpContext.Request;
        if (request.Headers.IfMatch.Count == 0)
        {
            return Problem(ProblemTypes.VersionRequired, "The patch needs the version it was made from in If-Match.");
        }

        if (!MediaTypeHeaderValue.TryParse(request.ContentType, out var mediaType)
            || !mediaType.MediaType.Equals("application/json-patch+json", StringComparison.OrdinalIgnoreCase))
        {
            return Problem(ProblemTypes.UnsupportedMediaType, "The body must be application/json-patch+json.");
        }

        JsonPatch patch;
        try
        {
            patch = (await JsonNode.ParseAsync(request.Body, cancellationToken: httpContext.RequestAborted)).Deserialize<JsonPatch>()
                ?? throw new JsonException();
        }
        catch (Exception exception) when (exception is JsonException or ArgumentException or NotSupportedException or InvalidOperationException)
        {
            return Problem(ProblemTypes.InvalidRequest, "The body is not a valid JSON Patch.");
        }

        var outcome = await StudioWrites.PatchAsync(
            writeLock,
            await RevisionsAsync(httpContext, options, folder),
            folder,
            found.Id,
            patch,
            request.Headers.IfMatch.ToString(),
            httpContext.RequestAborted);
        switch (outcome.Refusal)
        {
            case StudioWriteRefusal.Unavailable:
                return Problem(ProblemTypes.WriteLockUnavailable, WriteLockUnavailable);
            case StudioWriteRefusal.NotFound:
                return NotFound(NoResource);
            case StudioWriteRefusal.DoesNotApply:
                return Problem(ProblemTypes.InvalidRequest, "The patch does not apply to the resource.");
            case StudioWriteRefusal.ChangesIdOrKind:
                return Problem(ProblemTypes.InvalidRequest, "A patch may not change id or kind.");
            case StudioWriteRefusal.Stale:
                return Problem(ProblemTypes.StaleVersion, "The resource has changed since this version. Read it again.");
        }

        httpContext.Response.Headers.ETag = $"\"{outcome.Version}\"";
        await StudioWriteRecords.RecordAsync(httpContext, folder, [(found.File, outcome.Version!)]);
        return Results.Ok(new StudioPatchResponse(outcome.Version!, StudioDiagnostics.Compile(folder, packages, modules)));
    }

    private static async Task<IResult> CreateAsync(
        string application,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules,
        IStudioWriteLock writeLock)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        var request = httpContext.Request;
        if (!MediaTypeHeaderValue.TryParse(request.ContentType, out var mediaType)
            || !mediaType.MediaType.Equals("application/json", StringComparison.OrdinalIgnoreCase))
        {
            return Problem(ProblemTypes.UnsupportedMediaType, "The body must be application/json.");
        }

        JsonObject content;
        try
        {
            content = await JsonNode.ParseAsync(request.Body, cancellationToken: httpContext.RequestAborted) as JsonObject
                ?? throw new JsonException();
        }
        catch (JsonException)
        {
            return Problem(ProblemTypes.InvalidRequest, "The body is not a resource.");
        }

        if (StudioFileNames.NewFile(content, out var id, out var problem) is not { } file)
        {
            return Problem(ProblemTypes.InvalidRequest, problem!);
        }

        var outcome = await StudioWrites.CreateAsync(
            writeLock, await RevisionsAsync(httpContext, options, folder), folder, id, file, content, httpContext.RequestAborted);
        switch (outcome.Refusal)
        {
            case StudioWriteRefusal.Exists:
                return Problem(ProblemTypes.ValueNotUnique, "A resource with this id or file already exists.");
            case StudioWriteRefusal.Unavailable:
                return Problem(ProblemTypes.WriteLockUnavailable, WriteLockUnavailable);
            case not null:
                return Problem(ProblemTypes.InvalidRequest, "The file name leads outside the application folder.");
        }

        var location = $"/api/studio/apps/{Uri.EscapeDataString(application)}/resources/{id:D}";
        httpContext.Response.Headers.ETag = $"\"{outcome.Version}\"";
        await StudioWriteRecords.RecordAsync(httpContext, folder, [(file, outcome.Version!)]);
        return Results.Created(location, new StudioCreateResponse(
            id.ToString("D"),
            (string)content["kind"]!,
            (string)content["name"]!,
            file,
            outcome.Version!,
            StudioDiagnostics.Compile(folder, packages, modules)));
    }

    private static async Task<IResult> ChangesAsync(
        string application,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules,
        IStudioWriteLock writeLock)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        var request = httpContext.Request;
        if (!MediaTypeHeaderValue.TryParse(request.ContentType, out var mediaType)
            || !mediaType.MediaType.Equals("application/json", StringComparison.OrdinalIgnoreCase))
        {
            return Problem(ProblemTypes.UnsupportedMediaType, "The body must be application/json.");
        }

        // The shape of the list: an object with only `changes`, holding 1 to 20 changes, each of them exactly
        // { create } or { patch, id, version? }.
        JsonArray list;
        try
        {
            var body = await JsonNode.ParseAsync(request.Body, cancellationToken: httpContext.RequestAborted) as JsonObject
                ?? throw new JsonException();
            list = body.Count == 1 && body["changes"] is JsonArray array ? array : throw new JsonException();
        }
        catch (JsonException)
        {
            return Problem(ProblemTypes.InvalidRequest, BadChanges);
        }

        if (list.Count is < 1 or > MaxChanges || list.Any(item => !IsChangeShape(item)))
        {
            return Problem(ProblemTypes.InvalidRequest, BadChanges);
        }

        var items = list.Select(item => (JsonObject)item!).ToList();
        foreach (var item in items.Where(item => item.ContainsKey("patch")))
        {
            if (!Guid.TryParseExact((string)item["id"]!, "D", out var patchId)
                || StudioFolder.List(folder).All(file => file.Id != patchId))
            {
                return NotFound(NoResource);
            }
        }

        if (items.Any(item => item.ContainsKey("patch") && !item.ContainsKey("version")))
        {
            return Problem(ProblemTypes.VersionRequired, "A patch change needs the version it was made from.");
        }

        var changes = new List<StudioChange>(items.Count);
        foreach (var item in items)
        {
            if (item["create"] is JsonObject content)
            {
                if (StudioFileNames.NewFile(content, out var id, out var problem) is not { } file)
                {
                    return Problem(ProblemTypes.InvalidRequest, problem!);
                }

                changes.Add(new StudioCreateChange(id, file, content));
                continue;
            }

            JsonPatch patch;
            try
            {
                patch = item["patch"].Deserialize<JsonPatch>() ?? throw new JsonException();
            }
            catch (Exception exception) when (exception is JsonException or ArgumentException or NotSupportedException or InvalidOperationException)
            {
                return Problem(ProblemTypes.InvalidRequest, "The body is not a valid JSON Patch.");
            }

            if (item["version"] is not JsonValue version || !version.TryGetValue<string>(out var text))
            {
                return Problem(ProblemTypes.InvalidRequest, BadChanges);
            }

            changes.Add(new StudioPatchChange(Guid.ParseExact((string)item["id"]!, "D"), patch, text));
        }

        if (changes.Select(change => change.Id).Distinct().Count() != changes.Count
            || changes.OfType<StudioCreateChange>().Select(change => change.File).Distinct(StringComparer.Ordinal).Count()
                != changes.OfType<StudioCreateChange>().Count())
        {
            return Problem(ProblemTypes.InvalidRequest, "Each change must name a different resource and file.");
        }

        var outcome = await StudioWrites.ChangesAsync(
            writeLock, await RevisionsAsync(httpContext, options, folder), folder, changes, httpContext.RequestAborted);
        switch (outcome.Refusal)
        {
            case StudioWriteRefusal.Unavailable:
                return Problem(ProblemTypes.WriteLockUnavailable, WriteLockUnavailable);
            case StudioWriteRefusal.DoesNotApply:
                return Problem(ProblemTypes.InvalidRequest, "The patch does not apply to the resource.");
            case StudioWriteRefusal.ChangesIdOrKind:
                return Problem(ProblemTypes.InvalidRequest, "A patch may not change id or kind.");
            case StudioWriteRefusal.UnsafePath:
                return Problem(ProblemTypes.InvalidRequest, "The file name leads outside the application folder.");
            case StudioWriteRefusal.Exists:
                return Problem(ProblemTypes.ValueNotUnique, "A resource with this id or file already exists.");
            case not null:
                // Stale, or a patched resource that is gone under the lock.
                return Problem(ProblemTypes.StaleVersion, "The resource has changed since this version. Read it again.");
        }

        var listed = StudioFolder.List(folder);
        await StudioWriteRecords.RecordAsync(
            httpContext,
            folder,
            [
                .. changes
                    .Select((change, index) => (
                        File: change is StudioCreateChange create ? create.File : listed.FirstOrDefault(file => file.Id == change.Id)?.File,
                        Version: outcome.Versions![index]))
                    .Where(write => write.File is not null)
                    .Select(write => (write.File!, write.Version)),
            ]);
        return Results.Ok(new StudioChangesResponse(
            [.. changes.Select((change, index) => new StudioChangeItem(change.Id.ToString("D"), outcome.Versions![index]))],
            StudioDiagnostics.Compile(folder, packages, modules)));
    }

    // A change is exactly { create: object } or { patch, id: string, version? }, with no other key.
    private static bool IsChangeShape(JsonNode? node)
    {
        if (node is not JsonObject change)
        {
            return false;
        }

        if (change.ContainsKey("create"))
        {
            return change.Count == 1 && change["create"] is JsonObject;
        }

        return change.ContainsKey("patch")
            && change["id"] is JsonValue id && id.TryGetValue<string>(out _)
            && change.All(pair => pair.Key is "patch" or "id" or "version");
    }

    private const int MaxChanges = 20;

    private const string BadChanges = "The body is not a valid list of changes.";

    private static async Task<IResult> DeleteAsync(
        string application,
        string id,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules,
        IStudioWriteLock writeLock)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        if (FindResource(folder, id) is not { } found)
        {
            return NotFound(NoResource);
        }

        var request = httpContext.Request;
        if (request.Headers.IfMatch.Count == 0)
        {
            return Problem(ProblemTypes.VersionRequired, "The delete needs the version it was read at in If-Match.");
        }

        var outcome = await StudioWrites.DeleteAsync(
            writeLock,
            await RevisionsAsync(httpContext, options, folder),
            folder,
            found.Id,
            request.Headers.IfMatch.ToString(),
            httpContext.RequestAborted);
        switch (outcome.Refusal)
        {
            case StudioWriteRefusal.Unavailable:
                return Problem(ProblemTypes.WriteLockUnavailable, WriteLockUnavailable);
            case StudioWriteRefusal.NotFound:
                return NotFound(NoResource);
            case StudioWriteRefusal.Manifest:
                return Problem(ProblemTypes.InvalidRequest, "The manifest cannot be created or deleted.");
            case StudioWriteRefusal.Stale:
                return Problem(ProblemTypes.StaleVersion, "The resource has changed since this version. Read it again.");
        }

        return Results.Ok(new StudioDeleteResponse(StudioDiagnostics.Compile(folder, packages, modules)));
    }

    private static async Task<IResult> TextWriteAsync(
        string application,
        string key,
        HttpContext httpContext,
        StudioOptions options,
        PackageCatalog packages,
        ModuleCatalog modules,
        IStudioWriteLock writeLock)
    {
        var (folder, refusal) = await FindFolderAsync(application, httpContext, options);
        if (folder is null)
        {
            return refusal!;
        }

        var request = httpContext.Request;
        if (!MediaTypeHeaderValue.TryParse(request.ContentType, out var mediaType)
            || !mediaType.MediaType.Equals("application/json", StringComparison.OrdinalIgnoreCase))
        {
            return Problem(ProblemTypes.UnsupportedMediaType, "The body must be application/json.");
        }

        var texts = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            if (await JsonNode.ParseAsync(request.Body, cancellationToken: httpContext.RequestAborted) is not JsonObject { Count: 1 } root
                || root["texts"] is not JsonObject entries)
            {
                throw new JsonException();
            }

            foreach (var (locale, value) in entries)
            {
                if (value is not JsonValue text || !text.TryGetValue<string>(out var content) || !texts.TryAdd(locale, content))
                {
                    throw new JsonException();
                }
            }
        }
        catch (Exception exception) when (exception is JsonException or ArgumentException)
        {
            return Problem(ProblemTypes.InvalidRequest, InvalidTextWrite);
        }

        var locales = StudioWrites.TextFiles(folder);
        if (locales.Count != texts.Count || locales.Any(file => !texts.ContainsKey(file.Locale)))
        {
            return Problem(ProblemTypes.InvalidRequest, InvalidTextWrite);
        }

        var outcome = await StudioWrites.WriteTextAsync(
            writeLock, await RevisionsAsync(httpContext, options, folder), folder, key, texts, httpContext.RequestAborted);
        switch (outcome.Refusal)
        {
            case StudioWriteRefusal.Unavailable:
                return Problem(ProblemTypes.WriteLockUnavailable, WriteLockUnavailable);
            case StudioWriteRefusal.LocalesChanged:
                return Problem(ProblemTypes.InvalidRequest, InvalidTextWrite);
            case StudioWriteRefusal.TextsNotObject:
                return Problem(ProblemTypes.StateConflict, "A text resource has no texts object.");
            case not null:
                return Problem(ProblemTypes.InvalidRequest, "The file name leads outside the application folder.");
        }

        var written = StudioFolder.List(folder);
        await StudioWriteRecords.RecordAsync(
            httpContext,
            folder,
            [
                .. outcome.Resources
                    .Select(resource => (File: written.FirstOrDefault(file => file.Id.ToString("D") == resource.Id)?.File, resource.Version))
                    .Where(write => write.File is not null)
                    .Select(write => (write.File!, write.Version)),
            ]);
        return Results.Ok(new StudioTextWriteResponse(outcome.Resources, StudioDiagnostics.Compile(folder, packages, modules)));
    }

    private const string InvalidTextWrite = "The body is not a valid text write.";

    internal const string WriteLockUnavailable = "The write lock could not be taken. Try again.";

    internal const string NoResource = "The application has no resource with this id.";

    internal const string NoApplication = "No Studio folder holds an application with this name.";

    private const string NoModuleResource = "The module has no resource with this id.";

    private const string NoTextKey = "The application has no text key with this name.";

    private static StudioFile? FindResource(string folder, string id) => FindResource(StudioFolder.List(folder), id);

    /// <summary>The file of <paramref name="files"/> whose id is <paramref name="id"/>, written as 36 characters, or null.</summary>
    internal static StudioFile? FindResource(IReadOnlyList<StudioFile> files, string id) =>
        ParseResourceId(id) is { } guid ? files.FirstOrDefault(file => file.Id == guid) : null;

    /// <summary>The resource id that <paramref name="id"/> writes in the 36-character form, or null.</summary>
    internal static Guid? ParseResourceId(string id) =>
        id is { Length: 36 } && Guid.TryParseExact(id, "D", out var guid) ? guid : null;

    // The session and role checks every route shares: the problem that refuses the request, or null. A route that
    // publishes also needs the publisher role, which is checked right after the author role. A route that writes
    // package files needs the developer role and the tenant's application packages switch on, checked after that,
    // see docs/reference/studio-packages.md#the-authoring-api.
    internal static async Task<IResult?> RefuseAsync(
        HttpContext httpContext, StudioOptions options, bool publisher = false, bool developer = false)
    {
        if (await CurrentUsers.FindAsync(httpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (!options.Allows(user.Roles))
        {
            return ProblemAnswer.Of(ProblemTypes.NoGrant, "You do not hold the author role.");
        }

        if (publisher && !options.AllowsPublish(user.Roles))
        {
            return ProblemAnswer.Of(ProblemTypes.NoGrant, "You do not hold the publisher role.");
        }

        if (!developer)
        {
            return null;
        }

        // A tenant with no stored switch counts as off.
        var services = httpContext.RequestServices;
        var applicationPackages = services.GetRequiredService<ITenantContextAccessor>().Current is { } tenant
            && services.GetRequiredService<ITenantCatalog>().Find(tenant.TenantId) is { ApplicationPackages: true };
        return DeveloperRefusal(options, user.Roles, applicationPackages) is { } title
            ? ProblemAnswer.Of(ProblemTypes.NoGrant, title)
            : null;
    }

    /// <summary>
    /// The title that refuses a package file write: the person lacks the developer role, or the tenant's application packages
    /// switch is off, checked in that order, or null when the write may go on. The routes and the MCP tools both call it, see
    /// <c>docs/reference/studio-packages.md#the-authoring-api</c>.
    /// </summary>
    internal static string? DeveloperRefusal(StudioOptions options, IReadOnlyList<string> roles, bool applicationPackages) =>
        !options.AllowsDevelop(roles)
            ? "You do not hold the developer role."
            : applicationPackages ? null : "Application packages are off in this tenant.";

    /// <summary>
    /// Whether the tenant's AI authoring is on, see <c>docs/reference/user-administration.md#ai-authoring</c>. A tenant with no stored
    /// switch counts as on, because the setting is on by default. <c>studioAi</c> on <c>GET /api/me</c> and the send of an authoring
    /// request both call it.
    /// </summary>
    internal static bool AiAuthoringOn(ITenantCatalog catalog, ITenantContextAccessor tenants) =>
        tenants.Current is not { } tenant || catalog.Find(tenant.TenantId) is not { AiAuthoring: false };

    // The checks the application routes share: the folder, or the problem that refused the request.
    internal static async Task<(string? Folder, IResult? Refusal)> FindFolderAsync(
        string application,
        HttpContext httpContext,
        StudioOptions options,
        bool publisher = false,
        bool developer = false)
    {
        if (await RefuseAsync(httpContext, options, publisher, developer) is { } refusal)
        {
            return (null, refusal);
        }

        return FindFolder(ForRequest(httpContext, options), application);
    }

    /// <summary>The folder of <paramref name="application"/> in the options of one tenant, or the 404 problem, for a caller that has checked the person itself.</summary>
    internal static (string? Folder, IResult? Refusal) FindFolder(StudioOptions tenantOptions, string application) =>
        StudioFolder.Find(tenantOptions, application) is { } folder
            ? (folder, null)
            : (null, NotFound(NoApplication));

    // The revisions of a write to the folder, by the signed-in user, or null when the server keeps no revisions. The
    // routes call it after FindFolderAsync, which has checked the session.
    internal static async Task<StudioRevisions?> RevisionsAsync(HttpContext httpContext, StudioOptions options, string folder)
    {
        var user = await CurrentUsers.FindAsync(httpContext);
        return StudioRevisions.For(
            ForRequest(httpContext, options).RevisionsPath,
            folder,
            user!.Id,
            user.DisplayName,
            httpContext.RequestServices.GetRequiredService<ILogger<StudioRevisions>>());
    }

    // The options of this request: in a cell, the applications folder of the request's tenant alone.
    internal static StudioOptions ForRequest(HttpContext httpContext, StudioOptions options) =>
        options.ForTenant(httpContext.RequestServices.GetRequiredService<ITenantContextAccessor>().Current?.TenantId);

    internal static IResult NotFound(string title) => ProblemAnswer.Of(ProblemTypes.NotFound, title);

    internal static IResult Problem(ProblemType type, string title) => ProblemAnswer.Of(type, title);
}

/// <summary>The applications of the Studio folders, in folder order.</summary>
internal sealed record StudioApplicationListResponse(IReadOnlyList<StudioApplicationItem> Items);

/// <summary>
/// One application in the list: the <c>name</c> and <c>id</c> in its manifest, and its title and description by locale. The
/// <c>id</c> is null when the manifest has none. A locale whose text resource lacks the manifest's <c>label</c> or
/// <c>description</c> key is left out.
/// </summary>
internal sealed record StudioApplicationItem(
    string Name, Guid? Id, IReadOnlyDictionary<string, string> Titles, IReadOnlyDictionary<string, string> Descriptions);

/// <summary>The resources of a Studio folder, sorted by file.</summary>
internal sealed record StudioResourceListResponse(IReadOnlyList<StudioResourceItem> Items);

/// <summary>
/// One resource in the list. <c>Version</c> is the lower-case SHA-256 hex of the file's bytes, and <c>UsedBy</c>
/// is the number of references that point at the resource. <c>Titles</c> is the resource's label or title text by
/// locale, empty when its kind has none or no text resource gives the key. <c>Descriptions</c> is the resource's
/// description text by locale, empty when it has none. <c>Locale</c> is the locale of a text resource, else null.
/// </summary>
internal sealed record StudioResourceItem(
    string Id,
    string Kind,
    string? Name,
    string File,
    string Version,
    int UsedBy,
    IReadOnlyDictionary<string, string> Titles,
    IReadOnlyDictionary<string, string> Descriptions,
    string? Locale);

/// <summary>One resource with its JSON content.</summary>
internal sealed record StudioResourceResponse(string Id, string Kind, string? Name, string File, string Version, JsonElement Content);

/// <summary>A module resource with the application's layer applied, the layer, its marks and the module elements it removed.</summary>
internal sealed record StudioModuleResourceResponse(
    string Id,
    string Kind,
    string? Name,
    string File,
    string Version,
    JsonElement Content,
    StudioModuleLayer? Layer,
    IReadOnlyList<StudioMark> Marks,
    IReadOnlyList<StudioRemovedElement> Removed);

/// <summary>The layer file that applied to a module resource, with the SHA-256 of its bytes.</summary>
internal sealed record StudioModuleLayer(string Id, string File, string Version);

/// <summary>An element or property that a layer added or changed, as a JSON Pointer into the content, with the mark <c>added</c> or <c>changed</c>.</summary>
internal sealed record StudioMark(string Path, string Mark);

/// <summary>A module element that a layer removed: the pointer of its list in the content, its key and the module's element.</summary>
internal sealed record StudioRemovedElement(string List, string Key, JsonElement Content);

/// <summary>The compile diagnostics of a Studio folder, in the compiler's order.</summary>
internal sealed record StudioDiagnosticsResponse(IReadOnlyList<StudioDiagnostic> Diagnostics);

/// <summary>The answer to a patch: the file's new version and the folder's compile diagnostics.</summary>
internal sealed record StudioPatchResponse(string Version, IReadOnlyList<StudioDiagnostic> Diagnostics);

/// <summary>The answer to a module resource save: the layer's file and version, both null when no layer is left, and the folder's compile diagnostics.</summary>
internal sealed record StudioModuleSaveResponse(string? File, string? Version, IReadOnlyList<StudioDiagnostic> Diagnostics);

/// <summary>The answer to a create: the new resource's identity and version, and the folder's compile diagnostics.</summary>
internal sealed record StudioCreateResponse(
    string Id, string Kind, string Name, string File, string Version, IReadOnlyList<StudioDiagnostic> Diagnostics);

/// <summary>The answer to a batch of changes: the new version of each file in request order, and the folder's compile diagnostics.</summary>
internal sealed record StudioChangesResponse(IReadOnlyList<StudioChangeItem> Items, IReadOnlyList<StudioDiagnostic> Diagnostics);

/// <summary>One change of the answer: the resource's <c>id</c> and the new <c>version</c> of its file.</summary>
internal sealed record StudioChangeItem(string Id, string Version);

/// <summary>The answer to a delete: the folder's compile diagnostics, which show the references it broke.</summary>
internal sealed record StudioDeleteResponse(IReadOnlyList<StudioDiagnostic> Diagnostics);

/// <summary>The answer to a text write: each text resource's new version and the folder's compile diagnostics.</summary>
internal sealed record StudioTextWriteResponse(IReadOnlyList<StudioTextVersion> Resources, IReadOnlyList<StudioDiagnostic> Diagnostics);

/// <summary>
/// The release history of an application, newest first. <c>Active</c> is the active release, or null when there
/// is none, and <c>FolderContentHash</c> is the hash the folder compiles to now, or null when it has errors.
/// <c>Changes</c> lists the files that differ from the active release, or is null when none is active. <c>PartChanges</c>
/// lists the modules and packages that differ from it, see <see cref="StudioReleaseEndpoints"/>, and is null when none is active.
/// </summary>
internal sealed record StudioReleaseHistoryResponse(
    StudioActiveRelease? Active,
    string? FolderContentHash,
    IReadOnlyList<StudioReleaseChange>? Changes,
    IReadOnlyList<StudioReleasePartChange>? PartChanges,
    IReadOnlyList<StudioReleaseItem> Items);

/// <summary>
/// A file that differs from the active release. <c>Change</c> is <c>added</c>, <c>changed</c> or <c>removed</c>. The
/// other fields are set for a removed file only: its kind, its name, its label by locale and, for a text resource, its locale.
/// </summary>
internal sealed record StudioReleaseChange(
    string Path, string Change, string? Kind, string? Name, IReadOnlyDictionary<string, string>? Titles, string? Locale);

/// <summary>The active release: its id, its number and its content hash.</summary>
internal sealed record StudioActiveRelease(Guid ReleaseId, int Number, string ContentHash);

/// <summary>
/// One activation in the history. <c>Actor</c> is a user id, <c>startup</c>, <c>operator</c> or <c>unknown</c>. <c>ActorName</c> is
/// the name in the actor's user profile, else the one stored with the activation, else null.
/// </summary>
internal sealed record StudioReleaseItem(
    Guid ReleaseId,
    int Number,
    string ContentHash,
    DateTimeOffset ActivatedAt,
    string Actor,
    string? ActorName,
    string? Label,
    string? Note,
    Guid? RequestId,
    bool OffStandard,
    IReadOnlyList<StudioRelaxedPoint> Relaxed);

/// <summary>
/// A relax entry of a release's application: the module, the point it turns off and the reason, with the words read from the
/// module files that the release stores, see <see cref="StudioRelaxedWords"/>. <c>Part</c> is the kind of point.
/// <c>EntityTitles</c> and <c>Titles</c> are the labels of the entity and of the point by locale. Each word is null when the
/// release has none.
/// </summary>
internal sealed record StudioRelaxedPoint(
    string Module,
    string Point,
    string Reason,
    string? ModuleTitle,
    string? Part,
    IReadOnlyDictionary<string, string>? EntityTitles,
    IReadOnlyDictionary<string, string>? Titles);
