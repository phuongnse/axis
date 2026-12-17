using Axis.Configuration.Compilation;
using Axis.Configuration.Model;
using Axis.Expressions.Evaluation;
using Axis.Expressions.Syntax;
using Axis.Expressions.Typing;
using Npgsql;

namespace Axis.Data.Records;

/// <summary>
/// Evaluates a compiled expression, such as a process condition, against a stored record. A path
/// such as <c>department.manager.name</c> reads the records it names through
/// <see cref="RecordQueries"/>. An aggregate over a <c>references</c> field reads the target
/// records of the stored set. An aggregate over a path that ends at a collection, such as
/// <c>count(type.steps)</c>, reads the rows of the record the path reaches. Given the pass of a <c>repeat</c> step,
/// <c>&lt;as&gt;.number</c> and <c>&lt;as&gt;.item</c> are read, and a path through the item, such as
/// <c>line.item.sku</c>, reads the item's record, once, see
/// <see href="docs/reference/process-blocks.md#repeat-step">the repeat step</see>.
/// </summary>
public static class RecordExpressions
{
    /// <summary>
    /// Evaluates <paramref name="expression"/>, compiled over <paramref name="entity"/>, against
    /// <paramref name="record"/> as <see cref="RecordQueries.GetAsync"/> returns it. It first reads
    /// every record a path names, shortest path first, then evaluates without I/O. The reads run on
    /// <paramref name="connection"/>, so inside the caller's open transaction, with one command per
    /// record and each record read at most once. A record that a path to a collection reaches is read
    /// again with its collections and <c>references</c> sets, once. A <c>null</c> reference is not followed, and a
    /// reference that names no record gives <c>null</c>. A stored decimal that <see cref="decimal"/>
    /// cannot hold exactly, on the record or on a record a path reads, stops the evaluation with a
    /// <see cref="ExpressionRuntimeErrorKind.DecimalOverflow"/> error, as no value is rounded.
    /// <c>now()</c> gives <paramref name="now"/>, which is the start time of the caller's transaction.
    /// <c>today()</c> and <c>toDate</c> take the date in the application's time zone.
    /// <c>id</c> gives the record's id. An expression that calls <c>accountableUser()</c> or
    /// <c>decisionTask()</c> needs the overload with <see cref="ExpressionAccountability"/>.
    /// </summary>
    public static Task<ExpressionEvaluationResult> EvaluateAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        EntityModel entity,
        Record record,
        ExpressionModel expression,
        DateTimeOffset now,
        CancellationToken cancellationToken = default) =>
        EvaluateAsync(connection, application, entity, record, expression, now, null, null, cancellationToken: cancellationToken);

    /// <summary>
    /// Evaluates like the overload without <paramref name="accountability"/>, and
    /// <c>accountableUser()</c> and <c>decisionTask()</c> give its values. The <paramref name="names"/> are more
    /// values the expression reads by name, such as a process's variables. They come after the record's fields and
    /// collections, and <c>id</c> still wins.
    /// </summary>
    public static async Task<ExpressionEvaluationResult> EvaluateAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        EntityModel entity,
        Record record,
        ExpressionModel expression,
        DateTimeOffset now,
        ExpressionAccountability? accountability,
        IReadOnlyDictionary<string, object?>? names,
        ExpressionPass? pass = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentNullException.ThrowIfNull(application);
        ArgumentNullException.ThrowIfNull(entity);
        ArgumentNullException.ThrowIfNull(record);
        ArgumentNullException.ThrowIfNull(expression);

        var subject = new Dictionary<string, (object? Value, bool Exact)>(StringComparer.OrdinalIgnoreCase);
        foreach (var field in RecordQueries.Columns(entity))
        {
            if (!RecordClrValues.TryFromStored(field, record.Values.GetValueOrDefault(field.Name), out var value))
            {
                return Inexact(entity.Name, field.Name);
            }

            subject[field.Name] = (value, true);
        }

        var sets = await RecordSets.ReadAsync(connection, application, entity, record, [], cancellationToken);
        if (sets.Inexact is { } inexact)
        {
            return Inexact(inexact.Entity, inexact.Field);
        }

        var errors = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
        if (!RecordCollections.TryAdd(application, entity, record, [], subject, errors, sets))
        {
            return InexactRow(application, entity, errors);
        }

        foreach (var (name, value) in names ?? new Dictionary<string, object?>())
        {
            subject[name] = (value, true);
        }

        if (pass is not null)
        {
            subject.TryAdd(pass.Name, (ExpressionPass.Key, true));
        }

        // The record's own id comes last, so it wins over a field named id, as in the checker's scope.
        subject["id"] = (record.Id, true);

        // Each record read, by its entity's id and its own, or null when the reference names none.
        var loaded = new Dictionary<(Guid Entity, Guid Id), (Record Row, ExpressionValues Values)?>();

        // The record each path prefix reaches, such as `department` for `department.manager.name`.
        var reached = new Dictionary<string, (EntityModel Entity, Record Row)>(StringComparer.OrdinalIgnoreCase);

        // A prefix is read before the paths that go through it.
        var chains = expression.Check.PathTargets.Keys
            .Select(member => (Chain: Chain(member.Target, expression.Check), AtPass: pass is not null && StartsAtPass(member, expression.Check, pass)))
            .DistinctBy(entry => string.Join('.', entry.Chain), StringComparer.OrdinalIgnoreCase)
            .OrderBy(entry => entry.Chain.Count);
        foreach (var (chain, atPass) in chains)
        {
            if (atPass && pass is not null)
            {
                // `line` alone has nothing to read. `line.item` is the pass's item, read as a reference's target is.
                if (chain.Count == 1)
                {
                    continue;
                }

                if (chain.Count == 2)
                {
                    if (!string.Equals(chain[1], "item", StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidOperationException($"'{chain[1]}' is not a reference of the pass '{pass.Name}'.");
                    }

                    if (pass.ItemEntity is { } itemEntity && pass.ItemId is { } itemId)
                    {
                        var (itemInexact, item) = await LoadAsync(connection, application, loaded, itemEntity, itemId, cancellationToken);
                        if (itemInexact is not null)
                        {
                            return itemInexact;
                        }

                        if (item is { } itemHit)
                        {
                            reached[string.Join('.', chain)] = (itemEntity, itemHit.Row);
                        }
                    }

                    continue;
                }
            }

            (EntityModel Entity, Record Row) owner;
            if (chain.Count == 1)
            {
                owner = (entity, record);
            }
            else if (!reached.TryGetValue(string.Join('.', chain.Take(chain.Count - 1)), out owner))
            {
                // A null reference earlier in the path gives null, so there is nothing to read.
                continue;
            }

            if (!owner.Entity.TryGetField(chain[^1], out var reference) || reference.Type != FieldType.Reference)
            {
                throw new InvalidOperationException($"'{chain[^1]}' is not a reference field of '{owner.Entity.Name}'.");
            }

            if (owner.Row.Values.GetValueOrDefault(reference.Name) is not { } stored)
            {
                continue;
            }

            var id = Guid.Parse(stored.GetValue<string>());
            var target = application.FindEntity(reference.Target!.Id)
                ?? throw new InvalidOperationException("The application has no entity for the reference.");
            var (inexactTarget, found) = await LoadAsync(connection, application, loaded, target, id, cancellationToken);
            if (inexactTarget is not null)
            {
                return inexactTarget;
            }

            if (found is { } hit)
            {
                reached[string.Join('.', chain)] = (target, hit.Row);
            }
        }

        // A path to a collection, such as `type.steps`, needs the rows of the record it reaches, which
        // the read of the path's reference left out. They are read once for each record.
        var withRows = new HashSet<(Guid Entity, Guid Id)>();
        foreach (var path in expression.Check.CollectionPaths)
        {
            // A null reference earlier in the path gives no rows, so there is nothing to read.
            if (!reached.TryGetValue(string.Join('.', Chain(path.Target, expression.Check)), out var owner)
                || !withRows.Add((owner.Entity.Id, owner.Row.Id)))
            {
                continue;
            }

            var full = await RecordQueries.WithRowsAsync(connection, application, owner.Entity, owner.Row, null, cancellationToken);
            var targetSets = await RecordSets.ReadAsync(connection, application, owner.Entity, full, [], cancellationToken);
            if (targetSets.Inexact is { } targetInexact)
            {
                return Inexact(targetInexact.Entity, targetInexact.Field);
            }

            var targetValues = new Dictionary<string, (object? Value, bool Exact)>(StringComparer.OrdinalIgnoreCase);
            foreach (var field in RecordQueries.Columns(owner.Entity))
            {
                if (!RecordClrValues.TryFromStored(field, full.Values.GetValueOrDefault(field.Name), out var value))
                {
                    return Inexact(owner.Entity.Name, field.Name);
                }

                targetValues[field.Name] = (value, true);
            }

            var targetErrors = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
            if (!RecordCollections.TryAdd(application, owner.Entity, full, [], targetValues, targetErrors, targetSets))
            {
                return InexactRow(application, owner.Entity, targetErrors);
            }

            loaded[(owner.Entity.Id, full.Id)] = (full, new ExpressionValues(targetValues.Select(pair => KeyValuePair.Create(pair.Key, pair.Value.Value))));
        }

        // The checker gives each step's target as written, so the entity is found ignoring letter case.
        // The target of a pass's name is not an entity, so the pass answers it.
        ExpressionValues? Resolve(string name, Guid id) =>
            pass is not null && pass.TryResolve(name, out var passValues)
                ? passValues
                : application.TryGetEntity(name, out var target) && loaded.TryGetValue((target.Id, id), out var found)
                    ? found?.Values
                    : throw new InvalidOperationException($"The record '{id}' of '{name}' was not read before the evaluation.");

        return ExpressionInterpreter.Evaluate(
            expression.Syntax,
            expression.Check,
            new ExpressionValues(subject.Select(pair => KeyValuePair.Create(pair.Key, pair.Value.Value))),
            Resolve,
            now,
            application.TimeZone,
            accountability: accountability);
    }

    /// <summary>
    /// Reads the record, or the row of a child entity, of <paramref name="target"/> with <paramref name="id"/> unless
    /// <paramref name="loaded"/> has it, and keeps it there, also when there is none. The first value is the error of a stored decimal that cannot be held exactly.
    /// </summary>
    private static async Task<(ExpressionEvaluationResult? Inexact, (Record Row, ExpressionValues Values)? Found)> LoadAsync(
        NpgsqlConnection connection,
        ApplicationModel application,
        Dictionary<(Guid Entity, Guid Id), (Record Row, ExpressionValues Values)?> loaded,
        EntityModel target,
        Guid id,
        CancellationToken cancellationToken)
    {
        if (loaded.TryGetValue((target.Id, id), out var found))
        {
            return (null, found);
        }

        // A pass's item can be a row of a child collection, which has no record columns of its own.
        var read = application.IsChildEntity(target)
            ? await RecordQueries.FindChildRowAsync(connection, target, id, null, cancellationToken)
            : await RecordQueries.FindRowAsync(connection, target, id, null, cancellationToken);
        if (read is { } row)
        {
            var values = new List<KeyValuePair<string, object?>>();
            foreach (var field in RecordQueries.Columns(target))
            {
                if (!RecordClrValues.TryFromStored(field, row.Values.GetValueOrDefault(field.Name), out var value))
                {
                    return (Inexact(target.Name, field.Name), null);
                }

                values.Add(KeyValuePair.Create(field.Name, value));
            }

            found = (row, new ExpressionValues(values));
        }

        loaded[(target.Id, id)] = found;
        return (null, found);
    }

    /// <summary>
    /// Whether the path of <paramref name="member"/> starts at the name of <paramref name="pass"/>, going by the target the
    /// checker recorded for the path's first step. A path that starts at <c>outer</c> never does.
    /// </summary>
    private static bool StartsAtPass(MemberNode member, ExpressionCheckResult check, ExpressionPass pass)
    {
        while (!check.OuterReads.Contains(member))
        {
            if (member.Target is NameNode)
            {
                return check.PathTargets.TryGetValue(member, out var target)
                    && string.Equals(target, ExpressionScopes.PassTarget(pass.Name), StringComparison.Ordinal);
            }

            if (member.Target is not MemberNode inner)
            {
                return false;
            }

            member = inner;
        }

        return false;
    }

    /// <summary>
    /// The field names of a path's target, from the subject's field to the last reference, such as <c>department, manager</c>.
    /// <c>outer.department</c> starts at the subject's field <c>department</c>, because the subject is the outer record.
    /// </summary>
    private static List<string> Chain(ExpressionNode node, ExpressionCheckResult check) => node switch
    {
        NameNode name => [name.Name],
        MemberNode member when check.OuterReads.Contains(member) => [member.Name],
        MemberNode member => [.. Chain(member.Target, check), member.Name],
        _ => throw new InvalidOperationException("A path starts at a field name."),
    };

    /// <summary>
    /// The error for the first row value that cannot be held exactly. The first error is at
    /// <c>/values/&lt;collection&gt;/&lt;index&gt;/&lt;field&gt;</c> or, for a stored set, at <c>/values/&lt;field&gt;</c>.
    /// </summary>
    private static ExpressionEvaluationResult InexactRow(
        ApplicationModel application, EntityModel entity, SortedDictionary<string, string[]> errors)
    {
        var pointer = errors.Keys.First().Split('/');
        entity.TryGetField(pointer[2], out var collection);
        var child = application.FindEntity(collection!.Target!.Id)!;
        return Inexact(child.Name, pointer.Length > 4 ? pointer[4] : pointer[2]);
    }

    private static ExpressionEvaluationResult Inexact(string entity, string field) =>
        new(null, new ExpressionRuntimeError(
            ExpressionRuntimeErrorKind.DecimalOverflow,
            $"The stored value of '{entity}.{field}' cannot be held exactly as a decimal at character 1.",
            0));
}
