using System.Globalization;
using Axis.Configuration.Model;
using Axis.Data.Files;
using Axis.Data.Naming;
using Npgsql;
using NpgsqlTypes;
using Messages = Axis.Data.Records.RecordInputMessages;

namespace Axis.Data.Records;

/// <summary>
/// Creates, updates and deletes records of an entity table over a tenant connection. Every
/// identifier comes from <see cref="EntityNaming"/> and is quoted, and every value is a typed
/// parameter. Storage failures the request can cause become a <see cref="RecordWriteResult"/> or
/// <see cref="RecordDeleteResult"/> that never names a table, column or constraint.
/// Every create and update first runs the entity's core validations, when a module contract gives it
/// some: each must be <c>true</c> on the record as it will be stored, or the write is
/// <see cref="RecordWriteOutcome.Invalid"/>. They run after the entity's own validations, which the callers
/// run first. Every write then follows the entity's lifecycle, when a module contract gives it one: a create only in
/// an initial state, a state change only along a transition whose guard is <c>true</c>, and a delete
/// only in a deletable state. The checks sit in <see cref="CreateAsync"/>, <see cref="UpdateAsync"/>
/// and <see cref="DeleteAsync"/>, so <see cref="SetAsync"/> and <see cref="CreateFromAsync"/> reach it
/// through them. A refusal is <see cref="RecordWriteOutcome.LifecycleRefused"/> or
/// <see cref="RecordDeleteOutcome.LifecycleRefused"/> and writes nothing.
/// An update that makes a transition ends with its effects: after the record is stored, each effect of the
/// transition creates its record, in declaration order. Only an update runs effects, so effects never chain.
/// An effect that cannot be written is <see cref="RecordWriteOutcome.EffectRefused"/>, and the caller's
/// rollback leaves nothing of the write.
/// </summary>
public static class RecordCommands
{
    private const string ValuesPointer = "/values/";

    /// <summary>The alias of the written row, read back with its labels in the same statement.</summary>
    private const string WriteAlias = "w";

    /// <summary>
    /// Inserts a record with version 1, stamped with <paramref name="releaseId"/>, the release that
    /// computed its stored values, holding <paramref name="values"/> and SQL <c>NULL</c> or the
    /// column default for every other field, and the rows of each collection in
    /// <paramref name="rows"/>, and the set of each references field in <paramref name="links"/>.
    /// Its id is <paramref name="id"/>, such as a seed record's fixed id,
    /// or a new version 7 id when <paramref name="id"/> is not given. Each field that names a
    /// sequence gets the sequence's next number, taken after the reference check so a refused
    /// create returns before it touches a counter. The caller must hold a transaction when
    /// <paramref name="rows"/> or <paramref name="links"/> is not empty or the entity has a sequence field, and roll it back
    /// unless the record is <see cref="RecordWriteOutcome.Written"/>, which hands the number back.
    /// A file value also needs the caller's transaction: the file is attached to the record after the
    /// reference check. It must be a pending file that <paramref name="uploader"/> uploaded for the same
    /// entity and field path. Without an <paramref name="uploader"/> nothing attaches, so any file id is
    /// <see cref="RecordWriteOutcome.Invalid"/>. A core validation of the entity's module contract that is
    /// not <c>true</c> is <see cref="RecordWriteOutcome.Invalid"/> too, checked first. A create outside an
    /// initial state of the entity's lifecycle is <see cref="RecordWriteOutcome.LifecycleRefused"/>, checked next.
    /// </summary>
    /// <param name="context">Who answers for the write and the task decision that led to it. The contract checks will read it.</param>
    public static async Task<RecordWriteResult> CreateAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        EntityModel entity,
        Guid releaseId,
        RecordWriteContext context,
        IReadOnlyList<RecordValue> values,
        IReadOnlyList<RecordRows> rows,
        IReadOnlyList<RecordLinks>? links = null,
        Guid? id = null,
        string? uploader = null,
        RecordCipher? cipher = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(application);
        ArgumentNullException.ThrowIfNull(entity);
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(values);
        ArgumentNullException.ThrowIfNull(rows);
        links ??= [];

        var recordId = id ?? Guid.CreateVersion7();
        if (await RecordCoreValidations.CheckCreateAsync(connection, application, entity, recordId, values, rows, links, context, cipher, cancellationToken) is { } coreFailure)
        {
            return coreFailure;
        }

        if (RecordLifecycle.CheckCreate(entity, values) is { } lifecycleRefusal)
        {
            return lifecycleRefusal;
        }

        if (await FindMissingReferencesAsync(connection, values, rows, links, cancellationToken) is { } missing)
        {
            return missing;
        }

        if (await AttachFilesAsync(connection, application, entity, recordId, uploader, values, rows, cancellationToken) is { } refused)
        {
            return refused;
        }

        values = await WithSequenceNumbersAsync(connection, application, entity, values, cancellationToken);
        var sealedValues = await RecordCipher.SealAsync(cipher, entity, recordId, values, cancellationToken);
        await using var command = new NpgsqlCommand { Connection = connection };
        command.Parameters.AddWithValue("id", recordId);
        command.Parameters.AddWithValue("release", releaseId);
        command.Parameters.AddWithValue("actor", context.Actor);

        // A create stamps the start time of the transaction and the actor of its audit record, in the created
        // and updated columns, as docs/reference/entity-tables.md#tables-and-columns says.
        var columns = new List<string>
        {
            EntityNaming.Quote(EntityNaming.IdColumn),
            EntityNaming.Quote(EntityNaming.VersionColumn),
            EntityNaming.Quote(EntityNaming.ComputedReleaseColumn),
            EntityNaming.Quote(EntityNaming.CreatedAtColumn),
            EntityNaming.Quote(EntityNaming.CreatedByColumn),
            EntityNaming.Quote(EntityNaming.UpdatedAtColumn),
            EntityNaming.Quote(EntityNaming.UpdatedByColumn),
        };
        var placeholders = new List<string> { "@id", "1", "@release", "now()", "@actor", "now()", "@actor" };
        for (var index = 0; index < sealedValues.Count; index++)
        {
            columns.Add(EntityNaming.Quote(sealedValues[index].Column));
            placeholders.Add(AddValue(command, index, sealedValues[index].Value));
        }

        command.CommandText = WithLabels(
            entity,
            $"INSERT INTO {RecordQueries.Table(entity)} ({string.Join(", ", columns)}) VALUES ({string.Join(", ", placeholders)}) RETURNING *");
        var result = await WriteAsync(command, entity, cipher, cancellationToken)
            ?? throw new InvalidOperationException("The insert returned no row.");
        return await WriteRowsAsync(connection, application, entity, result, rows, links, replace: false, cipher, cancellationToken);
    }

    /// <summary>
    /// Sets <paramref name="values"/> on the record with <paramref name="id"/>, replaces all the
    /// rows of each collection in <paramref name="rows"/>, and increments its version, when its
    /// version is <paramref name="version"/>. It stamps the record with <paramref name="releaseId"/>, the
    /// release that computed its stored values, only when <paramref name="rows"/> holds every collection
    /// whose child entity has computed fields, because the rows of a collection that is left out are not
    /// computed again. Otherwise it keeps the stamp when it already is <paramref name="releaseId"/> and
    /// sets it to <c>NULL</c> when it is not, which means the record is not known to be up to date.
    /// Each references field in <paramref name="links"/> has its whole set replaced.
    /// Fields and collections not named are left untouched;
    /// no values, no rows and no links only increments the version. The caller must hold a transaction when
    /// <paramref name="rows"/> or <paramref name="links"/> is not empty, and roll it back unless the record is
    /// <see cref="RecordWriteOutcome.Written"/>.
    /// A file value also needs the caller's transaction: the file is attached to the record after the
    /// reference check. It must be a pending file that <paramref name="uploader"/> uploaded for the same
    /// entity and field path, or a file already attached to this record at that path, which is kept.
    /// Without an <paramref name="uploader"/> nothing new attaches, so any other file id is
    /// <see cref="RecordWriteOutcome.Invalid"/>. After a write, a file that the record no longer holds
    /// at a written file field, or at the file field of a written collection, becomes <c>deleted</c>
    /// in the caller's transaction. An update of an entity with core validations reads the stored record
    /// first, and is <see cref="RecordWriteOutcome.Invalid"/> when one of them is not <c>true</c> on the record
    /// as it will be stored. An update that sends the lifecycle's state field and changes the state
    /// reads the stored record, and is <see cref="RecordWriteOutcome.LifecycleRefused"/> unless a
    /// transition from the stored state to the new one has a guard that is <c>true</c>, or has none.
    /// After the record is stored, each effect of that transition creates its record, in declaration order,
    /// as <see cref="CreateFromAsync"/> does, with the accountable user as its creator and no grant check.
    /// The caller must hold a transaction when the entity's contract has effects, and roll it back unless the
    /// record is <see cref="RecordWriteOutcome.Written"/>. An effect that cannot be written is
    /// <see cref="RecordWriteOutcome.EffectRefused"/>, which names the effect in its point. A written result lists
    /// the records the effects created in <see cref="RecordWriteResult.Effects"/>.
    /// </summary>
    /// <param name="context">Who answers for the write and the task decision that led to it. A contract guard and an effect read it through <c>accountableUser()</c> and <c>decisionTask()</c>.</param>
    public static async Task<RecordWriteResult> UpdateAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        EntityModel entity,
        Guid releaseId,
        RecordWriteContext context,
        Guid id,
        long version,
        IReadOnlyList<RecordValue> values,
        IReadOnlyList<RecordRows> rows,
        IReadOnlyList<RecordLinks>? links = null,
        string? uploader = null,
        RecordCipher? cipher = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(application);
        ArgumentNullException.ThrowIfNull(entity);
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(values);
        ArgumentNullException.ThrowIfNull(rows);
        links ??= [];

        if (await RecordCoreValidations.CheckUpdateAsync(connection, application, entity, id, version, values, rows, links, context, cipher, cancellationToken) is { } coreFailure)
        {
            return coreFailure;
        }

        var lifecycle = await RecordLifecycle.CheckUpdateAsync(connection, application, entity, id, version, values, rows, links, context, cipher, cancellationToken);
        if (lifecycle.Refusal is { } lifecycleRefusal)
        {
            return lifecycleRefusal;
        }

        if (await FindMissingReferencesAsync(connection, values, rows, links, cancellationToken) is { } missing)
        {
            return missing;
        }

        if (await AttachFilesAsync(connection, application, entity, id, uploader, values, rows, cancellationToken) is { } refused)
        {
            return refused;
        }

        var sealedValues = await RecordCipher.SealAsync(cipher, entity, id, values, cancellationToken);
        var table = RecordQueries.Table(entity);
        var idColumn = EntityNaming.Quote(EntityNaming.IdColumn);
        var versionColumn = EntityNaming.Quote(EntityNaming.VersionColumn);
        await using var command = new NpgsqlCommand { Connection = connection };
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("version", version);
        command.Parameters.AddWithValue("release", releaseId);
        command.Parameters.AddWithValue("actor", context.Actor);
        var assignments = new List<string>();
        for (var index = 0; index < sealedValues.Count; index++)
        {
            assignments.Add($"{EntityNaming.Quote(sealedValues[index].Column)} = {AddValue(command, index, sealedValues[index].Value)}");
        }

        var stamp = EntityNaming.Quote(EntityNaming.ComputedReleaseColumn);
        var recomputesEveryRow = entity.Fields
            .Where(field => field.Type == FieldType.ChildCollection && application.FindEntity(field.Target!.Id) is { HasComputedFields: true })
            .All(field => rows.Any(collection => collection.Collection.Name == field.Name));
        assignments.Add(recomputesEveryRow ? $"{stamp} = @release" : $"{stamp} = CASE WHEN {stamp} = @release THEN @release END");
        assignments.Add($"{versionColumn} = {versionColumn} + 1");

        // An update, also one with empty values, stamps the updated pair only.
        assignments.Add($"{EntityNaming.Quote(EntityNaming.UpdatedAtColumn)} = now()");
        assignments.Add($"{EntityNaming.Quote(EntityNaming.UpdatedByColumn)} = @actor");
        command.CommandText = WithLabels(
            entity,
            $"UPDATE {table} SET {string.Join(", ", assignments)} WHERE {idColumn} = @id AND {versionColumn} = @version RETURNING *");
        if (await WriteAsync(command, entity, cipher, cancellationToken) is { } result)
        {
            var written = await WriteRowsAsync(connection, application, entity, result, rows, links, replace: true, cipher, cancellationToken);
            if (written.Outcome == RecordWriteOutcome.Written)
            {
                await MarkReplacedFilesAsync(connection, application, id, values, rows, cancellationToken);
                if (lifecycle is { Transition: { } transition, Stored: { } before } && written.Record is { } after)
                {
                    var (refusal, created) = await RecordEffects.RunAsync(connection, application, entity, releaseId, context, transition, before, after, cipher, cancellationToken);
                    return refusal ?? written with { Effects = created };
                }
            }

            return written;
        }

        // One UPDATE cannot tell an unknown id from a stale version, so the id decides.
        return await ExistsAsync(connection, table, id, cancellationToken)
            ? new RecordWriteResult(RecordWriteOutcome.StaleVersion)
            : new RecordWriteResult(RecordWriteOutcome.NotFound);
    }

    /// <summary>
    /// Sets fields of the <paramref name="stored"/> record to values an expression gave, as a
    /// record update does, and writes it at the stored version. Each value must fit its field's
    /// column, and a <c>null</c> for a required field is refused. Then the computed fields are
    /// recomputed over the stored record with the values on top, and the validations run. A value
    /// that does not fit, a computed field that cannot be computed and a failed validation are
    /// <see cref="RecordWriteOutcome.Invalid"/>, keyed <c>/values/&lt;field&gt;</c>, and write
    /// nothing. Read <paramref name="stored"/> with its rows, inside the caller's transaction, and
    /// lock it first with <see cref="LockAsync"/> so it is the latest version. Roll the
    /// transaction back unless the record is <see cref="RecordWriteOutcome.Written"/>.
    /// </summary>
    /// <param name="releaseId">The release the caller runs on, which the written record is stamped with.</param>
    /// <param name="context">Who answers for the write and the task decision that led to it. The contract checks will read it.</param>
    /// <param name="values">Each field to set with its value, as the expression interpreter gives it.</param>
    /// <param name="now">The start time of the caller's transaction, which <c>now()</c> gives in a validation.</param>
    public static async Task<RecordWriteResult> SetAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        EntityModel entity,
        Guid releaseId,
        RecordWriteContext context,
        Record stored,
        IReadOnlyList<KeyValuePair<FieldModel, object?>> values,
        DateTimeOffset now,
        RecordCipher? cipher = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(application);
        ArgumentNullException.ThrowIfNull(entity);
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(stored);
        ArgumentNullException.ThrowIfNull(values);

        var errors = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
        var converted = new List<RecordValue>();
        foreach (var (field, value) in values)
        {
            RecordValue? recordValue = null;
            var message = value is null && field.Required
                ? Messages.Required
                : RecordComputer.ToRecordValue(field, value, out recordValue);
            if (message is not null)
            {
                errors[ValuesPointer + field.Name] = [message];
            }
            else
            {
                converted.Add(recordValue!);
            }
        }

        if (errors.Count > 0)
        {
            return new RecordWriteResult(RecordWriteOutcome.Invalid, Errors: errors);
        }

        var matched = await RecordMatcher.WithMatchesAsync(connection, application, entity, converted, stored, cancellationToken);
        var computed = RecordComputer.ComputeUpdate(application, entity, stored, matched, []);
        if (computed.Errors is { } computeErrors)
        {
            return new RecordWriteResult(RecordWriteOutcome.Invalid, Errors: computeErrors);
        }

        var sets = entity.Validations.Count > 0
            ? await RecordSets.ReadAsync(connection, application, entity, stored, [], cancellationToken, cipher)
            : RecordSets.Empty;
        if (RecordValidator.ValidateUpdate(application, entity, stored, computed.Values, computed.Rows, now, sets) is { } failures)
        {
            return new RecordWriteResult(RecordWriteOutcome.Invalid, Errors: failures);
        }

        return await UpdateAsync(connection, application, entity, releaseId, context, stored.Id, stored.Version, computed.Values, computed.Rows, cipher: cipher, cancellationToken: cancellationToken);
    }

    /// <summary>
    /// Creates a record from <paramref name="values"/> the way a record API create does, inside the
    /// caller's transaction and with no grant check. Each value must fit its field's column, and a
    /// <c>null</c> for a required field is refused. The fields the values leave out get their
    /// defaults, and a required field with no value, no default, no formula, no sequence and no
    /// creator is refused. Each creator field is set to <paramref name="creatorId"/>, and stays <c>null</c> when
    /// it is <see langword="null"/>. Then the
    /// computed fields are computed, the validations run and the record is inserted with its
    /// sequence numbers. A value that does not fit, a missing required field, a computed field that
    /// cannot be computed and a failed validation are <see cref="RecordWriteOutcome.Invalid"/>, keyed
    /// <c>/values/&lt;field&gt;</c>, and write nothing. Roll the transaction back unless the record
    /// is <see cref="RecordWriteOutcome.Written"/>, which hands the sequence numbers back.
    /// </summary>
    /// <param name="releaseId">The release the caller runs on, which the written record is stamped with.</param>
    /// <param name="context">Who answers for the write and the task decision that led to it. The contract checks will read it.</param>
    /// <param name="values">Each field to set with its value, as the expression interpreter gives it.</param>
    /// <param name="creatorId">The id the creator fields are set to, or <see langword="null"/> to leave them <c>null</c>.</param>
    /// <param name="now">The start time of the caller's transaction, which <c>now()</c> gives in a default and a validation.</param>
    public static async Task<RecordWriteResult> CreateFromAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        EntityModel entity,
        Guid releaseId,
        RecordWriteContext context,
        IReadOnlyList<KeyValuePair<FieldModel, object?>> values,
        string? creatorId,
        DateTimeOffset now,
        RecordCipher? cipher = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(application);
        ArgumentNullException.ThrowIfNull(entity);
        ArgumentNullException.ThrowIfNull(context);
        ArgumentNullException.ThrowIfNull(values);

        var errors = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
        var converted = new List<RecordValue>();
        foreach (var (field, value) in values)
        {
            RecordValue? recordValue = null;
            var message = value is null && field.Required
                ? Messages.Required
                : RecordComputer.ToRecordValue(field, value, out recordValue);
            if (message is not null)
            {
                errors[ValuesPointer + field.Name] = [message];
            }
            else
            {
                converted.Add(recordValue!);
            }
        }

        if (errors.Count > 0)
        {
            return new RecordWriteResult(RecordWriteOutcome.Invalid, Errors: errors);
        }

        var defaults = RecordDefaults.Apply(entity, converted, now, application.TimeZone);
        if (defaults.Errors is { } defaultErrors)
        {
            return new RecordWriteResult(RecordWriteOutcome.Invalid, Errors: defaultErrors);
        }

        // A record API create refuses a required field it leaves out, and so does this. The fields a
        // default, a formula, a sequence or the creator fills are not left out.
        var given = defaults.Values.Select(value => value.Field.Name).ToHashSet(StringComparer.Ordinal);
        foreach (var field in RecordQueries.Columns(entity).Where(field => field.Required && !field.IsComputed && field.Sequence is null && !field.Creator))
        {
            if (field.Default is null && !given.Contains(field.Name))
            {
                errors[ValuesPointer + field.Name] = [Messages.Required];
            }
        }

        if (errors.Count > 0)
        {
            return new RecordWriteResult(RecordWriteOutcome.Invalid, Errors: errors);
        }

        var matched = await RecordMatcher.WithMatchesAsync(connection, application, entity, RecordCreator.WithCreator(entity, defaults.Values, creatorId), null, cancellationToken);
        var computed = RecordComputer.ComputeCreate(application, entity, matched, []);
        if (computed.Errors is { } computeErrors)
        {
            return new RecordWriteResult(RecordWriteOutcome.Invalid, Errors: computeErrors);
        }

        if (RecordValidator.ValidateCreate(application, entity, computed.Values, computed.Rows, now) is { } failures)
        {
            return new RecordWriteResult(RecordWriteOutcome.Invalid, Errors: failures);
        }

        return await CreateAsync(connection, application, entity, releaseId, context, computed.Values, computed.Rows, cipher: cipher, cancellationToken: cancellationToken);
    }

    /// <summary>
    /// Locks the row of the record with <paramref name="id"/> until the caller's transaction ends,
    /// so a read after it sees the latest version and a concurrent write waits. Returns
    /// <see langword="false"/> when there is no such record.
    /// </summary>
    public static async Task<bool> LockAsync(NpgsqlConnection connection, EntityModel entity, Guid id, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(entity);

        await using var command = new NpgsqlCommand(
            $"SELECT 1 FROM {RecordQueries.Table(entity)} WHERE {EntityNaming.Quote(EntityNaming.IdColumn)} = @id FOR UPDATE",
            connection);
        command.Parameters.AddWithValue("id", id);
        return await command.ExecuteScalarAsync(cancellationToken) is not null;
    }

    /// <summary>
    /// Deletes the record with <paramref name="id"/> and returns the version it had. Every file
    /// attached to it, also a file of a child row, becomes <c>deleted</c> in the same statement. A
    /// record that another record references is kept with its files and is
    /// <see cref="RecordDeleteOutcome.Referenced"/>. When the entity has a lifecycle, the stored state is
    /// read with <c>FOR UPDATE</c> first, and a state that is not deletable is
    /// <see cref="RecordDeleteOutcome.LifecycleRefused"/>.
    /// </summary>
    /// <param name="context">Who answers for the write and the task decision that led to it. The contract checks will read it.</param>
    public static async Task<RecordDeleteResult> DeleteAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        EntityModel entity,
        RecordWriteContext context,
        Guid id,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(application);
        ArgumentNullException.ThrowIfNull(entity);
        ArgumentNullException.ThrowIfNull(context);

        if (await RecordLifecycle.CheckDeleteAsync(connection, entity, id, cancellationToken) is { } lifecycleRefusal)
        {
            return lifecycleRefusal;
        }

        var versionColumn = EntityNaming.Quote(EntityNaming.VersionColumn);
        await using var command = new NpgsqlCommand(
            $"""
            WITH "d" AS (DELETE FROM {RecordQueries.Table(entity)} WHERE {EntityNaming.Quote(EntityNaming.IdColumn)} = @id RETURNING {versionColumn}),
            "f" AS (UPDATE "axis"."files" SET "state" = 'deleted'
                    WHERE "application_id" = @application AND "owner_record_id" = @id AND "state" = 'attached'
                      AND EXISTS (SELECT 1 FROM "d"))
            SELECT {versionColumn} FROM "d"
            """,
            connection);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("application", application.Manifest.Id);
        try
        {
            return await command.ExecuteScalarAsync(cancellationToken) is long version
                ? new RecordDeleteResult(RecordDeleteOutcome.Deleted, version)
                : new RecordDeleteResult(RecordDeleteOutcome.NotFound);
        }
        // The violated constraint belongs to the referencing table, which may be another entity.
        catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.ForeignKeyViolation)
        {
            return new RecordDeleteResult(RecordDeleteOutcome.Referenced);
        }
    }

    /// <summary>
    /// Adds the next number of each sequence field to <paramref name="values"/>, which never
    /// holds one: the parser refuses it. The year is the local year in the application's time zone at
    /// the transaction time, read once, so the period a number is counted in and the year it shows are the same.
    /// </summary>
    private static async Task<IReadOnlyList<RecordValue>> WithSequenceNumbersAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        EntityModel entity,
        IReadOnlyList<RecordValue> values,
        CancellationToken cancellationToken)
    {
        var sequenceFields = RecordQueries.Columns(entity).Where(field => field.Sequence is not null).ToList();
        if (sequenceFields.Count == 0)
        {
            return values;
        }

        var now = await RecordQueries.TransactionTimeAsync(connection, cancellationToken);
        var numbered = new List<RecordValue>(values);
        foreach (var field in sequenceFields)
        {
            var number = await SequenceCounters.NextAsync(connection, application.Manifest.Id, field.Sequence!, now, application.TimeZone, cancellationToken);
            numbered.Add(new RecordValue(field, number));
        }

        return numbered;
    }

    /// <summary>
    /// After the owner's write, inserts the rows of each collection in <paramref name="rows"/> one
    /// statement per row, so a violation is keyed by the row's index. With
    /// <paramref name="replace"/>, the stored rows of each collection are deleted first. Returns the
    /// record with the rows of every collection, or the first row's violation. Then it writes the set
    /// of each references field in <paramref name="links"/>, with <paramref name="replace"/> after
    /// deleting the stored set.
    /// </summary>
    private static async Task<RecordWriteResult> WriteRowsAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        EntityModel entity,
        RecordWriteResult owner,
        IReadOnlyList<RecordRows> rows,
        IReadOnlyList<RecordLinks> links,
        bool replace,
        RecordCipher? cipher,
        CancellationToken cancellationToken)
    {
        if (owner is not { Outcome: RecordWriteOutcome.Written, Record: { } record })
        {
            return owner;
        }

        var ownerColumn = EntityNaming.Quote(EntityNaming.OwnerColumn);
        foreach (var collection in rows)
        {
            var table = RecordQueries.Table(collection.Child);
            if (replace)
            {
                await using var delete = new NpgsqlCommand($"DELETE FROM {table} WHERE {ownerColumn} = @owner", connection);
                delete.Parameters.AddWithValue("owner", record.Id);
                await delete.ExecuteNonQueryAsync(cancellationToken);
            }

            for (var position = 0; position < collection.Rows.Count; position++)
            {
                // The id of the row is made before the insert, because a sensitive value is bound to it.
                var rowId = Guid.CreateVersion7();
                var sealedValues = await RecordCipher.SealAsync(cipher, collection.Child, rowId, collection.Rows[position], cancellationToken);
                await using var insert = new NpgsqlCommand { Connection = connection };
                insert.Parameters.AddWithValue("id", rowId);
                insert.Parameters.AddWithValue("owner", record.Id);
                insert.Parameters.AddWithValue("position", position);
                var columns = new List<string>
                {
                    EntityNaming.Quote(EntityNaming.IdColumn),
                    ownerColumn,
                    EntityNaming.Quote(EntityNaming.PositionColumn),
                };
                var placeholders = new List<string> { "@id", "@owner", "@position" };
                for (var index = 0; index < sealedValues.Count; index++)
                {
                    columns.Add(EntityNaming.Quote(sealedValues[index].Column));
                    placeholders.Add(AddValue(insert, index, sealedValues[index].Value));
                }

                insert.CommandText = $"INSERT INTO {table} ({string.Join(", ", columns)}) VALUES ({string.Join(", ", placeholders)})";
                try
                {
                    await insert.ExecuteNonQueryAsync(cancellationToken);
                }
                catch (PostgresException exception) when (MapRowViolation(exception, collection, position) is { } result)
                {
                    return result;
                }
            }
        }

        foreach (var set in links)
        {
            if (await WriteLinksAsync(connection, entity, record.Id, set, replace, cancellationToken) is { } failure)
            {
                return failure;
            }
        }

        return owner with { Record = await RecordQueries.WithRowsAsync(connection, application, entity, record, cipher, cancellationToken) };
    }

    /// <summary>
    /// Writes the set of one references field in the order of its ids, one position each, in one
    /// statement. With <paramref name="replace"/>, the stored set is deleted first. A target that was
    /// deleted after the reference check is a missing reference at the field. Returns null when written.
    /// </summary>
    private static async Task<RecordWriteResult?> WriteLinksAsync(
        NpgsqlConnection connection,
        EntityModel entity,
        Guid ownerId,
        RecordLinks links,
        bool replace,
        CancellationToken cancellationToken)
    {
        var junction = EntityNaming.QualifiedTable(EntityNaming.Junction(entity.Id, links.Field.Name));
        var ownerColumn = EntityNaming.Quote(EntityNaming.OwnerColumn);
        if (replace)
        {
            await using var delete = new NpgsqlCommand($"DELETE FROM {junction} WHERE {ownerColumn} = @owner", connection);
            delete.Parameters.AddWithValue("owner", ownerId);
            await delete.ExecuteNonQueryAsync(cancellationToken);
        }

        if (links.Ids.Count == 0)
        {
            return null;
        }

        await using var insert = new NpgsqlCommand(
            $"INSERT INTO {junction} ({ownerColumn}, {EntityNaming.Quote(EntityNaming.TargetColumn)}, {EntityNaming.Quote(EntityNaming.PositionColumn)}) "
            + "SELECT @owner, t.id, (t.ord - 1)::integer FROM unnest(@ids) WITH ORDINALITY AS t(id, ord)",
            connection);
        insert.Parameters.AddWithValue("owner", ownerId);
        insert.Parameters.Add(new NpgsqlParameter("ids", NpgsqlDbType.Array | NpgsqlDbType.Uuid) { Value = links.Ids.ToArray() });
        try
        {
            await insert.ExecuteNonQueryAsync(cancellationToken);
            return null;
        }
        catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.ForeignKeyViolation)
        {
            return Failure(RecordWriteOutcome.MissingReference, ValuesPointer + links.Field.Name, Messages.MissingReference);
        }
    }

    /// <summary>
    /// Wraps a write that returns its row in a data-modifying <c>WITH</c>, and selects the row and
    /// its labels from it. <c>RETURNING</c> cannot join, so this keeps the labels in the write's statement.
    /// The joins see the tables as they were before the write, so a record that references itself
    /// gets the label it had before an update that changes its display field.
    /// </summary>
    private static string WithLabels(EntityModel entity, string write)
    {
        var row = EntityNaming.Quote(WriteAlias);
        return $"WITH {row} AS ({write}) SELECT {RecordQueries.SelectList(entity, WriteAlias)} FROM {row}{RecordQueries.LabelJoins(entity, WriteAlias)}";
    }

    /// <summary>Runs the write and reads the returned row; <see langword="null"/> when no row was written.</summary>
    private static async Task<RecordWriteResult?> WriteAsync(NpgsqlCommand command, EntityModel entity, RecordCipher? cipher, CancellationToken cancellationToken)
    {
        var storedValues = new List<(FieldModel Field, byte[] Stored)>();
        Record record;
        try
        {
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            if (!await reader.ReadAsync(cancellationToken))
            {
                return null;
            }

            record = RecordQueries.ReadRecord(reader, entity, storedValues);
        }
        catch (PostgresException exception) when (MapViolation(exception, entity, ValuesPointer) is { } result)
        {
            return result;
        }

        return new RecordWriteResult(RecordWriteOutcome.Written, await RecordCipher.OpenAsync(cipher, entity, record, storedValues, cancellationToken));
    }

    /// <summary>
    /// Maps a violation in a row of a child collection like one of the owner, keyed by the row's
    /// pointer, such as <c>/values/parts/1/</c>. A foreign key of a reference field of the child is
    /// a missing reference at that cell. Any other foreign key the row violates, such as the one to
    /// its owner, is not one the model declares for the row: a schema conflict.
    /// </summary>
    private static RecordWriteResult? MapRowViolation(PostgresException exception, RecordRows collection, int position) =>
        MapViolation(exception, collection.Child, string.Create(CultureInfo.InvariantCulture, $"{ValuesPointer}{collection.Collection.Name}/{position}/"))
            ?? (exception.SqlState == PostgresErrorCodes.ForeignKeyViolation ? new RecordWriteResult(RecordWriteOutcome.SchemaConflict) : null);

    /// <summary>
    /// Maps a constraint violation to its result by the constraint names the model declares, with
    /// error keys under <paramref name="pointer"/>. The exception's column and constraint names
    /// never reach the result.
    /// </summary>
    private static RecordWriteResult? MapViolation(PostgresException exception, EntityModel entity, string pointer)
    {
        var table = EntityNaming.Table(entity.Id);
        switch (exception.SqlState)
        {
            // The pre-check missed a target removed before the write; the foreign key is the backstop.
            case PostgresErrorCodes.ForeignKeyViolation:
                var reference = entity.Fields.FirstOrDefault(field =>
                    field.Type == FieldType.Reference
                    && string.Equals(exception.ConstraintName, EntityNaming.ForeignKey(table, EntityNaming.Column(field.Name)), StringComparison.Ordinal));
                return reference is null ? null : Failure(RecordWriteOutcome.MissingReference, pointer + reference.Name, Messages.MissingReference);
            case PostgresErrorCodes.UniqueViolation:
                var unique = entity.Fields.FirstOrDefault(field =>
                    field.Unique
                    && string.Equals(exception.ConstraintName, EntityNaming.Unique(table, EntityNaming.Column(field.Name)), StringComparison.Ordinal));
                if (unique is not null)
                {
                    return Failure(RecordWriteOutcome.UniqueViolation, pointer + unique.Name, Messages.NotUnique);
                }

                // A unique index is named by its columns; the error is keyed at its first field.
                var uniqueIndex = entity.Indexes.FirstOrDefault(index =>
                    index.Unique
                    && string.Equals(exception.ConstraintName, EntityNaming.Index(table, [.. index.Fields.Select(EntityNaming.Column)]), StringComparison.Ordinal));
                return uniqueIndex is null
                    ? new RecordWriteResult(RecordWriteOutcome.SchemaConflict)
                    : Failure(RecordWriteOutcome.UniqueViolation, pointer + uniqueIndex.Fields[0], Messages.NotUnique);
            // A NOT NULL column the active model does not require, left by a failed activation.
            case PostgresErrorCodes.NotNullViolation:
                return new RecordWriteResult(RecordWriteOutcome.SchemaConflict);
            default:
                return null;
        }
    }

    /// <summary>
    /// Checks every non-null reference value of the owner and of each row of <paramref name="rows"/>;
    /// returns the errors for those that name no record, keyed by cell, such as
    /// <c>/values/lines/0/product</c>. Also checks each id of <paramref name="links"/>, keyed by its
    /// index, such as <c>/values/products/1</c>.
    /// </summary>
    private static async Task<RecordWriteResult?> FindMissingReferencesAsync(
        NpgsqlConnection connection,
        IReadOnlyList<RecordValue> values,
        IReadOnlyList<RecordRows> rows,
        IReadOnlyList<RecordLinks> links,
        CancellationToken cancellationToken)
    {
        var errors = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
        foreach (var value in values)
        {
            if (await IsMissingReferenceAsync(connection, value, cancellationToken))
            {
                errors[ValuesPointer + value.Field.Name] = [Messages.MissingReference];
            }
        }

        foreach (var collection in rows)
        {
            for (var position = 0; position < collection.Rows.Count; position++)
            {
                foreach (var value in collection.Rows[position])
                {
                    if (await IsMissingReferenceAsync(connection, value, cancellationToken))
                    {
                        errors[string.Create(CultureInfo.InvariantCulture, $"{ValuesPointer}{collection.Collection.Name}/{position}/{value.Field.Name}")] = [Messages.MissingReference];
                    }
                }
            }
        }

        foreach (var set in links)
        {
            await AddMissingLinksAsync(connection, set, errors, cancellationToken);
        }

        return errors.Count > 0 ? new RecordWriteResult(RecordWriteOutcome.MissingReference, Errors: errors) : null;
    }

    /// <summary>
    /// Attaches every non-null file value of the owner and of each row of <paramref name="rows"/> to
    /// the record <paramref name="recordId"/>, even a file of a child row, in one statement. A file
    /// that does not attach, such as an unknown, foreign or elsewhere-attached id, and a file id that
    /// an earlier cell already holds, is <see cref="RecordWriteOutcome.Invalid"/> at its cell, such
    /// as <c>/values/attachments/0/file</c>. Returns null when every file attached or there is none.
    /// </summary>
    private static async Task<RecordWriteResult?> AttachFilesAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        EntityModel entity,
        Guid recordId,
        string? uploader,
        IReadOnlyList<RecordValue> values,
        IReadOnlyList<RecordRows> rows,
        CancellationToken cancellationToken)
    {
        var errors = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
        var cells = new List<(string Pointer, Guid Id, Guid EntityId, string Path)>();
        var seen = new HashSet<Guid>();

        void Collect(RecordValue value, string pointer, Guid entityId, string path)
        {
            if (value is not { Field.Type: FieldType.File, Value: Guid file })
            {
                return;
            }

            if (seen.Add(file))
            {
                cells.Add((pointer, file, entityId, path));
            }
            else
            {
                errors[pointer] = [Messages.UnknownFile];
            }
        }

        foreach (var value in values)
        {
            Collect(value, ValuesPointer + value.Field.Name, entity.Id, value.Field.Name);
        }

        foreach (var collection in rows)
        {
            for (var position = 0; position < collection.Rows.Count; position++)
            {
                foreach (var value in collection.Rows[position])
                {
                    Collect(
                        value,
                        string.Create(CultureInfo.InvariantCulture, $"{ValuesPointer}{collection.Collection.Name}/{position}/{value.Field.Name}"),
                        collection.Child.Id,
                        $"{collection.Collection.Name}/{value.Field.Name}");
                }
            }
        }

        if (cells.Count > 0)
        {
            var attached = await FileStore.AttachAsync(
                connection,
                application.Manifest.Id,
                recordId,
                uploader,
                [.. cells.Select(cell => (cell.Id, cell.EntityId, cell.Path))],
                cancellationToken);
            foreach (var cell in cells.Where(cell => !attached.Contains(cell.Id)))
            {
                errors[cell.Pointer] = [Messages.UnknownFile];
            }
        }

        return errors.Count > 0 ? new RecordWriteResult(RecordWriteOutcome.Invalid, Errors: errors) : null;
    }

    /// <summary>
    /// After a successful write, marks <c>deleted</c> each file attached to the record at a file field
    /// of <paramref name="values"/>, or at the file field of a collection in <paramref name="rows"/>,
    /// whose id the write did not send. A collection with no rows still counts, so the files of its
    /// removed rows are marked. The paths are the ones <see cref="AttachFilesAsync"/> uses.
    /// </summary>
    private static async Task MarkReplacedFilesAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        Guid recordId,
        IReadOnlyList<RecordValue> values,
        IReadOnlyList<RecordRows> rows,
        CancellationToken cancellationToken)
    {
        var paths = new List<string>();
        var kept = new List<Guid>();

        void Collect(RecordValue value)
        {
            if (value is { Field.Type: FieldType.File, Value: Guid file })
            {
                kept.Add(file);
            }
        }

        foreach (var value in values)
        {
            if (value.Field.Type == FieldType.File)
            {
                paths.Add(value.Field.Name);
                Collect(value);
            }
        }

        foreach (var collection in rows)
        {
            paths.AddRange(RecordQueries.Columns(collection.Child)
                .Where(field => field.Type == FieldType.File)
                .Select(field => $"{collection.Collection.Name}/{field.Name}"));
            foreach (var value in collection.Rows.SelectMany(row => row))
            {
                Collect(value);
            }
        }

        await FileStore.MarkReplacedAsync(connection, application.Manifest.Id, recordId, paths, kept, cancellationToken);
    }

    private static async Task AddMissingLinksAsync(
        NpgsqlConnection connection,
        RecordLinks links,
        SortedDictionary<string, string[]> errors,
        CancellationToken cancellationToken)
    {
        if (links.Ids.Count == 0)
        {
            return;
        }

        var id = EntityNaming.Quote(EntityNaming.IdColumn);
        await using var command = new NpgsqlCommand(
            $"SELECT {id} FROM {EntityNaming.QualifiedTable(EntityNaming.Table(links.Field.Target!.Id))} WHERE {id} = ANY(@ids)",
            connection);
        command.Parameters.Add(new NpgsqlParameter("ids", NpgsqlDbType.Array | NpgsqlDbType.Uuid) { Value = links.Ids.ToArray() });
        var found = new HashSet<Guid>();
        await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
        {
            while (await reader.ReadAsync(cancellationToken))
            {
                found.Add(reader.GetGuid(0));
            }
        }

        for (var index = 0; index < links.Ids.Count; index++)
        {
            if (!found.Contains(links.Ids[index]))
            {
                errors[string.Create(CultureInfo.InvariantCulture, $"{ValuesPointer}{links.Field.Name}/{index}")] = [Messages.MissingReference];
            }
        }
    }

    private static async Task<bool> IsMissingReferenceAsync(NpgsqlConnection connection, RecordValue value, CancellationToken cancellationToken) =>
        value is { Field.Type: FieldType.Reference, Value: Guid target }
        && !await ExistsAsync(connection, EntityNaming.QualifiedTable(EntityNaming.Table(value.Field.Target!.Id)), target, cancellationToken);

    internal static async Task<bool> ExistsAsync(NpgsqlConnection connection, string table, Guid id, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            $"SELECT EXISTS (SELECT 1 FROM {table} WHERE {EntityNaming.Quote(EntityNaming.IdColumn)} = @id)",
            connection);
        command.Parameters.AddWithValue("id", id);
        return (bool)(await command.ExecuteScalarAsync(cancellationToken))!;
    }

    /// <summary>
    /// Reads the version of the record with <paramref name="id"/> and whether any of
    /// <paramref name="values"/> differs from its stored value; <see langword="null"/> when there
    /// is no record. PostgreSQL compares the typed values, so a decimal stored as <c>1.50</c>
    /// equals a value of <c>1.5</c>.
    /// </summary>
    internal static async Task<(long Version, bool Differs)?> FindVersionAsync(
        NpgsqlConnection connection,
        EntityModel entity,
        Guid id,
        IReadOnlyList<RecordValue> values,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand { Connection = connection };
        command.Parameters.AddWithValue("id", id);
        var comparisons = new List<string>();
        for (var index = 0; index < values.Count; index++)
        {
            comparisons.Add($"{EntityNaming.Quote(EntityNaming.Column(values[index].Field.Name))} IS DISTINCT FROM {AddValue(command, index, values[index])}");
        }

        var differs = comparisons.Count > 0 ? string.Join(" OR ", comparisons) : "false";
        command.CommandText =
            $"SELECT {EntityNaming.Quote(EntityNaming.VersionColumn)}, ({differs}) FROM {RecordQueries.Table(entity)} WHERE {EntityNaming.Quote(EntityNaming.IdColumn)} = @id";
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken)
            ? (reader.GetInt64(0), reader.GetBoolean(1))
            : null;
    }

    /// <summary>
    /// Adds the value as parameter <c>p</c> and its index, typed so that a null binds as a typed
    /// <c>NULL</c>, and returns its SQL placeholder. A decimal is text cast to <c>numeric</c>. A sensitive value is
    /// <c>bytea</c> and must be sealed bytes or null, never a plain value.
    /// </summary>
    internal static string AddValue(NpgsqlCommand command, int index, RecordValue value)
    {
        var name = $"p{index}";
        if (value.Field.Sensitive)
        {
            if (value.Value is not (null or byte[]))
            {
                throw new InvalidOperationException(RecordCipher.MissingMessage);
            }

            command.Parameters.Add(new NpgsqlParameter(name, NpgsqlDbType.Bytea) { Value = value.Value ?? DBNull.Value });
            return $"@{name}";
        }

        var type = ParameterType(value.Field.Type);
        command.Parameters.Add(new NpgsqlParameter(name, type) { Value = value.Value ?? DBNull.Value });
        return FieldTypes.HoldsDecimal(value.Field.Type) ? $"@{name}::numeric" : $"@{name}";
    }

    /// <summary>The parameter type that binds a value of <paramref name="type"/>. A decimal and money are text that the SQL casts to <c>numeric</c>.</summary>
    internal static NpgsqlDbType ParameterType(FieldType type) => type switch
    {
        FieldType.Text or FieldType.Enum or FieldType.Decimal or FieldType.Money => NpgsqlDbType.Text,
        FieldType.Integer => NpgsqlDbType.Bigint,
        FieldType.Boolean => NpgsqlDbType.Boolean,
        FieldType.Date => NpgsqlDbType.Date,
        FieldType.DateTime => NpgsqlDbType.TimestampTz,
        FieldType.Reference or FieldType.File => NpgsqlDbType.Uuid,
        _ => throw new ArgumentOutOfRangeException(nameof(type), type, "Unknown field type."),
    };

    private static RecordWriteResult Failure(RecordWriteOutcome outcome, string key, string message) =>
        new(outcome, Errors: new SortedDictionary<string, string[]>(StringComparer.Ordinal) { [key] = [message] });
}
