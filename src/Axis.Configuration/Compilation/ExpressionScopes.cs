using Axis.Configuration.Model;
using Axis.Configuration.Resources;
using Axis.Expressions.Typing;

namespace Axis.Configuration.Compilation;

/// <summary>
/// Builds the scope an entity's expressions are checked against: every field that has a column,
/// with its expression type. A computed field is left out when <c>includeComputed</c> is false,
/// as for the expression of a computed field. A repeated name keeps its first field, ignoring
/// letter case. When a child lookup is given, each child collection whose child entity it finds
/// is a collection an aggregate can name, and so is each references field whose target the lookup
/// finds, except in the scope of a computed field or a computed input, where the field is an unknown
/// name. The item scope of a collection holds the child's or the target's fields, computed ones
/// included, with no rules and no collections. The named <c>rules</c> are callable only where they
/// are given, which for now is the top level of a validation, a data source filter, a process
/// condition and a policy filter. A process without a subject has a scope of its parameters and the
/// named rules only. A policy filter uses a data source scope with no parameters. An
/// endpoint's mapping scope holds only the endpoint's input fields, typed as parameters. An event
/// trigger's <c>when</c> scope holds only the event's scalar payload fields. A migration value's scope holds only the record's own fields. A
/// data source scope adds the data source's parameters after the fields, has the named
/// rules it is given, and resolves paths through reference fields to the target entity's fields. A
/// process scope resolves paths the same way, and a data change trigger's <c>when</c> uses the process
/// scope. A navigate action's scope resolves paths when it is given <c>findEntity</c>. No other scope
/// resolves paths. A rule call qualified with a module id is allowed only where the scope is given
/// <c>modules</c>, the application's or, with <c>undeclaredModuleIsUnknown</c>, those of a module. A
/// navigate action's parameter sees <c>id</c>, as a reference parameter to the root entity, so a
/// path cannot start at it, and the names of the row or record. It has no rules and no collections. A field default sees no fields, no collections and no
/// paths, and has the rules it is given. A module contract's effect value sees <c>id</c> as a reference
/// parameter to the contract's entity, then the entity's fields and child collections and the module's
/// rules, and resolves no paths. A module contract's core validation sees the same <c>id</c> first, then the entity's fields,
/// computed ones included, and the module's rules. A process scope given the <see cref="RepeatPass"/>es of the repeats around a step
/// adds each pass's name after the fields, as a name whose <c>number</c> and <c>item</c> a path reads, see
/// <c>docs/reference/process-blocks.md#repeat-step</c>.
/// </summary>
public static class ExpressionScopes
{
    public static ExpressionScope ForEntity(
        IEnumerable<FieldModel> fields,
        bool includeComputed = true,
        IEnumerable<ExpressionRule>? rules = null,
        Func<FieldModel, EntityModel?>? childOf = null,
        IEnumerable<string>? modules = null,
        bool undeclaredModuleIsUnknown = false)
    {
        ArgumentNullException.ThrowIfNull(fields);
        var all = fields.ToList();
        return Build(
            all
                .Where(field => includeComputed || !field.IsComputed)
                .Select(field => (field.Name, TypeOf(field))),
            rules,
            childOf is null
                ? null
                : all
                    .Where(field => field.Type == FieldType.ChildCollection)
                    .Select(field => childOf(field) is { } child
                        ? new ExpressionCollection(field.Name, child.Name, ForEntity(child.Fields))
                        : null)
                    .OfType<ExpressionCollection>()
                    .ToList(),
            referenceFields: null,
            modules,
            undeclaredModuleIsUnknown,
            labelKeys: LabelKeysOf(all.Select(field => (field.Name, field.Label))),
            valueLabelKeys: ValueLabelKeysOf(all));
    }

    internal static ExpressionScope ForEntity(
        IEnumerable<FieldDefinition> fields,
        bool includeComputed = true,
        IEnumerable<ExpressionRule>? rules = null,
        Func<string, EntityResource?>? findEntity = null,
        IEnumerable<string>? modules = null,
        bool references = true,
        bool undeclaredModuleIsUnknown = false,
        string? idEntity = null)
    {
        var all = fields.ToList();
        return Build(
            all
                .Where(field => includeComputed || field.Expression is null)
                .Select(field => (field.Name, TypeOf(field)))
                .Prepend(("id", idEntity is null ? null : (ExpressionType?)ExpressionType.ReferenceParameter(idEntity))),
            rules,
            findEntity is null ? null : CollectionsOf(all, findEntity, references),
            referenceFields: null,
            modules,
            undeclaredModuleIsUnknown,
            labelKeys: LabelKeysOf(all),
            valueLabelKeys: ValueLabelKeysOf(all));
    }

    /// <summary>
    /// The scope of a field default: no fields, no collections and no paths, because no record
    /// exists yet. It has the named <paramref name="rules"/>.
    /// </summary>
    internal static ExpressionScope ForDefault(
        IEnumerable<ExpressionRule> rules, IEnumerable<string>? modules, bool undeclaredModuleIsUnknown = false) =>
        Build([], rules, collections: null, referenceFields: null, modules, undeclaredModuleIsUnknown);

    /// <summary>
    /// The scope of a data source filter: the root entity's fields, then the parameters. A path
    /// through a reference field resolves to a field of the entity <paramref name="findEntity"/>
    /// returns for the target's name. Each child collection and references field whose entity
    /// <paramref name="findEntity"/> finds is a collection that <c>any</c> and <c>count</c> can name. Its item
    /// scope holds that entity's fields, computed ones included, and resolves paths through their
    /// reference fields. The filter can call the named <paramref name="rules"/>.
    /// </summary>
    public static ExpressionScope ForDataSource(
        IEnumerable<FieldModel> fields,
        IEnumerable<DataSourceParameterModel> parameters,
        Func<string, EntityModel?> findEntity,
        IEnumerable<ExpressionRule>? rules = null,
        IEnumerable<string>? modules = null,
        bool undeclaredModuleIsUnknown = false)
    {
        ArgumentNullException.ThrowIfNull(fields);
        ArgumentNullException.ThrowIfNull(parameters);
        ArgumentNullException.ThrowIfNull(findEntity);
        var all = fields.ToList();
        ReferenceFieldResolver resolver =
            (target, name) => findEntity(target) is { } entity && entity.TryGetField(name, out var field) ? TypeOf(field) : null;
        ReferenceLabelResolver labels = (target, name) =>
            findEntity(target) is { } entity && entity.TryGetField(name, out var field) && TypeOf(field) is { } type
                ? new ExpressionScopeField(field.Name, type, field.Label?.TextKey, ValueLabelKeysOf(new[] { field }).GetValueOrDefault(field.Name))
                : null;
        return Build(
            [
                .. all.Select(field => (field.Name, TypeOf(field))),
                .. parameters.Select(parameter => (parameter.Name, ParameterTypeOf(
                    parameter.Name, parameter.Type, parameter.Values, parameter.Target?.Name))),
            ],
            rules,
            [
                .. all
                    .Where(field => field.Type is FieldType.ChildCollection or FieldType.References && field.Target is not null)
                    .Select(field => findEntity(field.Target!.Name) is { } item
                        ? new ExpressionCollection(
                            field.Name,
                            item.Name,
                            Build(
                                item.Fields.Select(itemField => (itemField.Name, TypeOf(itemField))),
                                rules: null,
                                collections: null,
                                resolver,
                                labelKeys: LabelKeysOf(item.Fields.Select(itemField => (itemField.Name, itemField.Label))),
                                valueLabelKeys: ValueLabelKeysOf(item.Fields),
                                referenceLabels: labels))
                        : null)
                    .OfType<ExpressionCollection>(),
            ],
            resolver,
            modules,
            undeclaredModuleIsUnknown,
            labelKeys: LabelKeysOf(all.Select(field => (field.Name, field.Label))),
            valueLabelKeys: ValueLabelKeysOf(
                [
                    .. all.Select(field => (field.Name, field.ValueLabels)),
                    .. parameters.Select(parameter => (parameter.Name, parameter.ValueLabels)),
                ]),
            referenceLabels: labels);
    }

    /// <summary>
    /// The scope of a data source filter: the root entity's fields, then the parameters. A path
    /// through a reference field resolves to a field of the entity <paramref name="findEntity"/>
    /// returns for the target's name. The child collections and references fields are in it too, with
    /// item scopes that resolve paths, as in the public overload. The filter can call the named
    /// <paramref name="rules"/>.
    /// </summary>
    internal static ExpressionScope ForDataSource(
        IEnumerable<FieldDefinition> fields,
        IEnumerable<DataSourceParameterDefinition> parameters,
        Func<string, EntityResource?> findEntity,
        IEnumerable<ExpressionRule>? rules = null,
        IEnumerable<string>? modules = null,
        bool undeclaredModuleIsUnknown = false)
    {
        var all = fields.ToList();
        return Build(
            [
                .. all.Select(field => (field.Name, TypeOf(field))),
                .. parameters.Select(parameter => (parameter.Name, ParameterTypeOf(
                    parameter.Name, FieldTypes.Parse(parameter.Type), parameter.Values, parameter.Target))),
            ],
            rules,
            CollectionsOf(all, findEntity, paths: true),
            ReferenceFieldsOf(findEntity),
            modules,
            undeclaredModuleIsUnknown,
            ReferenceCollectionsOf(findEntity),
            LabelKeysOf(all),
            ValueLabelKeysOf(
            [
                .. all.Select(field => (field.Name, field.ValueLabels)),
                .. parameters.Select(parameter => (parameter.Name, parameter.ValueLabels)),
            ]),
            ReferenceLabelsOf(findEntity));
    }

    /// <summary>
    /// The scope of a process condition: <c>id</c> as a reference parameter to the subject entity,
    /// so a path cannot start at it, then every field of the subject entity, computed ones
    /// included, its child collections, which only aggregates accept, and the named
    /// <paramref name="rules"/>. A field named <c>id</c> is hidden by it. A path through a reference
    /// field resolves to a field of the entity <paramref name="findEntity"/> returns for the target's name.
    /// The non-list <paramref name="variables"/> of the process, see
    /// <c>docs/reference/processes.md#variables</c>, follow the fields, so a name that a field has is the field's.
    /// </summary>
    internal static ExpressionScope ForProcess(
        string subjectEntity,
        IEnumerable<FieldDefinition> fields,
        IEnumerable<ExpressionRule> rules,
        Func<string, EntityResource?> findEntity,
        IEnumerable<string>? modules = null,
        IEnumerable<(string Name, ExpressionType Type)>? variables = null,
        IReadOnlyList<RepeatPass>? passes = null)
    {
        var all = fields.ToList();
        var hasPasses = passes is { Count: > 0 };
        return Build(
            [
                ("id", (ExpressionType?)ExpressionType.ReferenceParameter(subjectEntity)),
                .. all.Select(field => (field.Name, TypeOf(field))),
                .. variables?.Select(variable => (variable.Name, (ExpressionType?)variable.Type)) ?? [],
                .. PassNames(passes),
            ],
            rules,
            CollectionsOf(all, findEntity),
            hasPasses ? PassFieldsOf(passes!, ReferenceFieldsOf(findEntity)) : ReferenceFieldsOf(findEntity),
            modules,
            referenceCollections: hasPasses ? PassCollectionsOf(passes!, ReferenceCollectionsOf(findEntity)) : ReferenceCollectionsOf(findEntity),
            labelKeys: LabelKeysOf(all),
            valueLabelKeys: ValueLabelKeysOf(all),
            referenceLabels: hasPasses ? PassLabelsOf(passes!, ReferenceLabelsOf(findEntity)) : ReferenceLabelsOf(findEntity));
    }

    /// <summary>
    /// The scope of a module contract's effect value: <c>id</c> as a reference parameter to the contract's
    /// entity, then every field of the entity, computed ones included, its child collections, which only
    /// aggregates accept, and the named <paramref name="rules"/>. It resolves no paths. A rule call
    /// qualified with a module id is allowed only for the ids in <paramref name="modules"/>.
    /// </summary>
    internal static ExpressionScope ForContractEffect(
        string entityName,
        IEnumerable<FieldDefinition> fields,
        IEnumerable<ExpressionRule> rules,
        Func<string, EntityResource?> findEntity,
        IEnumerable<string>? modules)
    {
        var all = fields.ToList();
        return Build(
            [
                ("id", (ExpressionType?)ExpressionType.ReferenceParameter(entityName)),
                .. all.Select(field => (field.Name, TypeOf(field))),
            ],
            rules,
            CollectionsOf(all, findEntity),
            referenceFields: null,
            modules,
            undeclaredModuleIsUnknown: true,
            labelKeys: LabelKeysOf(all),
            valueLabelKeys: ValueLabelKeysOf(all));
    }

    /// <summary>
    /// The scope of a process without a subject: its parameters by name and the named
    /// <paramref name="rules"/>, then the non-list <paramref name="variables"/> of the process, see
    /// <c>docs/reference/processes.md#variables</c>. The scope has no collections, no <c>id</c> and resolves no paths, except
    /// for the <paramref name="passes"/> of the repeats around the step, which it resolves through
    /// <paramref name="findEntity"/>.
    /// </summary>
    internal static ExpressionScope ForProcessParameters(
        IEnumerable<ProcessParameterDefinition> parameters,
        IEnumerable<ExpressionRule> rules,
        IEnumerable<string>? modules = null,
        IEnumerable<(string Name, ExpressionType Type)>? variables = null,
        Func<string, EntityResource?>? findEntity = null,
        IReadOnlyList<RepeatPass>? passes = null)
    {
        var hasPasses = passes is { Count: > 0 };
        Func<string, EntityResource?> find = findEntity ?? (_ => null);
        return Build(
            [
                .. parameters.Select(parameter => (parameter.Name, (ExpressionType?)TypeOf(parameter.Type))),
                .. variables?.Select(variable => (variable.Name, (ExpressionType?)variable.Type)) ?? [],
                .. PassNames(passes),
            ],
            rules,
            collections: null,
            referenceFields: hasPasses ? PassFieldsOf(passes!, ReferenceFieldsOf(find)) : null,
            modules,
            referenceCollections: hasPasses ? PassCollectionsOf(passes!, ReferenceCollectionsOf(find)) : null,
            referenceLabels: hasPasses ? PassLabelsOf(passes!, ReferenceLabelsOf(find)) : null);
    }

    /// <summary>
    /// The pass of a <c>repeat</c> step, which a step in its body and its <c>gather.value</c> read by <see cref="Name"/>.
    /// <c>&lt;name&gt;.number</c> is an integer. <c>&lt;name&gt;.item</c> is a record of <see cref="ItemEntity"/>, and
    /// is unknown when that is null. See <c>docs/reference/process-blocks.md#repeat-step</c>.
    /// </summary>
    internal sealed record RepeatPass(string Name, string? ItemEntity);

    /// <summary>
    /// The target a pass's name refers to. It has a space, so no entity, whose name has none, can have it. The type
    /// checker records this string as the path target of the pass's name, so an evaluator finds a pass by it.
    /// See <c>docs/reference/process-blocks.md#repeat-step</c>.
    /// </summary>
    public static string PassTarget(string name) => $"{name} pass";

    private static IEnumerable<(string Name, ExpressionType? Type)> PassNames(IReadOnlyList<RepeatPass>? passes) =>
        (passes ?? []).Select(pass => (pass.Name, (ExpressionType?)ExpressionType.Reference(PassTarget(pass.Name))));

    private static RepeatPass? PassOf(IReadOnlyList<RepeatPass> passes, string target) =>
        passes.FirstOrDefault(pass => string.Equals(PassTarget(pass.Name), target, StringComparison.Ordinal));

    /// <summary>The type of <c>number</c> and <c>item</c> of a pass, or null for any other name.</summary>
    private static ExpressionType? PassFieldType(RepeatPass pass, string name) =>
        string.Equals(name, "number", StringComparison.OrdinalIgnoreCase) ? ExpressionType.Integer
        : string.Equals(name, "item", StringComparison.OrdinalIgnoreCase) && pass.ItemEntity is { } item ? ExpressionType.Reference(item)
        : null;

    /// <summary>Resolves a pass's own fields, and gives any other target to <paramref name="inner"/>.</summary>
    private static ReferenceFieldResolver PassFieldsOf(IReadOnlyList<RepeatPass> passes, ReferenceFieldResolver inner) =>
        (target, name) => PassOf(passes, target) is { } pass ? PassFieldType(pass, name) : inner(target, name);

    private static ReferenceLabelResolver PassLabelsOf(IReadOnlyList<RepeatPass> passes, ReferenceLabelResolver inner) =>
        (target, name) => PassOf(passes, target) is { } pass
            ? PassFieldType(pass, name) is { } type ? new ExpressionScopeField(name.ToLowerInvariant(), type, null) : null
            : inner(target, name);

    private static ReferenceCollectionResolver PassCollectionsOf(IReadOnlyList<RepeatPass> passes, ReferenceCollectionResolver inner) =>
        (target, name) => PassOf(passes, target) is not null ? null : inner(target, name);

    /// <summary>
    /// The scope of an endpoint's mapping expression: the input fields only, typed as data source
    /// parameters are. An enum input declares its own values, and a reference input holds a target
    /// id but no row. A child-collection input has no type, so it is not in the scope. The scope has
    /// no rules, no collections and resolves no paths.
    /// </summary>
    internal static ExpressionScope ForEndpointInput(IEnumerable<EndpointInputDefinition> input) =>
        Build(
            input.Select(field => (field.Name, ParameterTypeOf(field.Name, FieldTypes.Parse(field.Type), field.Values, field.Target))),
            rules: null,
            collections: null,
            referenceFields: null);

    /// <summary>
    /// The scope of an event trigger's <c>when</c>: the event's payload fields only. A field whose
    /// type is not scalar has a diagnostic of its own, so it is not in the scope. The scope has no
    /// rules, no collections and resolves no paths.
    /// </summary>
    internal static ExpressionScope ForEventPayload(IEnumerable<EventFieldDefinition> fields) =>
        Build(
            fields
                .Where(field => EventChecker.IsScalar(FieldTypes.Parse(field.Type)))
                .Select(field => (field.Name, (ExpressionType?)TypeOf(field.Type))),
            rules: null,
            collections: null,
            referenceFields: null);

    /// <summary>
    /// The scope of a migration's <c>fill</c> or <c>convert</c> value: the record's own fields, as
    /// the entity had them before the change. The scope has no rules, no collections and resolves no
    /// paths. A child collection or a references field is not a field here.
    /// </summary>
    internal static ExpressionScope ForMigration(IEnumerable<(string Name, FieldDefinition Field)> fields)
    {
        var all = fields.ToList();
        return Build(
            all.Select(pair => (pair.Name, TypeOf(pair.Field))),
            rules: null,
            collections: null,
            referenceFields: null,
            labelKeys: LabelKeysOf(all.Select(pair => (pair.Name, pair.Field.Label))),
            valueLabelKeys: ValueLabelKeysOf(all.Select(pair => (pair.Name, pair.Field.ValueLabels))));
    }

    /// <summary>
    /// The scope of a navigate action's parameter: <c>id</c> as a reference parameter to the root
    /// entity, when there is a row or record, then the given names. No rules or collections. A path
    /// through a reference field resolves when <paramref name="findEntity"/> is given, but never
    /// starts at <c>id</c>.
    /// </summary>
    internal static ExpressionScope ForNavigate(
        string? rootEntity,
        IEnumerable<(string Name, ExpressionType? Type)> names,
        Func<string, EntityResource?>? findEntity = null) =>
        Build(
            [.. rootEntity is null ? [] : new[] { ("id", (ExpressionType?)ExpressionType.ReferenceParameter(rootEntity)) }, .. names],
            rules: null,
            collections: null,
            referenceFields: findEntity is null ? null : ReferenceFieldsOf(findEntity),
            referenceLabels: findEntity is null ? null : ReferenceLabelsOf(findEntity));

    /// <summary>The expression type of a field's value, or null for a child collection or a references field.</summary>
    public static ExpressionType? TypeOf(FieldModel field)
    {
        ArgumentNullException.ThrowIfNull(field);
        return TypeOf(field.Name, field.Type, field.Values, field.Target?.Name);
    }

    /// <summary>The expression type of a field's value, or null for a child collection or a references field.</summary>
    internal static ExpressionType? TypeOf(FieldDefinition field) =>
        TypeOf(field.Name, FieldTypes.Parse(field.Type), field.Values, field.Target);

    /// <summary>The expression type of a scalar type name other than <c>enum</c>, as a rule parameter or result declares it.</summary>
    internal static ExpressionType TypeOf(string scalarType) => TypeOf(FieldTypes.Parse(scalarType));

    /// <summary>The expression type of a scalar field type other than <c>enum</c>, as a package operation field declares it.</summary>
    internal static ExpressionType TypeOf(FieldType scalarType) => TypeOf("", scalarType, null, null)!;

    /// <summary>
    /// Each child collection whose child entity is found, with the child's fields, computed ones
    /// included, as its item scope. Each references field whose target is found is one too, unless
    /// <paramref name="references"/> is false. The item scope resolves paths through reference fields
    /// when <paramref name="paths"/> is true.
    /// </summary>
    private static List<ExpressionCollection> CollectionsOf(
        IEnumerable<FieldDefinition> fields, Func<string, EntityResource?> findEntity, bool references = true, bool paths = false) =>
        [
            .. fields
                .Where(field => field.Target is not null
                    && (FieldTypes.Parse(field.Type) == FieldType.ChildCollection
                        || (references && FieldTypes.Parse(field.Type) == FieldType.References)))
                .Select(field => findEntity(field.Target!) is { } child
                    ? new ExpressionCollection(
                        field.Name,
                        child.Name,
                        paths
                            ? Build(
                                child.Fields.Select(item => (item.Name, TypeOf(item))),
                                rules: null,
                                collections: null,
                                ReferenceFieldsOf(findEntity),
                                labelKeys: LabelKeysOf(child.Fields),
                                valueLabelKeys: ValueLabelKeysOf(child.Fields),
                                referenceLabels: ReferenceLabelsOf(findEntity))
                            : ForEntity(child.Fields))
                    : null)
                .OfType<ExpressionCollection>(),
        ];

    /// <summary>Finds a field of the entity <paramref name="findEntity"/> returns for a reference's target, ignoring letter case.</summary>
    private static ReferenceFieldResolver ReferenceFieldsOf(Func<string, EntityResource?> findEntity) =>
        (target, name) => findEntity(target)?.Fields
            .FirstOrDefault(field => string.Equals(field.Name, name, StringComparison.OrdinalIgnoreCase)) is { } field
            ? TypeOf(field)
            : null;

    /// <summary>
    /// Finds a child collection or a references field of the entity <paramref name="findEntity"/>
    /// returns for a reference's target, ignoring letter case. Its item scope is the one
    /// <see cref="CollectionsOf"/> gives, with no paths.
    /// </summary>
    private static ReferenceCollectionResolver ReferenceCollectionsOf(Func<string, EntityResource?> findEntity) =>
        (target, name) =>
        {
            var field = findEntity(target)?.Fields.FirstOrDefault(candidate =>
                string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase));
            return field?.Target is { } childName
                && FieldTypes.Parse(field.Type) is FieldType.ChildCollection or FieldType.References
                && findEntity(childName) is { } child
                    ? new ExpressionCollection(field.Name, child.Name, ForEntity(child.Fields))
                    : null;
        };

    private static ExpressionScope Build(
        IEnumerable<(string Name, ExpressionType? Type)> fields,
        IEnumerable<ExpressionRule>? rules,
        IEnumerable<ExpressionCollection>? collections,
        ReferenceFieldResolver? referenceFields,
        IEnumerable<string>? modules = null,
        bool undeclaredModuleIsUnknown = false,
        ReferenceCollectionResolver? referenceCollections = null,
        IReadOnlyDictionary<string, string>? labelKeys = null,
        IReadOnlyDictionary<string, IReadOnlyDictionary<string, string>>? valueLabelKeys = null,
        ReferenceLabelResolver? referenceLabels = null)
    {
        var types = new Dictionary<string, ExpressionType>(StringComparer.OrdinalIgnoreCase);
        foreach (var (name, type) in fields)
        {
            if (type is not null)
            {
                types.TryAdd(name, type);
            }
        }

        return new ExpressionScope(
            types, rules, collections, referenceFields, modules, undeclaredModuleIsUnknown, referenceCollections, labelKeys, valueLabelKeys, referenceLabels);
    }

    /// <summary>The text key of each field's label by name, for the fields that have a label. A repeated name keeps its first.</summary>
    private static Dictionary<string, string> LabelKeysOf(IEnumerable<(string Name, TextReference? Label)> fields)
    {
        var keys = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (name, label) in fields)
        {
            if (label is not null)
            {
                keys.TryAdd(name, label.TextKey);
            }
        }

        return keys;
    }

    private static Dictionary<string, string> LabelKeysOf(IEnumerable<FieldDefinition> fields) =>
        LabelKeysOf(fields.Select(field => (field.Name, field.Label)));

    /// <summary>
    /// The text key of each enum value's label by value, for each field by name that has value labels. A repeated name
    /// keeps its first.
    /// </summary>
    private static Dictionary<string, IReadOnlyDictionary<string, string>> ValueLabelKeysOf(
        IEnumerable<(string Name, IReadOnlyDictionary<string, TextReference>? ValueLabels)> fields)
    {
        var keys = new Dictionary<string, IReadOnlyDictionary<string, string>>(StringComparer.OrdinalIgnoreCase);
        foreach (var (name, labels) in fields)
        {
            if (labels is { Count: > 0 })
            {
                keys.TryAdd(name, labels.ToDictionary(pair => pair.Key, pair => pair.Value.TextKey, StringComparer.Ordinal));
            }
        }

        return keys;
    }

    private static Dictionary<string, IReadOnlyDictionary<string, string>> ValueLabelKeysOf(IEnumerable<FieldDefinition> fields) =>
        ValueLabelKeysOf(fields.Select(field => (field.Name, field.ValueLabels)));

    private static Dictionary<string, IReadOnlyDictionary<string, string>> ValueLabelKeysOf(IEnumerable<FieldModel> fields) =>
        ValueLabelKeysOf(fields.Select(field => (field.Name, field.ValueLabels)));

    /// <summary>
    /// Finds a field of the entity <paramref name="findEntity"/> returns for a reference's target, ignoring letter case, with
    /// its label key and value label keys, so a path step is named by the field it resolves to.
    /// </summary>
    private static ReferenceLabelResolver ReferenceLabelsOf(Func<string, EntityResource?> findEntity) =>
        (target, name) => findEntity(target)?.Fields
            .FirstOrDefault(field => string.Equals(field.Name, name, StringComparison.OrdinalIgnoreCase)) is { } field
            && TypeOf(field) is { } type
                ? new ExpressionScopeField(
                    field.Name,
                    type,
                    field.Label?.TextKey,
                    ValueLabelKeysOf(new[] { field }).GetValueOrDefault(field.Name))
                : null;

    /// <summary>
    /// A parameter's type is a field's, except that an enum parameter declares its own values and a
    /// reference parameter is marked as one, so a path cannot start at it.
    /// </summary>
    private static ExpressionType? ParameterTypeOf(string name, FieldType type, IReadOnlyList<string>? values, string? target) =>
        type switch
        {
            FieldType.Enum => ExpressionType.EnumParameter(name, values ?? []),
            FieldType.Reference => ExpressionType.ReferenceParameter(target ?? ""),
            _ => TypeOf(name, type, values, target),
        };

    private static ExpressionType? TypeOf(string name, FieldType type, IReadOnlyList<string>? values, string? target) =>
        type switch
        {
            FieldType.Text => ExpressionType.Text,
            FieldType.Integer => ExpressionType.Integer,
            FieldType.Decimal or FieldType.Money => ExpressionType.Decimal,
            FieldType.Boolean => ExpressionType.Boolean,
            FieldType.Date => ExpressionType.Date,
            FieldType.DateTime => ExpressionType.DateTime,
            FieldType.Enum => ExpressionType.Enum(name, values ?? []),
            FieldType.Reference => ExpressionType.Reference(target ?? ""),
            FieldType.References => null,
            FieldType.File => ExpressionType.File,
            FieldType.ChildCollection => null,
            _ => throw new ArgumentOutOfRangeException(nameof(type), type, "Unknown field type."),
        };
}
