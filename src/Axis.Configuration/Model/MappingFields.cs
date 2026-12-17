using Axis.Expressions.Functions;
using Axis.Expressions.Syntax;
using Axis.Expressions.Typing;

namespace Axis.Configuration.Model;

/// <summary>
/// A field of an entity, by the entity's id and the field's declared name. Fields have no ids,
/// and entities keep theirs across releases.
/// </summary>
public sealed record MappedField(Guid EntityId, string Field);

/// <summary>
/// Collects the fields a connector or package call's input and output mapping reads or writes, so
/// the instance detail can show a call's stored input only to a user who may read all of them. The
/// walker fails closed: it returns null, which means every value is hidden, for anything it does
/// not understand.
/// </summary>
public static class MappingFields
{
    private static readonly HashSet<string> _aggregateNames =
        new(ExpressionFunctions.AggregateNames, StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// The fields that <paramref name="input"/> reads and <paramref name="output"/> writes on the
    /// <paramref name="subject"/> entity of the <paramref name="pinned"/> release, on any entity:
    /// <list type="bullet">
    /// <item>every field on a reference path, such as <c>department</c> and the <c>name</c> of the department entity for <c>department.name</c>,</item>
    /// <item>every field passed as an argument to a rule, which is where a rule reads its fields from, because its body sees only its parameters,</item>
    /// <item>the owner's child-collection field for an aggregate such as <c>sum(lines, amount)</c>, because child rows are read through the owner, and the target fields of any path in its item expression,</item>
    /// <item>the owner's child-collection field for a list mapping, and the same for the fields its items read,</item>
    /// <item>the subject field each output is written to.</item>
    /// </list>
    /// Returns null when the mapping uses a name, path, call or node type the walker does not
    /// resolve, so the caller hides the values.
    /// </summary>
    public static IReadOnlySet<MappedField>? Collect(
        ApplicationModel pinned,
        EntityModel subject,
        IEnumerable<ConnectorInputModel> input,
        IEnumerable<ConnectorOutputModel> output)
    {
        ArgumentNullException.ThrowIfNull(pinned);
        ArgumentNullException.ThrowIfNull(subject);
        ArgumentNullException.ThrowIfNull(input);
        ArgumentNullException.ThrowIfNull(output);

        var fields = new HashSet<MappedField>();
        if (!WalkInputs(pinned, input, subject, inItem: false, fields))
        {
            return null;
        }

        foreach (var item in output)
        {
            if (!Add(subject, item.Field, fields))
            {
                return null;
            }
        }

        return fields;
    }

    /// <summary>
    /// The fields that <paramref name="expression"/> reads over <paramref name="entity"/> of the <paramref name="pinned"/>
    /// release, as <see cref="Collect(ApplicationModel, EntityModel, IEnumerable{ConnectorInputModel}, IEnumerable{ConnectorOutputModel})"/>
    /// counts them. Returns null when the expression uses a name, path, call or node type the walker does not resolve, such as a
    /// name that is a parameter and no field, so the caller hides the value.
    /// </summary>
    public static IReadOnlySet<MappedField>? Collect(
        ApplicationModel pinned,
        EntityModel entity,
        ExpressionModel expression,
        Func<string, IReadOnlySet<MappedField>?>? names = null)
    {
        ArgumentNullException.ThrowIfNull(pinned);
        ArgumentNullException.ThrowIfNull(entity);
        ArgumentNullException.ThrowIfNull(expression);

        var fields = new HashSet<MappedField>();
        return Walk(pinned, expression.Syntax, expression.Check, entity, inItem: false, names, fields) ? fields : null;
    }

    /// <summary>
    /// The fields a reader must be allowed to read, and none sensitive, to see the value of the process variable <paramref name="variable"/>:
    /// the union of the fields that each <c>set</c> entry of a <c>setVariables</c> step of <paramref name="process"/> that names it reads over
    /// <paramref name="subject"/>, as <see cref="Collect(ApplicationModel, EntityModel, ExpressionModel, Func{string, IReadOnlySet{MappedField}?})"/>
    /// counts them. A variable that an expression reads is followed to its own sources, and a cycle adds nothing more. A variable that no step
    /// sets gives the empty set, because its start value holds no field. Returns null, which hides the value, when <paramref name="variable"/>
    /// is no declared variable, when a source is unresolvable, when a repeat gathers into it, or when a source exists and the process has no
    /// <paramref name="subject"/>. See <c>docs/reference/process-inspection.md#values-and-masking</c>.
    /// </summary>
    public static IReadOnlySet<MappedField>? CollectVariable(ApplicationModel pinned, ProcessModel process, EntityModel? subject, string variable)
    {
        ArgumentNullException.ThrowIfNull(pinned);
        ArgumentNullException.ThrowIfNull(process);
        ArgumentNullException.ThrowIfNull(variable);

        return CollectVariable(pinned, process, subject, variable, new HashSet<string>(StringComparer.OrdinalIgnoreCase));
    }

    private static HashSet<MappedField>? CollectVariable(
        ApplicationModel pinned, ProcessModel process, EntityModel? subject, string variable, HashSet<string> visited)
    {
        if (!process.Variables.Any(candidate => string.Equals(candidate.Name, variable, StringComparison.OrdinalIgnoreCase)))
        {
            return null;
        }

        // A name already followed adds nothing more. The result is a union, so a visited name is never removed.
        if (!visited.Add(variable))
        {
            return new HashSet<MappedField>();
        }

        var steps = AllSteps(process.Steps).ToList();

        // The gather and pass-item rules belong to the repeat work, so a list a repeat gathers into is hidden until they exist.
        if (steps.OfType<RepeatStepModel>().Any(repeat => repeat.Gather is { } gather && string.Equals(gather.Into, variable, StringComparison.OrdinalIgnoreCase)))
        {
            return null;
        }

        var fields = new HashSet<MappedField>();
        foreach (var assignment in steps
            .OfType<SetVariablesStepModel>()
            .SelectMany(step => step.Set)
            .Where(candidate => string.Equals(candidate.Variable, variable, StringComparison.OrdinalIgnoreCase)))
        {
            if (subject is null
                || Collect(pinned, subject, assignment.Value, name => CollectVariable(pinned, process, subject, name, visited)) is not { } source)
            {
                return null;
            }

            fields.UnionWith(source);
        }

        return fields;
    }

    // Every step of the process, including the steps of parallel branches and repeat bodies.
    private static IEnumerable<ProcessStepModel> AllSteps(IEnumerable<ProcessStepModel> steps)
    {
        foreach (var step in steps)
        {
            yield return step;

            var inner = step switch
            {
                ParallelStepModel parallel => AllSteps(parallel.Branches.SelectMany(branch => branch.Steps)),
                RepeatStepModel repeat => AllSteps(repeat.Steps),
                _ => [],
            };
            foreach (var nested in inner)
            {
                yield return nested;
            }
        }
    }

    // An object mapping reads over the same entity. A list mapping reads each item over a row of its child collection.
    private static bool WalkInputs(ApplicationModel pinned, IEnumerable<ConnectorInputModel> inputs, EntityModel entity, bool inItem, HashSet<MappedField> fields)
    {
        foreach (var item in inputs)
        {
            if (item.Value is { } value)
            {
                if (!Walk(pinned, value.Syntax, value.Check, entity, inItem, null, fields))
                {
                    return false;
                }
            }
            else if (item.From is null)
            {
                if (!WalkInputs(pinned, item.Fields, entity, inItem, fields))
                {
                    return false;
                }
            }
            else if (!WalkList(pinned, item, entity, inItem, fields))
            {
                return false;
            }
        }

        return true;
    }

    // The collection field counts through the owner, as it does for an aggregate. The child's own fields do not.
    private static bool WalkList(ApplicationModel pinned, ConnectorInputModel item, EntityModel entity, bool inItem, HashSet<MappedField> fields)
    {
        if (inItem
            || !entity.TryGetField(item.From!, out var collection)
            || collection.Type != FieldType.ChildCollection
            || collection.Target is null
            || pinned.FindEntity(collection.Target.Id) is not { } child)
        {
            return false;
        }

        fields.Add(new MappedField(entity.Id, collection.Name));
        return WalkInputs(pinned, item.Fields, child, inItem: true, fields);
    }

    // inItem is true inside the item expression of an aggregate or a list mapping, where a bare name is a field of the child row.
    private static bool Walk(ApplicationModel pinned, ExpressionNode node, ExpressionCheckResult check, EntityModel entity, bool inItem, Func<string, IReadOnlySet<MappedField>?>? names, HashSet<MappedField> fields)
    {
        switch (node)
        {
            case IntegerLiteral or DecimalLiteral or TextLiteral or BooleanLiteral or NullLiteral:
                return true;

            case NameNode name:
                // A child row's field counts through the owner's collection field.
                if (inItem)
                {
                    return entity.TryGetField(name.Name, out _);
                }

                // A bare name that is no field may be a process variable, which counts as the fields it was set from.
                if (Add(entity, name.Name, fields))
                {
                    return true;
                }

                if (names?.Invoke(name.Name) is not { } source)
                {
                    return false;
                }

                fields.UnionWith(source);
                return true;

            case MemberNode member:
                return check.PathTargets.TryGetValue(member, out var targetName)
                    && pinned.TryGetEntity(targetName, out var target)
                    && Add(target, member.Name, fields)
                    && Walk(pinned, member.Target, check, entity, inItem, names, fields);

            case UnaryNode unary:
                return Walk(pinned, unary.Operand, check, entity, inItem, names, fields);

            case BinaryNode binary:
                return Walk(pinned, binary.Left, check, entity, inItem, names, fields)
                    && Walk(pinned, binary.Right, check, entity, inItem, names, fields);

            case IsNullNode isNull:
                return Walk(pinned, isNull.Operand, check, entity, inItem, names, fields);

            case InNode inList:
                return Walk(pinned, inList.Operand, check, entity, inItem, names, fields)
                    && inList.Items.All(item => Walk(pinned, item, check, entity, inItem, names, fields));

            case CallNode call:
                return WalkCall(pinned, call, check, entity, inItem, names, fields);

            default:
                return false;
        }
    }

    private static bool WalkCall(ApplicationModel pinned, CallNode call, ExpressionCheckResult check, EntityModel entity, bool inItem, Func<string, IReadOnlySet<MappedField>?>? names, HashSet<MappedField> fields)
    {
        // A rule body sees only its parameters, so the fields it reads are the arguments at this call.
        if (check.RuleCalls.ContainsKey(call))
        {
            return call.Arguments.All(argument => Walk(pinned, argument, check, entity, inItem, names, fields));
        }

        if (_aggregateNames.Contains(call.Name))
        {
            return WalkAggregate(pinned, call, check, entity, inItem, names, fields);
        }

        return ExpressionFunctions.IsFunction(call.Name)
            && call.Arguments.All(argument => Walk(pinned, argument, check, entity, inItem, names, fields));
    }

    // The first argument names a child collection of the entity. The second is evaluated once per child row.
    private static bool WalkAggregate(ApplicationModel pinned, CallNode call, ExpressionCheckResult check, EntityModel entity, bool inItem, Func<string, IReadOnlySet<MappedField>?>? names, HashSet<MappedField> fields)
    {
        if (inItem
            || call.Arguments is not [NameNode list, ..]
            || !entity.TryGetField(list.Name, out var collection)
            || collection.Type != FieldType.ChildCollection
            || collection.Target is null
            || pinned.FindEntity(collection.Target.Id) is not { } child)
        {
            return false;
        }

        fields.Add(new MappedField(entity.Id, collection.Name));
        return call.Arguments.Skip(1).All(argument => Walk(pinned, argument, check, child, inItem: true, names, fields));
    }

    private static bool Add(EntityModel entity, string name, HashSet<MappedField> fields)
    {
        if (!entity.TryGetField(name, out var field))
        {
            return false;
        }

        fields.Add(new MappedField(entity.Id, field.Name));
        return true;
    }
}
