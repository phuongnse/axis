using System.Diagnostics.CodeAnalysis;
using Axis.Configuration.Model;

namespace Axis.Data.Records;

/// <summary>
/// The order of a record list: one declared field, or one of the system fields when the caller opts in, ascending or descending.
/// </summary>
public sealed record RecordSort(FieldModel Field, bool Descending)
{
    /// <summary>
    /// Parses a declared field name, optionally preceded by one <c>-</c> for descending order.
    /// Only a field with a column can be sorted on, so a child collection is no sort. A sensitive
    /// field is no sort either, because its stored value is encrypted.
    /// The name is matched exactly; <see cref="EntityModel.TryGetField"/> ignores letter case.
    /// The system fields are no sort here, as for a platform list.
    /// </summary>
    public static bool TryParse(string text, EntityModel entity, [NotNullWhen(true)] out RecordSort? sort) =>
        TryParse(text, entity, systemFields: false, out sort);

    /// <summary>
    /// As the overload without <paramref name="systemFields"/>. When it is <see langword="true"/> and no field of the entity
    /// has the name, an exact match of <c>createdAt</c>, <c>createdBy</c>, <c>updatedAt</c> or <c>updatedBy</c> is a sort too,
    /// see <c>docs/reference/record-api.md#paging-and-sorting</c>.
    /// </summary>
    public static bool TryParse(string text, EntityModel entity, bool systemFields, [NotNullWhen(true)] out RecordSort? sort)
    {
        ArgumentNullException.ThrowIfNull(text);
        ArgumentNullException.ThrowIfNull(entity);

        var descending = text.StartsWith('-');
        var name = descending ? text[1..] : text;
        var field = RecordQueries.Columns(entity).FirstOrDefault(candidate => !candidate.Sensitive && string.Equals(candidate.Name, name, StringComparison.Ordinal));
        if (field is null && systemFields)
        {
            field = SystemFields.Fields.FirstOrDefault(candidate => string.Equals(candidate.Name, name, StringComparison.Ordinal));
        }

        sort = field is null ? null : new RecordSort(field, descending);
        return sort is not null;
    }
}
