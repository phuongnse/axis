using System.Text.Json.Nodes;
using Npgsql;
using NpgsqlTypes;

namespace Axis.Processes.Instances;

/// <summary>
/// Writes the event occurrences that <c>raiseEvent</c> steps raise over a connection to a tenant
/// database, reads one back for its delivery, and finds the occurrences a <c>waitEvent</c> step has
/// not used yet. An occurrence is stored even when no trigger listens.
/// </summary>
internal static class ProcessEvents
{
    /// <summary>Inserts <paramref name="occurrence"/>. It is raised at the transaction's time.</summary>
    internal static async Task InsertAsync(NpgsqlTransaction transaction, NewEvent occurrence, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO axis.events
                (id, application_id, event, release_id, entity_id, subject_id, payload, process_instance_id, accountable_user, raised_at)
            VALUES (@id, @application, @event, @release, @entity, @subject, @payload, @instance, @user, now())
            """,
            transaction.Connection ?? throw new ArgumentException("The transaction is completed.", nameof(transaction)),
            transaction);
        command.Parameters.AddWithValue("id", occurrence.Id);
        command.Parameters.AddWithValue("application", occurrence.ApplicationId);
        command.Parameters.AddWithValue("event", occurrence.Event);
        command.Parameters.AddWithValue("release", occurrence.ReleaseId);
        command.Parameters.AddWithValue("entity", occurrence.EntityId);
        command.Parameters.AddWithValue("subject", occurrence.SubjectId);
        command.Parameters.Add(new NpgsqlParameter("payload", NpgsqlDbType.Jsonb) { Value = occurrence.Payload.ToJsonString() });
        command.Parameters.AddWithValue("instance", (object?)occurrence.ProcessInstanceId ?? DBNull.Value);
        command.Parameters.Add(new NpgsqlParameter("user", NpgsqlDbType.Text) { Value = (object?)occurrence.AccountableUser ?? DBNull.Value });
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>The read of one occurrence by its id, with its parameter <c>@id</c>.</summary>
    internal const string LoadSql = "SELECT application_id, event, entity_id, subject_id, payload::text, accountable_user FROM axis.events WHERE id = @id";

    /// <summary>Returns the occurrence <paramref name="id"/>, or <see langword="null"/> when there is none.</summary>
    internal static async Task<StoredEvent?> LoadAsync(NpgsqlTransaction transaction, Guid id, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            LoadSql,
            transaction.Connection ?? throw new ArgumentException("The transaction is completed.", nameof(transaction)),
            transaction);
        command.Parameters.AddWithValue("id", id);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return new StoredEvent(
            id,
            reader.GetGuid(0),
            reader.GetString(1),
            reader.GetGuid(2),
            reader.GetGuid(3),
            JsonNode.Parse(reader.GetString(4)) as JsonObject ?? [],
            reader.IsDBNull(5) ? null : reader.GetString(5));
    }

    /// <summary>
    /// Returns the occurrences of any of the events about the record that the instance has not used,
    /// earliest first, with the event names compared ignoring letter case. Only occurrences raised at or after the instance's creation count.
    /// </summary>
    internal static async Task<IReadOnlyList<StoredEvent>> FindUnmatchedAsync(
        NpgsqlTransaction transaction,
        Guid instanceId,
        Guid applicationId,
        Guid entityId,
        Guid subjectId,
        IReadOnlyCollection<string> eventNames,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            SELECT e.id, e.application_id, e.event, e.entity_id, e.subject_id, e.payload::text, e.accountable_user
            FROM axis.events e
            WHERE e.application_id = @application
              AND e.entity_id = @entity
              AND e.subject_id = @subject
              AND lower(e.event) = ANY(@events)
              AND e.raised_at >= (SELECT created_at FROM axis.process_instances WHERE id = @instance)
              AND NOT EXISTS (
                  SELECT 1 FROM axis.process_event_matches m
                  WHERE m.process_instance_id = @instance AND m.event_id = e.id)
            ORDER BY e.raised_at, e.id
            """,
            transaction.Connection ?? throw new ArgumentException("The transaction is completed.", nameof(transaction)),
            transaction);
        command.Parameters.AddWithValue("application", applicationId);
        command.Parameters.AddWithValue("entity", entityId);
        command.Parameters.AddWithValue("subject", subjectId);
        command.Parameters.AddWithValue("events", eventNames.Select(name => name.ToLowerInvariant()).ToArray());
        command.Parameters.AddWithValue("instance", instanceId);
        List<StoredEvent> found = [];
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            found.Add(new StoredEvent(
                reader.GetGuid(0),
                reader.GetGuid(1),
                reader.GetString(2),
                reader.GetGuid(3),
                reader.GetGuid(4),
                JsonNode.Parse(reader.GetString(5)) as JsonObject ?? [],
                reader.IsDBNull(6) ? null : reader.GetString(6)));
        }

        return found;
    }

    /// <summary>Records that the instance's <paramref name="step"/> used the occurrence <paramref name="eventId"/>.</summary>
    internal static async Task InsertMatchAsync(NpgsqlTransaction transaction, Guid instanceId, Guid eventId, string step, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            "INSERT INTO axis.process_event_matches (process_instance_id, event_id, step, matched_at) VALUES (@instance, @event, @step, now())",
            transaction.Connection ?? throw new ArgumentException("The transaction is completed.", nameof(transaction)),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.AddWithValue("event", eventId);
        command.Parameters.AddWithValue("step", step);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>
    /// Records that the instance's <paramref name="step"/> used the occurrence <paramref name="eventId"/>, unless
    /// the instance used it before. Returns <see langword="false"/> when it did.
    /// </summary>
    internal static async Task<bool> TryInsertMatchAsync(NpgsqlTransaction transaction, Guid instanceId, Guid eventId, string step, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO axis.process_event_matches (process_instance_id, event_id, step, matched_at)
            VALUES (@instance, @event, @step, now())
            ON CONFLICT (process_instance_id, event_id) DO NOTHING
            """,
            transaction.Connection ?? throw new ArgumentException("The transaction is completed.", nameof(transaction)),
            transaction);
        command.Parameters.AddWithValue("instance", instanceId);
        command.Parameters.AddWithValue("event", eventId);
        command.Parameters.AddWithValue("step", step);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }
}

/// <summary>An event occurrence that a <c>raiseEvent</c> step raises about its subject record.</summary>
/// <param name="Id">The event's id, a version 7 UUID.</param>
/// <param name="Event">The event's declared name.</param>
/// <param name="ReleaseId">The release the raising instance is pinned to.</param>
/// <param name="EntityId">The event's entity.</param>
/// <param name="SubjectId">The record the occurrence names.</param>
/// <param name="Payload">The evaluated payload, keyed by the payload fields' declared names.</param>
/// <param name="ProcessInstanceId">The instance that raised the occurrence, or null when an endpoint without a process raised it.</param>
/// <param name="AccountableUser">The user who answers for the occurrence, which an event trigger starts its instance with, or null when no person does.</param>
internal sealed record NewEvent(
    Guid Id,
    Guid ApplicationId,
    string Event,
    Guid ReleaseId,
    Guid EntityId,
    Guid SubjectId,
    JsonObject Payload,
    Guid? ProcessInstanceId,
    string? AccountableUser);

/// <summary>A stored event occurrence, as its delivery reads it.</summary>
/// <param name="Event">The event's declared name, as the release that raised it declares it.</param>
/// <param name="EntityId">The event's entity.</param>
/// <param name="SubjectId">The record the occurrence names.</param>
/// <param name="Payload">The stored payload, keyed by the payload fields' declared names.</param>
/// <param name="AccountableUser">The user who answers for the occurrence, which an event trigger starts its instance with, or null when no person does.</param>
internal sealed record StoredEvent(Guid Id, Guid ApplicationId, string Event, Guid EntityId, Guid SubjectId, JsonObject Payload, string? AccountableUser);
