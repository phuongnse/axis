using System.Diagnostics.CodeAnalysis;
using Axis.Tenancy;
using Microsoft.Extensions.Configuration;

namespace Axis.Studio;

/// <summary>
/// The server settings of the authoring API. <c>Studio:Folders</c> lists the application folders
/// Studio may edit, resolved against the content root. <c>Studio:AuthorRole</c> is the roles claim
/// value an author holds. <c>Studio:ApplicationsPath</c> is the folder where Studio creates applications, created at
/// start when missing. With no folder, no applications path or no role, Studio is off and nobody may use it.
/// <c>Studio:PublisherRole</c> is the roles claim value that may also publish. With no value, nobody may.
/// <c>Studio:DeveloperRole</c> is the roles claim value that a developer holds. With no value, the developer role gives nothing.
/// <c>Studio:Tests</c> shows the test controls to the users of Studio. It is off by default and grants no right.
/// <c>Ai:DefaultBinding</c> is read only to know whether it has a value, which turns on Ask AI for the users of Studio,
/// see <c>docs/reference/security.md#roles-and-the-current-user</c>. The server also reads only whether
/// <c>Ai:Bindings:&lt;default&gt;:KeyFile</c> has a value, to know whether the default binding needs a key for AI status, see
/// <c>docs/reference/authoring-requests.md#routes</c>. It never reads the file.
/// <c>Studio:RevisionsPath</c> is the folder that holds the git repository of each application folder, outside the folder.
/// It defaults to <c>.revisions</c> under <c>Studio:ApplicationsPath</c>, and with neither path no revisions are kept.
/// In a cell, <c>Studio:Folders</c> and <c>Studio:RevisionsPath</c> must be empty and <see cref="PerTenant"/> is on, so a
/// request reaches only <c>Studio:ApplicationsPath/&lt;tenant id&gt;</c> and its <c>.revisions</c>, see <see cref="ForTenant"/>.
/// </summary>
internal sealed record StudioOptions(
    IReadOnlyList<string> Folders,
    string? AuthorRole,
    string? PublisherRole,
    bool Tests = false,
    string? ApplicationsPath = null,
    bool PerTenant = false,
    string? RevisionsPath = null,
    string? DeveloperRole = null,
    bool Ai = false,
    bool AiNeedsKey = false)
{
    public const string SectionName = "Studio";

    public static StudioOptions Load(IConfiguration configuration, string contentRoot, CellOptions cell)
    {
        var section = configuration.GetSection(SectionName);
        var folders = section.GetSection("Folders").Get<string[]>() ?? [];
        if (cell.IsCell && folders.Any(folder => !string.IsNullOrWhiteSpace(folder)))
        {
            throw new InvalidOperationException(
                "Studio:Folders must be empty when Cell:Id is set, because every tenant would reach its folders.");
        }

        var revisionsPath = section["RevisionsPath"];
        if (cell.IsCell && !string.IsNullOrWhiteSpace(revisionsPath))
        {
            throw new InvalidOperationException(
                "Studio:RevisionsPath must be empty when Cell:Id is set, because each tenant's revisions live in its own folder.");
        }

        var role = section["AuthorRole"];
        var publisherRole = section["PublisherRole"];
        var developerRole = section["DeveloperRole"];
        var applicationsPath = section["ApplicationsPath"];
        string? applications = null;
        if (!string.IsNullOrWhiteSpace(applicationsPath))
        {
            applications = Path.GetFullPath(applicationsPath, contentRoot);
            try
            {
                Directory.CreateDirectory(applications);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
            {
                throw new InvalidOperationException(
                    "The folder set by Studio:ApplicationsPath cannot be created.", exception);
            }
        }

        string? revisions = null;
        if (!string.IsNullOrWhiteSpace(revisionsPath))
        {
            revisions = Path.GetFullPath(revisionsPath, contentRoot);
        }
        else if (applications is not null)
        {
            revisions = Path.Combine(applications, ".revisions");
        }

        var ai = !string.IsNullOrWhiteSpace(configuration["Ai:DefaultBinding"]);
        return new StudioOptions(
            [.. folders.Where(folder => !string.IsNullOrWhiteSpace(folder)).Select(folder => Path.GetFullPath(folder, contentRoot))],
            string.IsNullOrWhiteSpace(role) ? null : role,
            string.IsNullOrWhiteSpace(publisherRole) ? null : publisherRole,
            section.GetValue<bool>("Tests"),
            applications,
            cell.IsCell,
            revisions,
            string.IsNullOrWhiteSpace(developerRole) ? null : developerRole,
            Ai: ai,
            AiNeedsKey: ai && !string.IsNullOrWhiteSpace(configuration[$"Ai:Bindings:{configuration["Ai:DefaultBinding"]!.Trim()}:KeyFile"]));
    }

    /// <summary>
    /// True when <paramref name="name"/> is one folder name that cannot leave the folder it is joined to: not blank, not
    /// <c>.</c> or <c>..</c>, and with no path separator. A tenant id and an application name must both be one.
    /// </summary>
    public static bool IsPlainName([NotNullWhen(true)] string? name) =>
        !string.IsNullOrWhiteSpace(name)
        && name is not ("." or "..")
        && !name.Contains('/')
        && !name.Contains('\\')
        && Path.GetFileName(name) == name;

    /// <summary>
    /// The options of one request. Outside a cell they are these options. In a cell they name only the folder
    /// <c>Studio:ApplicationsPath/&lt;tenantId&gt;</c>, created when missing unless <paramref name="create"/> is false, and its revisions in the <c>.revisions</c> folder inside it. With no applications path, no tenant, or a
    /// tenant id that is not a plain folder name, they name no applications folder, so Studio answers as if it were off.
    /// The worker passes false: it only reads the folder, which it may mount read-only, and a missing folder holds no applications.
    /// </summary>
    public StudioOptions ForTenant(string? tenantId, bool create = true)
    {
        if (!PerTenant)
        {
            return this;
        }

        if (ApplicationsPath is not { } root
            || !IsPlainName(tenantId))
        {
            return this with { ApplicationsPath = null, PerTenant = false, RevisionsPath = null };
        }

        var folder = Path.Combine(Path.TrimEndingDirectorySeparator(root), tenantId);
        if (create)
        {
            try
            {
                Directory.CreateDirectory(folder);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
            {
                throw new InvalidOperationException($"The folder '{folder}' of the tenant '{tenantId}' cannot be created.", exception);
            }
        }

        return this with { ApplicationsPath = folder, PerTenant = false, RevisionsPath = Path.Combine(folder, ".revisions") };
    }

    /// <summary>True when Studio is on and <paramref name="roles"/> holds the author role.</summary>
    public bool Allows(IReadOnlyList<string> roles) =>
        (Folders.Count > 0 || ApplicationsPath is not null) && AuthorRole is not null && roles.Contains(AuthorRole, StringComparer.Ordinal);

    /// <summary>True when <see cref="Allows"/> holds and <paramref name="roles"/> holds the publisher role.</summary>
    public bool AllowsPublish(IReadOnlyList<string> roles) =>
        Allows(roles) && PublisherRole is not null && roles.Contains(PublisherRole, StringComparer.Ordinal);

    /// <summary>True when <see cref="Allows"/> holds and <paramref name="roles"/> holds the developer role.</summary>
    public bool AllowsDevelop(IReadOnlyList<string> roles) =>
        Allows(roles) && DeveloperRole is not null && roles.Contains(DeveloperRole, StringComparer.Ordinal);

    /// <summary>True when <see cref="Allows"/> holds and <c>Studio:ApplicationsPath</c> is set.</summary>
    public bool AllowsCreate(IReadOnlyList<string> roles) => Allows(roles) && ApplicationsPath is not null;

    /// <summary>True when <see cref="Allows"/> holds and <c>Studio:Tests</c> is on.</summary>
    public bool AllowsTests(IReadOnlyList<string> roles) => Allows(roles) && Tests;

    /// <summary>True when <see cref="Allows"/> holds and <c>Ai:DefaultBinding</c> has a value.</summary>
    public bool AllowsAi(IReadOnlyList<string> roles) => Allows(roles) && Ai;
}
