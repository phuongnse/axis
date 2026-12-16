using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace Axis.Data.Records;

/// <summary>
/// A stored record. <see cref="Values"/> holds every declared field of the entity under its
/// declared name, in declaration order; a SQL <c>NULL</c> is a <see langword="null"/> value. A
/// child collection is a <see cref="JsonArray"/> of row objects in position order, and is left
/// out of a list's records.
/// <see cref="Labels"/> maps each non-null reference field name to the display field value of the
/// referenced record, as a JSON string, in declaration order. A child collection whose child entity
/// has reference fields maps its name to a <see cref="JsonArray"/> with one object per row, in row
/// order, holding the labels of that row's references; a row without a label is <c>{}</c>. It is
/// empty when there is none. JSON writes it as <c>labels</c> after <c>values</c>.
/// <see cref="CreatedAt"/>, <see cref="CreatedBy"/>, <see cref="UpdatedAt"/> and <see cref="UpdatedBy"/> are the
/// <see href="docs/reference/record-api.md#system-fields">system fields</see> of the record. The times are UTC with
/// six fraction digits and <c>Z</c>. A <see langword="null"/> one is hidden, and JSON leaves it out. JSON writes them
/// after <c>version</c>.
/// </summary>
public sealed record Record(
    [property: JsonPropertyOrder(0)] Guid Id,
    [property: JsonPropertyOrder(1)] long Version,
    [property: JsonPropertyOrder(6)] IReadOnlyDictionary<string, JsonNode?> Values,
    [property: JsonPropertyOrder(7)] IReadOnlyDictionary<string, JsonNode> Labels)
{
    /// <summary>When the record was created, or null when the user may not see it.</summary>
    [JsonPropertyOrder(2)]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CreatedAt { get; init; }

    /// <summary>The actor that created the record, or null when the user may not see it.</summary>
    [JsonPropertyOrder(3)]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CreatedBy { get; init; }

    /// <summary>When the record was last changed, or null when the user may not see it.</summary>
    [JsonPropertyOrder(4)]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? UpdatedAt { get; init; }

    /// <summary>The actor that last changed the record, or null when the user may not see it.</summary>
    [JsonPropertyOrder(5)]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? UpdatedBy { get; init; }
}

/// <summary>
/// One page of records and the number of records that match, which is <see langword="null"/> when
/// the count ran past the query timeout.
/// </summary>
public sealed record RecordPage(IReadOnlyList<Record> Items, long? TotalCount);
