using System.Text.Json.Nodes;
using Axis.Data.Audit;
using Axis.Data.Profiles;
using Axis.Data.Records;
using Npgsql;

namespace Axis.Server.Records;

/// <summary>
/// Adds <c>labels.updatedBy</c> to the records of a read or a list, see
/// <see href="docs/reference/record-api.md#system-fields">system fields</see>: the display name of the actor of the
/// last change, from the actor's user profile, else the name the actor's newest audit record on the record stored.
/// It is left out for <c>system</c>, for an actor with no name and for a record whose system fields are hidden.
/// </summary>
internal static class RecordUpdaterNames
{
    internal const string Label = "updatedBy";

    /// <summary>
    /// <paramref name="records"/>, each with the label when its actor has a name. A record with no <c>updatedBy</c>,
    /// such as one the user may not read, is kept as it is. The profile names are read in one query, and the stored
    /// names in one more only for the actors with no profile.
    /// </summary>
    public static async Task<IReadOnlyList<Record>> ApplyAsync(
        NpgsqlConnection connection, Guid entityId, IReadOnlyList<Record> records, CancellationToken cancellationToken)
    {
        var actors = records
            .Where(record => record.UpdatedBy is { } actor && actor != "system")
            .ToDictionary(record => record.Id, record => record.UpdatedBy!);
        if (actors.Count == 0)
        {
            return records;
        }

        var profiles = await UserProfiles.FindDisplayNamesAsync(connection, [.. actors.Values.Distinct(StringComparer.Ordinal)], cancellationToken);
        var unnamed = actors.Where(pair => !profiles.ContainsKey(pair.Value)).ToDictionary(pair => pair.Key, pair => pair.Value);
        var stored = await AuditRecords.FindStoredActorNamesAsync(connection, entityId, unnamed, cancellationToken);

        return [.. records.Select(record =>
        {
            if (!actors.TryGetValue(record.Id, out var actor))
            {
                return record;
            }

            var name = profiles.GetValueOrDefault(actor) ?? stored.GetValueOrDefault(record.Id);
            if (name is null)
            {
                return record;
            }

            var labels = new Dictionary<string, JsonNode>(record.Labels, StringComparer.Ordinal) { [Label] = JsonValue.Create(name)! };
            return record with { Labels = labels };
        })];
    }
}
