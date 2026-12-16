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

    /// <summary>The time the record was created, as a date-time field for a record list's <c>sort</c> and <c>filter</c>.</summary>
    public static FieldModel CreatedAtField { get; } = new() { Name = CreatedAt, Type = FieldType.DateTime };

    /// <summary>The actor that created the record, as a text field for a record list's <c>sort</c> and <c>filter</c>.</summary>
    public static FieldModel CreatedByField { get; } = new() { Name = CreatedBy, Type = FieldType.Text };

    /// <summary>The time the record was last changed, as a date-time field for a record list's <c>sort</c> and <c>filter</c>.</summary>
    public static FieldModel UpdatedAtField { get; } = new() { Name = UpdatedAt, Type = FieldType.DateTime };

    /// <summary>The actor that last changed the record, as a text field for a record list's <c>sort</c> and <c>filter</c>.</summary>
    public static FieldModel UpdatedByField { get; } = new() { Name = UpdatedBy, Type = FieldType.Text };

    /// <summary>The four system fields as fixed instances. They are not fields of any entity.</summary>
    public static IReadOnlyList<FieldModel> Fields { get; } = [CreatedAtField, CreatedByField, UpdatedAtField, UpdatedByField];

    /// <summary>
    /// Whether <paramref name="field"/> is one of the fixed instances in <see cref="Fields"/>. It compares by reference,
    /// because <see cref="FieldModel"/> has value equality and an old entity field may share a system field's name.
    /// </summary>
    public static bool IsSystemField(FieldModel field) => Fields.Any(candidate => ReferenceEquals(candidate, field));
}
