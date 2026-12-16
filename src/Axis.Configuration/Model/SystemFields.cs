namespace Axis.Configuration.Model;

/// <summary>
/// The names of the system fields that the server sets on every record, and that an entity field cannot
/// take, in any letter case, see <c>docs/reference/resource-files.md#system-fields</c>.
/// </summary>
public static class SystemFields
{
    public const string CreatedAt = "createdAt";
    public const string CreatedBy = "createdBy";
    public const string UpdatedAt = "updatedAt";
    public const string UpdatedBy = "updatedBy";

    public static IReadOnlySet<string> Names { get; } =
        new HashSet<string>([CreatedAt, CreatedBy, UpdatedAt, UpdatedBy], StringComparer.OrdinalIgnoreCase);
}
