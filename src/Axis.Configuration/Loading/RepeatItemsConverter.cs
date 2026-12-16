using System.Text.Json;
using System.Text.Json.Serialization;
using Axis.Configuration.Resources;

namespace Axis.Configuration.Loading;

/// <summary>
/// Reads the <c>forEach</c> of a <c>repeat</c> step, which is the name of a field or an object with a
/// <c>dataSource</c>. The schema has already checked its shape.
/// </summary>
internal sealed class RepeatItemsConverter : JsonConverter<RepeatItemsDefinition>
{
    public override RepeatItemsDefinition Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        if (reader.TokenType == JsonTokenType.String)
        {
            return new() { Field = reader.GetString() };
        }

        using var document = JsonDocument.ParseValue(ref reader);
        var element = document.RootElement;
        if (element.ValueKind != JsonValueKind.Object || !element.TryGetProperty("dataSource", out var dataSource) || dataSource.ValueKind != JsonValueKind.String)
        {
            throw new JsonException("Expected a name or an object with 'dataSource'.");
        }

        return new() { DataSource = dataSource.GetString() };
    }

    public override void Write(Utf8JsonWriter writer, RepeatItemsDefinition value, JsonSerializerOptions options)
    {
        if (value.DataSource is null)
        {
            writer.WriteStringValue(value.Field);
            return;
        }

        writer.WriteStartObject();
        writer.WriteString("dataSource", value.DataSource);
        writer.WriteEndObject();
    }
}
