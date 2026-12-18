using Axis.Configuration.Diagnostics;
using Axis.Configuration.Model;
using Axis.Configuration.Modules;
using Axis.Configuration.Packages;
using Axis.Configuration.Resources;
using Axis.Expressions.Diagnostics;
using Axis.Expressions.Parsing;
using Axis.Expressions.Syntax;
using Axis.Expressions.Typing;

namespace Axis.Configuration.Compilation;

/// <summary>
/// Checks the processes of an application and builds the checked ones. A process names a loaded
/// entity that is not a child entity. Its step names are unique ignoring letter case, and every
/// transition names one of them. Every step is reachable from <c>start</c>, has a path to an
/// <c>end</c> step and is in no cycle without a waiting step, a <c>task</c>, a <c>timer</c> or a <c>waitEvent</c>. The start condition and each decision <c>when</c> parse and
/// type-check as a boolean over the subject entity's fields, computed ones included, its child
/// collections, which only aggregates accept, the named rules, and paths through reference fields
/// of at most 3 hops, and over the non-list variables of the process, see <c>docs/reference/processes.md#variables</c>. An operation step runs <c>updateRecord</c>, <c>setVariables</c>, <c>callConnector</c>,
/// <c>raiseEvent</c>, <c>createRecord</c>, <c>notify</c> or a package operation, named <c>&lt;package&gt;/&lt;operation&gt;</c>. Each field an <c>updateRecord</c> <c>set</c> names is a field of the subject
/// entity, named once, that is not computed, numbered by a sequence or a child collection. Each
/// <c>set</c> expression type-checks against its field's type over the same scope as a condition.
/// A <c>createRecord</c> step names a loaded root entity, and its <c>set</c> is checked the same
/// way against that entity, except that a creator field cannot be set either.
/// Each <c>variables</c> entry has a name that no earlier variable, field, parameter or rule has, and a scalar type.
/// Each <c>set</c> key of a <c>setVariables</c> step names a variable that is not a list, and its expression fits the
/// variable's type over the same scope.
/// A <c>callConnector</c> step names a loaded connector and one of its operations. Its inputs are inputs of the operation,
/// named once, that cover every required input, and each input expression type-checks against the
/// input's type over the same scope. Its outputs are outputs of the operation, named once, each
/// written to its own subject field that an <c>updateRecord</c> could set and whose type fits the
/// output's. Its retry <c>backoff</c> is a positive fixed duration. A package operation step names
/// a package the application lists and an operation of the version it pins, and its inputs,
/// outputs and retry are checked the same way against the manifest's fields. A <c>raiseEvent</c> step names
/// a loaded event about the subject entity. Each of its <c>fields</c> keys names a payload field of
/// the event, named once, every payload field has a key, and each expression type-checks against
/// the payload field's type over the same scope. A task step's assignee is exactly one of a <c>user</c>, a
/// <c>text</c> expression over the same scope, and a <c>role</c>, which names a declared role
/// exactly. Its form is a loaded form over the subject entity, its <c>dueIn</c> is a positive fixed
/// duration, its outcome names are unique ignoring letter case, and each outcome's <c>next</c> is a
/// transition. Its <c>deadline</c>'s <c>after</c> is a positive fixed duration too, and its <c>next</c> is a
/// transition that comes after the outcomes. A timer step has exactly one of <c>wait</c>, a positive
/// fixed duration, and <c>until</c>, a <c>date-time</c> expression over the same scope.
/// A <c>waitEvent</c> step names a loaded event about the subject entity, its <c>when</c> is a boolean
/// over the event's payload fields, its <c>timeout.after</c> is a positive fixed duration and its
/// <c>timeout.next</c> is a transition.
/// A <c>notify</c> step is checked by <see cref="CheckNotify"/>. A task's <c>escalations</c> are checked by
/// <see cref="CheckEscalations"/>. A decision's branch names and a task's escalation names are each unique in their
/// list, ignoring letter case. A <c>parallel</c> step's depth, branches and completion, and a <c>repeat</c> step's depth,
/// kind, limits and durations, are checked by <see cref="CheckBlocks"/>, see <c>docs/reference/process-blocks.md#compile-checks</c>.
/// A repeat's <c>forEach</c> is checked by <see cref="CheckRepeatItems"/>.
/// Every problem of a process is
/// reported in one pass, and a root cause is reported once: a later step with a name already used
/// is left out of the reachability, end and cycle checks, a step with a transition to an
/// unknown step is not also reported as having no path to an end, and a form, entity, role,
/// connector or event file that was not loaded because of its own errors, or a package that failed
/// pinning, is not reported again. A <c>subProcess</c> step names a process of the application.
/// With no subject the child takes every one of its parameters, each named once, and a <c>subject</c>
/// is not allowed. A child with a subject takes a <c>subject</c> expression that gives a record of
/// its entity, which may be left out only when the parent runs for a record of the same entity, and
/// no <c>parameters</c>. The expressions type-check over the same scope as a condition. No process
/// starts itself through <c>subProcess</c> steps, directly or through others. A step in the body of a repeat reads the pass of
/// that repeat and of the repeats around it, as <c>&lt;as&gt;.number</c> and, for <c>forEach</c>, <c>&lt;as&gt;.item</c>, and so does the
/// repeat's <c>gather.value</c>, see <see cref="StepScopes"/>. A pass name that is taken or reserved is
/// <see cref="DiagnosticCodes.InvalidRepeatPass"/>. See <c>docs/reference/process-blocks.md#repeat-step</c>.
/// </summary>
internal static class ProcessChecker
{
    private const int DefaultRetryAttempts = 3;

    private const string DefaultPassName = "pass";

    private static readonly TimeSpan _defaultRetryBackoff = TimeSpan.FromSeconds(30);

    /// <summary>
    /// Checks <paramref name="processes"/>, which come in path order. <paramref name="ownerOf"/>
    /// names the owner of a child entity, or gives null for a root entity.
    /// <paramref name="findRole"/> finds a declared role by name, compared exactly.
    /// <paramref name="findConnector"/> finds a loaded connector by name, ignoring letter case, and
    /// <paramref name="findEvent"/> a loaded event. <paramref name="findPackage"/> finds the pinned
    /// package version by id, compared exactly. <paramref name="declaredPackageIds"/> holds the ids
    /// the application lists in <c>packages</c>, or is null when <c>application.json</c> was not
    /// loaded. <paramref name="findPage"/> finds a loaded page by name and <paramref name="unloadedPageNames"/>
    /// holds the pages that failed to load. <paramref name="textValues"/> gives the value of a text key
    /// in each locale that has it. <paramref name="findProcess"/> finds a process by name, ignoring letter case.
    /// <paramref name="findDataSource"/> finds a loaded data source by name, and <paramref name="unloadedDataSourceNames"/>
    /// holds the data sources that failed to load.
    /// <paramref name="roleSlots"/> is set for the processes of a module: a task's assignee and an escalation's
    /// <c>reassign</c> then name one of the module's role slots, not a role. <paramref name="webhookEvents"/>
    /// holds the names of the events that a webhook names, and a <c>raiseEvent</c> step never maps a
    /// sensitive field's value into one of them.
    /// </summary>
    public static void Check(
        IReadOnlyList<ProcessResource> processes,
        Func<string, EntityResource?> findEntity,
        Func<string, string?> ownerOf,
        IReadOnlySet<string> unloadedEntityNames,
        Func<string, FormResource?> findForm,
        IReadOnlySet<string> unloadedFormNames,
        Func<string, RoleResource?> findRole,
        IReadOnlySet<string> unloadedRoleNames,
        Func<string, ConnectorResource?> findConnector,
        IReadOnlySet<string> unloadedConnectorNames,
        Func<string, EventResource?> findEvent,
        IReadOnlySet<string> unloadedEventNames,
        Func<string, PinnedOperations?> findPackage,
        IReadOnlySet<string>? declaredPackageIds,
        Func<string, PageResource?> findPage,
        IReadOnlySet<string> unloadedPageNames,
        Func<string, IReadOnlyList<(string Locale, string Value)>> textValues,
        Func<string, ProcessResource?> findProcess,
        IReadOnlySet<string> unloadedProcessNames,
        Func<string, DataSourceResource?> findDataSource,
        IReadOnlySet<string> unloadedDataSourceNames,
        ModuleReferences moduleReferences,
        ReferenceIndexBuilder references,
        IEnumerable<ExpressionRule> rules,
        IReadOnlySet<string> modules,
        List<Diagnostic> diagnostics,
        Func<string, ModuleConnectorSlot?>? findSlot = null,
        (string ModuleId, IReadOnlySet<string> Slots)? roleSlots = null,
        IReadOnlySet<string>? webhookEvents = null)
    {
        foreach (var process in processes)
        {
            void Report(string code, string message, string path) =>
                diagnostics.Add(new Diagnostic(code, message, process.File, path, process.Id));

            if (process.Entity is null)
            {
                CheckWithoutSubject(
                    process,
                    rules,
                    modules,
                    findEntity,
                    ownerOf,
                    unloadedEntityNames,
                    findConnector,
                    unloadedConnectorNames,
                    findEvent,
                    unloadedEventNames,
                    findPackage,
                    declaredPackageIds,
                    findRole,
                    unloadedRoleNames,
                    findPage,
                    unloadedPageNames,
                    textValues,
                    findProcess,
                    unloadedProcessNames,
                    findDataSource,
                    unloadedDataSourceNames,
                    moduleReferences,
                    references,
                    Report,
                    diagnostics,
                    findSlot);
                continue;
            }

            if (process.Parameters is not null)
            {
                Report(
                    DiagnosticCodes.InvalidProcessSubject,
                    "A process has either an 'entity' or 'parameters', not both. A process with an entity runs for a record of that entity, and a process with parameters has no subject.",
                    "/parameters");
            }

            var entity = findEntity(process.Entity);
            if (entity is not null)
            {
                references.Add(process, "/entity", ReferenceRelations.ProcessEntity, ResourceNode.Of(entity));
            }

            if (entity is null)
            {
                // An entity file that was not loaded because of its own errors is not reported again.
                if (!unloadedEntityNames.Contains(process.Entity))
                {
                    Report(
                        DiagnosticCodes.UnknownProcessEntity,
                        $"The entity '{process.Entity}' was not found. No loaded entity has that name.",
                        "/entity");
                }
            }
            else if (ownerOf(entity.Name) is { } owner)
            {
                // A child row is written only through its owner, so it cannot be a subject record.
                // The expressions are still checked against the entity.
                Report(
                    DiagnosticCodes.ProcessOverChildEntity,
                    $"The entity '{entity.Name}' is a child entity owned by '{owner}'. A process runs for a record of a root entity.",
                    "/entity");
            }

            CheckGraph(process, Report);

            var variables = CheckVariables(process, entity?.Fields.Select(field => field.Name) ?? [], rules, Report);

            // The expressions cannot be checked without the entity.
            StepScopes? scopes = null;
            if (entity is not null)
            {
                scopes = new StepScopes(
                    process,
                    ExpressionScopes.ForProcess(entity.Name, entity.Fields, rules, findEntity, modules, variables.ScopeNames),
                    passes => ExpressionScopes.ForProcess(entity.Name, entity.Fields, rules, findEntity, modules, variables.ScopeNames, passes),
                    repeat => ItemEntityOf(repeat, entity, findDataSource));
                CheckConditions(process, scopes, variables, references, Report);
            }

            CheckRepeatPasses(process, entity, rules, Report);

            ExpressionScope ChildScope(EntityResource child) =>
                ExpressionScopes.ForProcess(child.Name, child.Fields, rules, findEntity, modules);

            CheckOperations(
                process,
                entity,
                scopes,
                variables,
                ChildScope,
                findEntity,
                ownerOf,
                unloadedEntityNames,
                findConnector,
                unloadedConnectorNames,
                findEvent,
                unloadedEventNames,
                findPackage,
                declaredPackageIds,
                findRole,
                unloadedRoleNames,
                findPage,
                unloadedPageNames,
                textValues,
                references,
                Report,
                diagnostics,
                findSlot,
                webhookEvents);

            CheckSubProcesses(process, entity, scopes, findEntity, findProcess, unloadedProcessNames, moduleReferences, references, Report);

            CheckTasks(process, entity, scopes, findEntity, findForm, unloadedFormNames, findRole, unloadedRoleNames, references, Report, roleSlots);

            CheckEscalations(process, entity, scopes, findEntity, findRole, unloadedRoleNames, findPage, unloadedPageNames, textValues, references, Report, diagnostics, roleSlots);

            CheckTimers(process, scopes, references, Report);

            CheckRepeatItems(process, entity, findDataSource, unloadedDataSourceNames, Report);

            CheckWaitEvents(process, entity, findEntity, findEvent, unloadedEventNames, references, Report);

            CheckTextKeys(process, references, diagnostics);
        }

        CheckSubProcessCycles(processes, findProcess, diagnostics);
    }

    /// <summary>
    /// Checks a process that has no <c>entity</c>. With no <c>parameters</c> either, it has no
    /// subject to check against, so only the step graph and the text keys are checked. With
    /// <c>parameters</c>, a repeated name, ignoring letter case, is reported once, and the start
    /// condition, decision <c>when</c>, connector or package inputs and sub-process expressions are
    /// checked over the parameters and the named rules. A step that needs a subject record is reported once at the
    /// property to change, and its other properties are not checked.
    /// </summary>
    private static void CheckWithoutSubject(
        ProcessResource process,
        IEnumerable<ExpressionRule> rules,
        IReadOnlySet<string> modules,
        Func<string, EntityResource?> findEntity,
        Func<string, string?> ownerOf,
        IReadOnlySet<string> unloadedEntityNames,
        Func<string, ConnectorResource?> findConnector,
        IReadOnlySet<string> unloadedConnectorNames,
        Func<string, EventResource?> findEvent,
        IReadOnlySet<string> unloadedEventNames,
        Func<string, PinnedOperations?> findPackage,
        IReadOnlySet<string>? declaredPackageIds,
        Func<string, RoleResource?> findRole,
        IReadOnlySet<string> unloadedRoleNames,
        Func<string, PageResource?> findPage,
        IReadOnlySet<string> unloadedPageNames,
        Func<string, IReadOnlyList<(string Locale, string Value)>> textValues,
        Func<string, ProcessResource?> findProcess,
        IReadOnlySet<string> unloadedProcessNames,
        Func<string, DataSourceResource?> findDataSource,
        IReadOnlySet<string> unloadedDataSourceNames,
        ModuleReferences moduleReferences,
        ReferenceIndexBuilder references,
        Action<string, string, string> report,
        List<Diagnostic> diagnostics,
        Func<string, ModuleConnectorSlot?>? findSlot)
    {
        if (process.Parameters is not { } parameters)
        {
            report(
                DiagnosticCodes.InvalidProcessSubject,
                "A process needs either an 'entity', to run for a record of that entity, or 'parameters', to run without a subject.",
                "");
            CheckGraph(process, report);
            CheckTextKeys(process, references, diagnostics);
            return;
        }

        var firstIndexByName = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (var index = 0; index < parameters.Count; index++)
        {
            var name = parameters[index].Name;
            if (!firstIndexByName.TryAdd(name, index))
            {
                var firstIndex = firstIndexByName[name];
                report(
                    DiagnosticCodes.DuplicateProcessParameter,
                    $"The parameter name '{name}' is already used by parameter '{parameters[firstIndex].Name}' at '/parameters/{firstIndex}'.",
                    $"/parameters/{index}/name");
            }
        }

        CheckGraph(process, report);

        var variables = CheckVariables(process, [], rules, report);
        var scopes = new StepScopes(
            process,
            ExpressionScopes.ForProcessParameters(parameters, rules, modules, variables.ScopeNames),
            passes => ExpressionScopes.ForProcessParameters(parameters, rules, modules, variables.ScopeNames, findEntity, passes),
            repeat => ItemEntityOf(repeat, null, findDataSource));
        CheckConditions(process, scopes, variables, references, report);
        CheckRepeatPasses(process, null, rules, report);
        CheckSubjectSteps(process, report);

        // A step that needs a subject record is skipped, as CheckSubjectSteps has reported it.
        CheckOperations(
            process,
            null,
            scopes,
            variables,
            child => ExpressionScopes.ForProcess(child.Name, child.Fields, rules, findEntity, modules),
            findEntity,
            ownerOf,
            unloadedEntityNames,
            findConnector,
            unloadedConnectorNames,
            findEvent,
            unloadedEventNames,
            findPackage,
            declaredPackageIds,
            findRole,
            unloadedRoleNames,
            findPage,
            unloadedPageNames,
            textValues,
            references,
            report,
            diagnostics,
            findSlot,
            null);

        CheckTimers(process, scopes, references, report);

        CheckRepeatItems(process, null, findDataSource, unloadedDataSourceNames, report);

        CheckSubProcesses(process, null, scopes, findEntity, findProcess, unloadedProcessNames, moduleReferences, references, report);

        CheckTextKeys(process, references, diagnostics);
    }

    /// <summary>
    /// Reports each step of a process without a subject that needs a subject record: a task or a
    /// <c>waitEvent</c> step, at its <c>type</c>, an <c>updateRecord</c> or <c>raiseEvent</c>, at its <c>operation</c>, and a
    /// connector or package call that writes outputs, at its <c>output</c>. An output is written to
    /// a field of the subject, and a task, an update, a raised event and a waited-for event are about its record.
    /// </summary>
    private static void CheckSubjectSteps(ProcessResource process, Action<string, string, string> report)
    {
        foreach (var (step, path) in StepsOf(process))
        {
            if (step.Type == ProcessStepDefinition.TaskStep)
            {
                report(
                    DiagnosticCodes.StepNeedsSubject,
                    "A task is about a subject record, so a process without a subject cannot have one. Give the process an 'entity' instead of 'parameters', or remove the task.",
                    $"{path}/type");
                continue;
            }

            if (step.Type == ProcessStepDefinition.WaitEvent)
            {
                report(
                    DiagnosticCodes.StepNeedsSubject,
                    "A wait for event step waits for an event about the subject record, so a process without a subject cannot have one. Give the process an 'entity' instead of 'parameters', or remove the step.",
                    $"{path}/type");
                continue;
            }

            if (step.Type != ProcessStepDefinition.OperationStep)
            {
                continue;
            }

            if (string.Equals(step.Operation, ProcessStepDefinition.UpdateRecord, StringComparison.Ordinal)
                || string.Equals(step.Operation, ProcessStepDefinition.RaiseEvent, StringComparison.Ordinal))
            {
                report(
                    DiagnosticCodes.StepNeedsSubject,
                    $"The operation '{step.Operation}' is about a subject record, so a process without a subject cannot use it. Give the process an 'entity' instead of 'parameters', or remove the step.",
                    $"{path}/operation");
            }
            else if (step.Output is { Count: > 0 })
            {
                report(
                    DiagnosticCodes.StepNeedsSubject,
                    "An output is written to a field of the subject record, so a process without a subject cannot have one. Give the process an 'entity' instead of 'parameters', or remove the output.",
                    $"{path}/output");
            }
        }
    }

    /// <summary>
    /// Checks each <c>subProcess</c> step against the process it names, found ignoring letter case.
    /// A name under a module that the application does not declare is <c>AXC0207</c>. Any other name
    /// that is not found is reported, unless its file was not loaded because of its own errors, and then the step's <c>subject</c> and <c>parameters</c> are not checked. A child
    /// without a subject takes no <c>subject</c> and every one of its parameters, each named once,
    /// ignoring letter case, with an expression that fits the parameter's type over
    /// <paramref name="scopes"/>. A child with a subject takes no <c>parameters</c>. Its
    /// <c>subject</c> is needed when the parent has no subject, or when both entities are known and
    /// differ, and it is an expression over <paramref name="scopes"/> that gives a reference to the
    /// child's entity. The expressions are not checked when <paramref name="scopes"/> is null, which
    /// is when the subject entity is unknown, and the entities are not compared when either is unknown.
    /// </summary>
    private static void CheckSubProcesses(
        ProcessResource process,
        EntityResource? entity,
        StepScopes? scopes,
        Func<string, EntityResource?> findEntity,
        Func<string, ProcessResource?> findProcess,
        IReadOnlySet<string> unloadedProcessNames,
        ModuleReferences moduleReferences,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        foreach (var (step, path) in StepsOf(process))
        {
            var scope = scopes?.Of(step);
            if (step.Type != ProcessStepDefinition.SubProcess)
            {
                continue;
            }

            if (moduleReferences.Find(step.Process!, findProcess) is not { } child)
            {
                // A process file that was not loaded because of its own errors is not reported again.
                if (!unloadedProcessNames.Contains(step.Process!)
                    && !moduleReferences.ReportUndeclared(step.Process!, $"{path}/process", report))
                {
                    report(
                        DiagnosticCodes.UnknownSubProcess,
                        $"The process '{step.Process}' was not found. The application has no process with that name.",
                        $"{path}/process");
                }

                continue;
            }

            if (child.Entity is null)
            {
                CheckSubProcessParameters(process, step, path, child, scope, references, report);
            }
            else
            {
                CheckSubProcessSubject(process, step, path, child, entity, scope, findEntity, references, report);
            }
        }
    }

    private static void CheckSubProcessParameters(
        ProcessResource process,
        ProcessStepDefinition step,
        string path,
        ProcessResource child,
        ExpressionScope? scope,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        if (step.Subject is not null)
        {
            report(
                DiagnosticCodes.InvalidSubProcessSubject,
                $"The process '{child.Name}' has no subject, so the step cannot give a 'subject'. Give its parameters in 'parameters' instead.",
                $"{path}/subject");
        }

        var declared = child.Parameters ?? [];
        var givenBy = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (key, expression) in step.Parameters ?? new Dictionary<string, string>())
        {
            var keyPath = $"{path}/parameters/{key}";
            var parameter = declared.FirstOrDefault(candidate => string.Equals(candidate.Name, key, StringComparison.OrdinalIgnoreCase));
            if (parameter is null)
            {
                report(
                    DiagnosticCodes.InvalidSubProcessParameters,
                    $"The parameter '{key}' was not found. The process '{child.Name}' has no parameter with that name.",
                    keyPath);
                continue;
            }

            if (!givenBy.TryAdd(parameter.Name, key))
            {
                report(
                    DiagnosticCodes.InvalidSubProcessParameters,
                    $"The parameter '{parameter.Name}' is already given by '{givenBy[parameter.Name]}' in this step.",
                    keyPath);
                continue;
            }

            // The expression cannot be checked without the subject entity.
            if (scope is null)
            {
                continue;
            }

            var problem = CheckExpression(process, expression, scope, ExpressionScopes.TypeOf(parameter.Type), keyPath, references);
            if (problem is not null)
            {
                report(problem.Code, problem.Message, keyPath);
            }
        }

        foreach (var parameter in declared)
        {
            if (!givenBy.ContainsKey(parameter.Name))
            {
                report(
                    DiagnosticCodes.InvalidSubProcessParameters,
                    $"The parameter '{parameter.Name}' is needed by the process '{child.Name}', but the step does not give it.",
                    $"{path}/parameters");
            }
        }
    }

    private static void CheckSubProcessSubject(
        ProcessResource process,
        ProcessStepDefinition step,
        string path,
        ProcessResource child,
        EntityResource? entity,
        ExpressionScope? scope,
        Func<string, EntityResource?> findEntity,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        if (step.Parameters is not null)
        {
            report(
                DiagnosticCodes.InvalidSubProcessParameters,
                $"The process '{child.Name}' has a subject, so the step cannot give 'parameters'. Give the record it runs for in 'subject' instead.",
                $"{path}/parameters");
        }

        var childEntity = findEntity(child.Entity!);
        if (step.Subject is not { } subject)
        {
            if (process.Entity is null)
            {
                report(
                    DiagnosticCodes.InvalidSubProcessSubject,
                    $"The process '{child.Name}' runs for a record of '{child.Entity}', and this process has no subject. Give a 'subject' that names the record.",
                    path);
            }
            else if (entity is not null && childEntity is not null && !ReferenceEquals(entity, childEntity))
            {
                report(
                    DiagnosticCodes.InvalidSubProcessSubject,
                    $"The process '{child.Name}' runs for a record of '{childEntity.Name}', and this process for one of '{entity.Name}'. Give a 'subject' that names the record.",
                    path);
            }

            return;
        }

        // The expression cannot be checked without both entities.
        if (scope is null || childEntity is null)
        {
            return;
        }

        var problem = CheckExpression(process, subject, scope, ExpressionType.Reference(childEntity.Name), $"{path}/subject", references);
        if (problem is not null)
        {
            report(problem.Code, problem.Message, $"{path}/subject");
        }
    }

    /// <summary>
    /// Reports each <c>subProcess</c> step that closes a loop between processes: the process it
    /// starts reaches the step's own process through <c>subProcess</c> steps, or is that process. The
    /// instances would start each other for ever. A step is reported once, at its <c>process</c>,
    /// naming the shortest chain back to its process. Processes are found by name, ignoring letter
    /// case, and a name that is not found has no children.
    /// </summary>
    private static void CheckSubProcessCycles(
        IReadOnlyList<ProcessResource> processes, Func<string, ProcessResource?> findProcess, List<Diagnostic> diagnostics)
    {
        List<(string Path, ProcessResource Child)> Children(ProcessResource process) =>
        [
            .. StepsOf(process)
                .Where(pair => pair.Step.Type == ProcessStepDefinition.SubProcess)
                .Select(pair => (pair.Path, Child: findProcess(pair.Step.Process!)))
                .Where(pair => pair.Child is not null)
                .Select(pair => (pair.Path, pair.Child!)),
        ];

        foreach (var process in processes)
        {
            foreach (var (path, child) in Children(process))
            {
                // A breadth-first walk from the child gives the shortest way back to the process.
                var previous = new Dictionary<string, ProcessResource>(StringComparer.Ordinal);
                var queue = new Queue<ProcessResource>([child]);
                var visited = new HashSet<string>(StringComparer.Ordinal) { child.File };
                var found = string.Equals(child.File, process.File, StringComparison.Ordinal);
                while (!found && queue.TryDequeue(out var current))
                {
                    foreach (var (_, next) in Children(current))
                    {
                        if (!visited.Add(next.File))
                        {
                            continue;
                        }

                        previous[next.File] = current;
                        if (string.Equals(next.File, process.File, StringComparison.Ordinal))
                        {
                            found = true;
                            break;
                        }

                        queue.Enqueue(next);
                    }
                }

                if (!found)
                {
                    continue;
                }

                // The way from the child to the process's last step, then back to the process.
                var way = new List<ProcessResource>();
                if (!string.Equals(child.File, process.File, StringComparison.Ordinal))
                {
                    for (var member = previous[process.File]; ; member = previous[member.File])
                    {
                        way.Add(member);
                        if (string.Equals(member.File, child.File, StringComparison.Ordinal))
                        {
                            break;
                        }
                    }

                    way.Reverse();
                }

                var chain = new[] { process }.Concat(way).Append(process);

                var names = string.Join(" → ", chain.Select(member => $"'{member.Name}'"));
                diagnostics.Add(new Diagnostic(
                    DiagnosticCodes.SubProcessCycle,
                    $"Processes {names} start each other through sub-process steps, so they would never end.",
                    process.File,
                    $"{path}/process",
                    process.Id));
            }
        }
    }

    private static void CheckTextKeys(ProcessResource process, ReferenceIndexBuilder references, List<Diagnostic> diagnostics)
    {
        ApplicationCompiler.CheckTextKey(process.Title, process, "/title", references, diagnostics);

        if (process.StartCondition is { } startCondition)
        {
            ApplicationCompiler.CheckTextKey(startCondition.Message, process, "/startCondition/message", references, diagnostics);
        }

        foreach (var (step, path) in StepsOf(process))
        {
            ApplicationCompiler.CheckTextKey(step.Label, process, $"{path}/label", references, diagnostics);
            var branches = step.Branches ?? [];
            for (var branch = 0; branch < branches.Count; branch++)
            {
                ApplicationCompiler.CheckTextKey(branches[branch].Label, process, $"{path}/branches/{branch}/label", references, diagnostics);
            }

            var outcomes = step.Outcomes ?? [];
            for (var outcome = 0; outcome < outcomes.Count; outcome++)
            {
                ApplicationCompiler.CheckTextKey(outcomes[outcome].Label, process, $"{path}/outcomes/{outcome}/label", references, diagnostics);
            }
        }
    }

    /// <summary>
    /// Builds a checked process. Each transition is the declared name of the step it names, and each
    /// condition is compiled over the subject entity's fields, its child collections, the named rules
    /// and paths through reference fields. The fields an operation sets are in the entity's
    /// declaration order, so a release rebuilt from its stored files has the same model. A task's
    /// form is resolved and its <c>dueIn</c> becomes a fixed duration. A connector call holds the
    /// declared names of its connector, its operation, its inputs and outputs and their fields. Its
    /// inputs and outputs are in the operation's declaration order, and its retry policy has the
    /// defaults filled in. A raised event holds the event's declared name, and its payload is in the
    /// event's declaration order. A package operation holds the package id, the pinned version, the
    /// manifest's declared operation name, inputs and outputs in the manifest's order, the retry
    /// policy with the defaults filled in, and the manifest's <c>idempotent</c> and <c>timeout</c>. A
    /// notify step holds its recipients and channels in file order and its placeholder values in ordinal
    /// order of their names. The page it opens holds the page's declared name, and the parameters it gives
    /// are in the page's declaration order. A
    /// sub-process step holds the child's id and declared name, the compiled <c>subject</c> as a
    /// reference to the child's entity, and the parameters in the child's declaration order. The model
    /// holds the declared variables, and a <c>setVariables</c> step holds its assignments in the order
    /// the variables are declared.
    /// </summary>
    public static ProcessModel Build(
        ProcessResource process,
        Func<string, EntityResource?> findEntity,
        Func<string, FormResource?> findForm,
        Func<string, ConnectorResource?> findConnector,
        Func<string, EventResource?> findEvent,
        Func<string, PinnedOperations?> findPackage,
        Func<string, PageResource?> findPage,
        Func<string, ProcessResource?> findProcess,
        Func<string, DataSourceResource?> findDataSource,
        IEnumerable<ExpressionRule> rules,
        IReadOnlySet<string> modules,
        Func<string, string>? mapRole = null)
    {
        // A checked process without a subject has no task, update, raised event or output, so the
        // builders of those use the entity only when there is one.
        var entity = process.Entity is { } subjectName ? findEntity(subjectName)! : null;
        // A checked process has no refused variable, so every declaration is valid and ScopeNames is the one list of names the scope reads.
        var declared = process.Variables ?? [];
        var variables = new ProcessVariables(declared, declared).ScopeNames.ToList();
        var rootScope = entity is null
            ? ExpressionScopes.ForProcessParameters(process.Parameters!, rules, modules, variables)
            : ExpressionScopes.ForProcess(entity.Name, entity.Fields, rules, findEntity, modules, variables);
        var scopes = new StepScopes(
            process,
            rootScope,
            passes => entity is null
                ? ExpressionScopes.ForProcessParameters(process.Parameters!, rules, modules, variables, findEntity, passes)
                : ExpressionScopes.ForProcess(entity.Name, entity.Fields, rules, findEntity, modules, variables, passes),
            repeat => ItemEntityOf(repeat, entity, findDataSource));

        static ExpressionModel Compile(string expression, ExpressionScope scope) =>
            ExpressionModel.Compile(expression, scope, ExpressionType.Boolean);

        // A checked process has unique step names across every list of steps, and a transition names a step of its own list,
        // so a name gives exactly one step.
        string Resolve(string name) =>
            ListsOf(process).SelectMany(list => list.Steps)
                .First(step => string.Equals(step.Name, name, StringComparison.OrdinalIgnoreCase)).Name;

        // A checked set names each field once, ignoring letter case.
        List<RecordAssignmentModel> Assign(EntityResource target, IReadOnlyDictionary<string, string> set, ExpressionScope scope)
        {
            var values = new Dictionary<string, string>(set, StringComparer.OrdinalIgnoreCase);
            return
            [
                .. target.Fields
                    .Where(field => values.ContainsKey(field.Name))
                    .Select(field => new RecordAssignmentModel(
                        field.Name,
                        ExpressionModel.Compile(values[field.Name], scope, ExpressionScopes.TypeOf(field)!, stepSet: true))),
            ];
        }

        // A checked set names each variable once, ignoring letter case, and a variable that is not a list.
        SetVariablesStepModel BuildSetVariables(ProcessStepDefinition step)
        {
            var values = new Dictionary<string, string>(step.Set!, StringComparer.OrdinalIgnoreCase);
            return new SetVariablesStepModel(
                step.Name,
                [
                    .. process.Variables!
                        .Where(variable => values.ContainsKey(variable.Name))
                        .Select(variable => new VariableAssignmentModel(
                            variable.Name,
                            ExpressionModel.Compile(values[variable.Name], scopes.Of(step), ExpressionScopes.TypeOf(variable.Type)))),
                ],
                Resolve(step.Next!));
        }

        // A checked timer has exactly one of wait and until, and a valid wait.
        TimerStepModel BuildTimer(ProcessStepDefinition step)
        {
            var scope = scopes.Of(step);
            TimeSpan? wait = step.Wait is { } text && IsoDuration.TryParse(text, out var duration) ? duration : null;
            return new TimerStepModel(
                step.Name,
                wait,
                step.Until is { } until ? ExpressionModel.Compile(until, scope, ExpressionType.DateTime) : null,
                Resolve(step.Next!));
        }

        // A checked wait for event step has a loaded event in each entry, and a valid timeout. A step written with
        // one event has one entry.
        WaitEventStepModel BuildWaitEvent(ProcessStepDefinition step)
        {
            IReadOnlyList<WaitEventEntryDefinition> entries = step.Events
                ?? [new WaitEventEntryDefinition { Event = step.Event!, When = step.When, Next = step.Next! }];
            return new WaitEventStepModel(
                step.Name,
                [
                    .. entries.Select(entry =>
                    {
                        var @event = findEvent(entry.Event)!;
                        return new WaitEventEntryModel(
                            @event.Name,
                            entry.When is { } when ? ExpressionModel.Compile(when, ExpressionScopes.ForEventPayload(@event.Fields), ExpressionType.Boolean) : null,
                            Resolve(entry.Next));
                    }),
                ],
                step.Timeout is { } timeout && IsoDuration.TryParse(timeout.After, out var after)
                    ? new WaitTimeoutModel(after, timeout.After, Resolve(timeout.Next))
                    : null);
        }

        // A checked assignee has exactly one of user, role and users. A module process names a role slot, and
        // mapRole gives the application role the slot maps to. The users of a checked assignee come from a
        // collection of the scope, and user is compiled over one of its items.
        TaskAssigneeModel BuildAssignee(TaskAssigneeDefinition assignee, ExpressionScope scope)
        {
            if (assignee.Users is { } users)
            {
                scope.TryGetCollection(users.From, out var collection);
                return new TaskAssigneeModel(null, null)
                {
                    Users = new TaskUsersModel(collection!.Name, ExpressionModel.Compile(users.User, collection.Items, ExpressionType.Text)),
                };
            }

            return new TaskAssigneeModel(
                assignee.User is { } user ? ExpressionModel.Compile(user, scope, ExpressionType.Text) : null,
                assignee.Role is { } role && mapRole is not null ? mapRole(role) : assignee.Role);
        }

        // A checked notification has recipients that each have one kind, a loaded page when it opens one, and
        // parameters that each name a parameter of that page once.
        (List<NotifyRecipientModel> Recipients, List<NotifyValueModel> Values, NotifyOpenModel? Open) BuildNotification(
            IReadOnlyList<NotifyRecipientDefinition> to,
            NotifyMessageDefinition message,
            NotifyOpenDefinition? definition,
            ExpressionScope scope)
        {
            NotifyOpenModel? open = null;
            if (definition is not null)
            {
                var target = findPage(definition.Page)!;
                var given = new Dictionary<string, string>(definition.Parameters ?? new Dictionary<string, string>(), StringComparer.OrdinalIgnoreCase);
                open = new NotifyOpenModel(
                    new PageReference(target.Id, target.Name),
                    [
                        .. target.Parameters
                            .Where(parameter => given.ContainsKey(parameter.Name))
                            .Select(parameter => new NotifyParameterModel(
                                parameter.Name,
                                ExpressionModel.Compile(given[parameter.Name], scope, NavigateChecker.ExpectedType(parameter)!))),
                    ]);
            }

            return (
                [
                    .. to.Select(recipient => new NotifyRecipientModel(
                        recipient.User is { } user ? ExpressionModel.Compile(user, scope, ExpressionType.Text) : null,
                        recipient.Role,
                        recipient.Email is { } email ? ExpressionModel.Compile(email, scope, ExpressionType.Text) : null)),
                ],
                [
                    .. (message.Values ?? new Dictionary<string, string>())
                        .OrderBy(pair => pair.Key, StringComparer.Ordinal)
                        .Select(pair => new NotifyValueModel(pair.Key, ExpressionModel.Compile(pair.Value, scope, ExpressionType.Null))),
                ],
                open);
        }

        // A checked escalation has a valid after, and the assignee and notification it has are checked too.
        TaskEscalationModel BuildEscalation(TaskEscalationDefinition escalation, ExpressionScope scope)
        {
            var after = IsoDuration.TryParse(escalation.After, out var parsed) ? parsed : default;
            TaskEscalationNotifyModel? notify = null;
            if (escalation.Notify is { } definition)
            {
                var (recipients, values, open) = BuildNotification(definition.To, definition.Message, definition.Open, scope);
                notify = new TaskEscalationNotifyModel(
                    recipients,
                    [.. definition.Channels],
                    definition.Message.Subject,
                    definition.Message.Body,
                    values,
                    open,
                    definition.Kind ?? NotificationKinds.Info);
            }

            return new TaskEscalationModel(after, escalation.Reassign is { } reassign ? BuildAssignee(reassign, scope) : null, notify);
        }

        // A checked task has exactly one of user, role and users, a loaded form and a valid dueIn. A task with users
        // has a completion whose otherwise names one of its outcomes, ignoring letter case.
        TaskStepModel BuildTask(ProcessStepDefinition step)
        {
            var scope = scopes.Of(step);
            var form = findForm(step.Form!)!;
            TimeSpan? dueIn = step.DueIn is { } text && IsoDuration.TryParse(text, out var duration) ? duration : null;
            return new TaskStepModel(
                step.Name,
                BuildAssignee(step.Assignee!, scope),
                new FormReference(form.Id, form.Name),
                dueIn,
                step.Outcomes!.Select(outcome => new TaskOutcomeModel(outcome.Name, outcome.Label, Resolve(outcome.Next))).ToList(),
                step.Deadline is { } deadline && IsoDuration.TryParse(deadline.After, out var after)
                    ? new TaskDeadlineModel(after, Resolve(deadline.Next))
                    : null,
                [.. (step.Escalations ?? []).Select(escalation => BuildEscalation(escalation, scope))])
            {
                Label = step.Label!,
                Completion = step.Completion is { } completion
                    ? new TaskCompletionModel(
                        completion.Rule!,
                        completion.Rule == TaskCompletionRules.Count ? (int)completion.Count! : null,
                        step.Outcomes!.First(outcome => string.Equals(outcome.Name, completion.Otherwise, StringComparison.OrdinalIgnoreCase)).Name)
                    : null,
            };
        }

        // A checked mapping names each input once and fits its shape. Its inputs are in the operation's
        // order, and the items of a list are compiled over a row of its child collection.
        IReadOnlyList<ConnectorInputModel> BuildInputs(
            IReadOnlyList<OperationField> fields,
            IReadOnlyDictionary<string, InputMappingDefinition> mappings,
            EntityResource? subject,
            ExpressionScope inputScope)
        {
            var given = new Dictionary<string, InputMappingDefinition>(mappings, StringComparer.OrdinalIgnoreCase);
            var models = new List<ConnectorInputModel>();
            foreach (var input in fields.Where(candidate => given.ContainsKey(candidate.Name)))
            {
                var mapping = given[input.Name];
                if (mapping.Expression is { } expression)
                {
                    models.Add(new ConnectorInputModel(input.Name, ExpressionModel.Compile(expression, inputScope, ExpressionScopes.TypeOf(input.Type))) { Required = input.Required });
                }
                else if (mapping.From is { } from)
                {
                    var collection = FindField(subject!, from)!;
                    var child = findEntity(collection.Target!)!;
                    models.Add(new ConnectorInputModel(input.Name, null)
                    {
                        From = collection.Name,
                        Fields = BuildInputs(input.Fields, mapping.Fields!, child, ExpressionScopes.ForProcess(child.Name, child.Fields, rules, findEntity, modules)),
                        Required = input.Required,
                    });
                }
                else
                {
                    models.Add(new ConnectorInputModel(input.Name, null)
                    {
                        Fields = BuildInputs(input.Fields, mapping.Fields!, subject, inputScope),
                        Required = input.Required,
                    });
                }
            }

            return models;
        }

        // A checked call names a loaded connector and operation, and each input, output and field once.
        CallConnectorStepModel BuildConnectorCall(ProcessStepDefinition step)
        {
            var scope = scopes.Of(step);
            var connector = findConnector(step.Connector!.Name)!;
            var operation = FindOperation(connector, step.Connector.Operation)!;
            var outputs = new Dictionary<string, string>(step.Output ?? new Dictionary<string, string>(), StringComparer.OrdinalIgnoreCase);
            TimeSpan? backoff = step.Retry?.Backoff is { } text && IsoDuration.TryParse(text, out var duration) ? duration : null;
            return new CallConnectorStepModel(
                step.Name,
                connector.Name,
                operation.Name,
                BuildInputs(ToFields(operation.Input), step.Input!, entity, scope),
                [
                    .. operation.Output
                        .Where(output => outputs.ContainsKey(output.Name))
                        .Select(output => new ConnectorOutputModel(output.Name, FindField(entity!, outputs[output.Name])!.Name)),
                ],
                new RetryPolicyModel(step.Retry?.Attempts ?? DefaultRetryAttempts, backoff ?? _defaultRetryBackoff),
                Resolve(step.Next!));
        }

        // A checked call names a pinned package and one of its operations, and each input and output once.
        PackageOperationStepModel BuildPackageCall(ProcessStepDefinition step)
        {
            var scope = scopes.Of(step);
            var separator = step.Operation!.IndexOf('/', StringComparison.Ordinal);
            var package = findPackage(step.Operation[..separator])!;
            var operation = FindPackageOperation(package, step.Operation[(separator + 1)..])!;
            var outputs = new Dictionary<string, string>(step.Output ?? new Dictionary<string, string>(), StringComparer.OrdinalIgnoreCase);
            TimeSpan? backoff = step.Retry?.Backoff is { } text && IsoDuration.TryParse(text, out var duration) ? duration : null;
            return new PackageOperationStepModel(
                step.Name,
                package.Id,
                package.Version,
                operation.Name,
                BuildInputs(ToFields(operation.Input), step.Input!, entity, scope),
                [
                    .. operation.Output
                        .Where(output => outputs.ContainsKey(output.Name))
                        .Select(output => new ConnectorOutputModel(output.Name, FindField(entity!, outputs[output.Name])!.Name)),
                ],
                new RetryPolicyModel(step.Retry?.Attempts ?? DefaultRetryAttempts, backoff ?? _defaultRetryBackoff),
                operation.Idempotent,
                operation.Timeout,
                Resolve(step.Next!),
                operation.Capabilities,
                package.CustomerHosted);
        }

        // A checked step names a process of the application and gives what the process needs: a
        // subject for a child with one, unless it is the parent's own, or each of its parameters.
        SubProcessStepModel BuildSubProcess(ProcessStepDefinition step)
        {
            var scope = scopes.Of(step);
            var child = findProcess(step.Process!)!;
            var values = new Dictionary<string, string>(step.Parameters ?? new Dictionary<string, string>(), StringComparer.OrdinalIgnoreCase);
            return new SubProcessStepModel(
                step.Name,
                child.Id,
                child.Name,
                step.Subject is { } subject
                    ? ExpressionModel.Compile(subject, scope, ExpressionType.Reference(findEntity(child.Entity!)!.Name))
                    : null,
                [
                    .. (child.Parameters ?? [])
                        .Where(parameter => values.ContainsKey(parameter.Name))
                        .Select(parameter => new SubProcessParameterModel(
                            parameter.Name,
                            ExpressionModel.Compile(values[parameter.Name], scope, ExpressionScopes.TypeOf(parameter.Type)))),
                ],
                Resolve(step.Next!));
        }

        // A checked raise names a loaded event and gives each of its payload fields once.
        RaiseEventStepModel BuildRaiseEvent(ProcessStepDefinition step)
        {
            var scope = scopes.Of(step);
            var @event = findEvent(step.Event!)!;
            var fields = new Dictionary<string, string>(step.Fields!, StringComparer.OrdinalIgnoreCase);
            return new RaiseEventStepModel(
                step.Name,
                @event.Name,
                [
                    .. @event.Fields.Select(field => new EventPayloadModel(
                        field.Name,
                        ExpressionModel.Compile(fields[field.Name], scope, ExpressionScopes.TypeOf(field.Type)))),
                ],
                Resolve(step.Next!));
        }

        // A checked step names a loaded root entity and sets each of its fields at most once.
        CreateRecordStepModel BuildCreateRecord(ProcessStepDefinition step)
        {
            var scope = scopes.Of(step);
            var target = findEntity(step.Entity!)!;
            return new CreateRecordStepModel(step.Name, new EntityReference(target.Id, target.Name), Assign(target, step.Set!, scope), Resolve(step.Next!));
        }

        // A checked repeat has exactly one kind, limits that fit it, durations that parse and a body that is built like a parallel branch.
        // See docs/reference/process-blocks.md#repeat-step.
        RepeatStepModel BuildRepeat(ProcessStepDefinition step)
        {
            var scope = scopes.Of(step);
            var field = step.ForEach?.Field is { } fieldName ? FindField(entity!, fieldName) : null;
            var dataSource = step.ForEach?.DataSource is { } dataSourceName ? findDataSource(dataSourceName) : null;
            var kind = step.ForEach is not null ? "forEach" : step.Times is not null ? "times" : step.While is not null ? "while" : "until";
            return new RepeatStepModel(
                step.Name,
                kind,
                field?.Name,
                dataSource is null ? null : new DataSourceReference(dataSource.Id, dataSource.Name),
                step.Times is { } times ? ExpressionModel.Compile(times, scope, ExpressionType.Integer) : null,
                step.While is { } whileCondition ? Compile(whileCondition, scope) : null,
                step.Until is { } until ? Compile(until, scope) : null,
                step.AtOnce is { } atOnce ? (int)atOnce : null,
                Resolve(step.Start!),
                [.. step.Steps!.Select<ProcessStepDefinition, ProcessStepModel>(nested => BuildStep(nested) with { Label = nested.Label, OnError = ErrorPaths(nested) })],
                step.StopWhen is { } stopWhen ? Compile(stopWhen, scope) : null,
                step.WaitBetween is { } waitBetween ? Duration(waitBetween) : null,
                step.MaxPasses is { } maxPasses ? (int)maxPasses : null,
                step.MaxTime is { } maxTime ? Duration(maxTime) : null,
                Resolve(step.Next!))
            {
                As = PassName(step),
                Gather = step.Gather is { } gather
                    ? new RepeatGatherModel(gather.Into, ExpressionModel.Compile(gather.Value, scopes.BodyOf(step), ExpressionType.Null))
                    : null,
            };
        }

        // A checked repeat's durations parse.
        static TimeSpan? Duration(string text) => IsoDuration.TryParse(text, out var duration) ? duration : null;

        // A checked notify step has a notification that is built like the one of an escalation.
        NotifyStepModel BuildNotify(ProcessStepDefinition step)
        {
            var (recipients, values, open) = BuildNotification(step.To!, step.Message!, step.Open, scopes.Of(step));
            return new NotifyStepModel(
                step.Name,
                recipients,
                [.. step.Channels!],
                step.Message!.Subject,
                step.Message.Body,
                values,
                open,
                Resolve(step.Next!),
                step.Kind ?? NotificationKinds.Info);
        }

        return new ProcessModel
        {
            Id = process.Id,
            Name = process.Name,
            Title = process.Title,
            File = process.File,
            Entity = entity is null ? null : new EntityReference(entity.Id, entity.Name),
            Parameters = [.. process.Parameters?.Select(parameter => new ProcessParameterModel(parameter.Name, FieldTypes.Parse(parameter.Type))) ?? []],
            Variables = [.. process.Variables?.Select(variable => new ProcessVariableModel(variable.Name, FieldTypes.Parse(variable.Type), variable.List == true)) ?? []],
            StartCondition = process.StartCondition is { } startCondition
                ? new ProcessStartConditionModel(Compile(startCondition.Expression, rootScope), startCondition.Message)
                : null,
            Start = Resolve(process.Start),
            Steps = process.Steps
                .Select<ProcessStepDefinition, ProcessStepModel>(step => BuildStep(step) with { Label = step.Label, OnError = ErrorPaths(step) })
                .ToList(),
        };

        IReadOnlyList<StepErrorModel> ErrorPaths(ProcessStepDefinition step) =>
            step.OnError is { Count: > 0 } entries
                ? [.. entries.Select(entry => new StepErrorModel(entry.Error, Resolve(entry.Next)))]
                : Array.Empty<StepErrorModel>();

        ProcessStepModel BuildStep(ProcessStepDefinition step)
        {
            var scope = scopes.Of(step);
            return step.Type switch
            {
                ProcessStepDefinition.Decision => new DecisionStepModel(
                    step.Name,
                    step.Branches!.Select(branch => new DecisionBranchModel(branch.Name, Compile(branch.When!, scope), Resolve(branch.Next!)) { Label = branch.Label }).ToList(),
                    Resolve(step.Otherwise!)),
                ProcessStepDefinition.Parallel => new ParallelStepModel(
                    step.Name,
                    [
                        .. step.Branches!.Select(branch => new ParallelBranchModel(
                                branch.Name,
                                branch.When is { } when ? Compile(when, scope) : null,
                                Resolve(branch.Start!),
                                [.. branch.Steps!.Select<ProcessStepDefinition, ProcessStepModel>(nested => BuildStep(nested) with { Label = nested.Label, OnError = ErrorPaths(nested) })])
                            { Label = branch.Label }),
                    ],
                    step.Completion is { } completion
                        ? new ParallelCompletionModel(completion.Rule!, completion.Count is { } count ? (int)count : null, completion.Condition is { } condition ? Compile(condition, scope) : null)
                        : new ParallelCompletionModel(StepCompletionDefinition.All, null, null),
                    Resolve(step.Next!))
                {
                    NamesCompletion = step.Completion is not null,
                },
                ProcessStepDefinition.Repeat => BuildRepeat(step),
                ProcessStepDefinition.TaskStep => BuildTask(step),
                ProcessStepDefinition.OperationStep when step.Operation == ProcessStepDefinition.CallConnector => BuildConnectorCall(step),
                ProcessStepDefinition.OperationStep when step.Operation == ProcessStepDefinition.RaiseEvent => BuildRaiseEvent(step),
                ProcessStepDefinition.OperationStep when step.Operation == ProcessStepDefinition.Notify => BuildNotify(step),
                ProcessStepDefinition.OperationStep when step.Operation!.Contains('/', StringComparison.Ordinal) => BuildPackageCall(step),
                ProcessStepDefinition.OperationStep when step.Operation == ProcessStepDefinition.CreateRecord => BuildCreateRecord(step),
                ProcessStepDefinition.OperationStep when step.Operation == ProcessStepDefinition.SetVariables => BuildSetVariables(step),
                ProcessStepDefinition.OperationStep => new OperationStepModel(
                    step.Name,
                    step.Operation!,
                    Assign(entity!, step.Set!, scope),
                    Resolve(step.Next!)),
                ProcessStepDefinition.Timer => BuildTimer(step),
                ProcessStepDefinition.WaitEvent => BuildWaitEvent(step),
                ProcessStepDefinition.SubProcess => BuildSubProcess(step),
                ProcessStepDefinition.End => new EndStepModel(step.Name) { Skip = step.Skip ?? false },
                _ => throw new ArgumentOutOfRangeException(nameof(process), step.Type, "The JSON Schema allows only decision, task, operation, subProcess, parallel, repeat, end, timer and waitEvent steps."),
            };
        }
    }

    /// <summary>
    /// Checks the graph of the process. The step names are registered across every list of steps
    /// first, each unique ignoring letter case, then each list is checked in turn: see <see cref="CheckList"/>.
    /// </summary>
    private static void CheckGraph(ProcessResource process, Action<string, string, string> report)
    {
        var lists = ListsOf(process).ToList();
        var (names, duplicates) = RegisterStepNames(lists, report);
        CheckBlocks(lists, report);
        CheckErrorPaths(lists, report);
        for (var list = 0; list < lists.Count; list++)
        {
            CheckList(lists, list, names, duplicates[list], report);
        }
    }

    /// <summary>
    /// Checks the <c>onError</c> entries of each step, as <c>docs/reference/processes.md#error-paths</c> says. Each entry of an <c>end</c> step is
    /// <see cref="DiagnosticCodes.InvalidErrorPath"/> at <c>{path}/onError/{j}</c>, because an end step does not fail. In any other step, an entry whose kind
    /// is not one of <see cref="StepErrorDefinition.Kinds"/>, matched exactly, and an entry whose kind an earlier entry of the same step has,
    /// are that code at the entry. An entry is reported at most once. The <c>next</c> of an entry is checked as a transition by <see cref="CheckList"/>.
    /// </summary>
    private static void CheckErrorPaths(IReadOnlyList<StepList> lists, Action<string, string, string> report)
    {
        foreach (var list in lists)
        {
            for (var index = 0; index < list.Steps.Count; index++)
            {
                var step = list.Steps[index];
                var path = $"{list.Path}/{index}";
                var firstByKind = new Dictionary<string, int>(StringComparer.Ordinal);
                for (var entry = 0; entry < (step.OnError?.Count ?? 0); entry++)
                {
                    var kind = step.OnError![entry].Error;
                    if (step.Type == ProcessStepDefinition.End)
                    {
                        report(
                            DiagnosticCodes.InvalidErrorPath,
                            $"The end step '{step.Name}' cannot have 'onError'. An end step does not fail.",
                            $"{path}/onError/{entry}");
                    }
                    else if (!StepErrorDefinition.Kinds.Contains(kind))
                    {
                        report(
                            DiagnosticCodes.InvalidErrorPath,
                            $"The error kind '{kind}' is not known. It is one of 'call', 'record', 'expression', 'limit' and 'any'.",
                            $"{path}/onError/{entry}");
                    }
                    else if (!firstByKind.TryAdd(kind, entry))
                    {
                        report(
                            DiagnosticCodes.InvalidErrorPath,
                            $"The error kind '{kind}' is already handled by the entry at '{path}/onError/{firstByKind[kind]}'.",
                            $"{path}/onError/{entry}");
                    }
                }
            }
        }
    }

    /// <summary>The most blocks that nest, where a block at the top level is 1 deep. See <c>docs/reference/process-blocks.md#limits</c>.</summary>
    private const int MaxBlockDepth = 5;

    /// <summary>
    /// Checks each <c>parallel</c> and <c>repeat</c> step of <paramref name="lists"/>, as <c>docs/reference/process-blocks.md#compile-checks</c> says.
    /// Blocks nested deeper than <see cref="MaxBlockDepth"/> are <see cref="DiagnosticCodes.BlockTooDeep"/> once, at the
    /// first such block, which is the shallowest because the lists come outer first. A step without <c>branches</c>, or with an empty list
    /// of them, is <see cref="DiagnosticCodes.InvalidParallelBranches"/> at <c>{path}/branches</c>. Each branch is that code at
    /// <c>{path}/branches/{j}</c> once, for the first of a missing <c>start</c> or <c>steps</c>
    /// (an empty list counts) and a <c>name</c> that an earlier branch uses, ignoring letter case. A <c>completion</c> is
    /// <see cref="DiagnosticCodes.InvalidCompletion"/> at <c>{path}/completion</c> once, when its rule is unknown, the rule
    /// <c>count</c> has no positive whole <c>count</c>, or its <c>condition</c> is missing with the rule <c>condition</c> or set with another rule.
    /// A repeat is checked by <see cref="CheckRepeat"/>. An <c>end</c> step with a <c>skip</c> in a list that is not a repeat body is
    /// <see cref="DiagnosticCodes.SkipOutsideRepeat"/> at <c>{path}/skip</c>, whatever the value.
    /// </summary>
    private static void CheckBlocks(IReadOnlyList<StepList> lists, Action<string, string, string> report)
    {
        var tooDeepReported = false;
        foreach (var list in lists)
        {
            for (var index = 0; index < list.Steps.Count; index++)
            {
                var step = list.Steps[index];
                var path = $"{list.Path}/{index}";
                if (step is { Type: ProcessStepDefinition.End, Skip: not null } && !list.RepeatBody)
                {
                    report(
                        DiagnosticCodes.SkipOutsideRepeat,
                        $"The end step '{step.Name}' has 'skip', but it is not in the body of a repeat step. Only an end step in a repeat body ends a pass and skips its item.",
                        $"{path}/skip");
                }

                if (step.Type is not (ProcessStepDefinition.Parallel or ProcessStepDefinition.Repeat))
                {
                    continue;
                }

                if (!tooDeepReported && list.Depth + 1 > MaxBlockDepth)
                {
                    tooDeepReported = true;
                    report(
                        DiagnosticCodes.BlockTooDeep,
                        $"The block '{step.Name}' is nested {list.Depth + 1} deep. Blocks nest at most {MaxBlockDepth} deep.",
                        path);
                }

                if (step.Type == ProcessStepDefinition.Repeat)
                {
                    CheckRepeat(step, path, report);
                    continue;
                }

                CheckBranches(step, path, report);
                if (step.Completion is { } completion)
                {
                    CheckBlockCompletion(completion, $"{path}/completion", report);
                }
            }
        }
    }

    /// <summary>
    /// Checks the kind, limits and durations of a <c>repeat</c> step, see <c>docs/reference/process-blocks.md#repeat-step</c>. It has
    /// exactly one of <c>forEach</c>, <c>times</c>, <c>while</c> and <c>until</c>, or it is <see cref="DiagnosticCodes.InvalidRepeatKind"/> at
    /// the step, and its limits are then not checked. A <c>while</c> or <c>until</c> needs a positive whole <c>maxPasses</c> and takes no
    /// <c>atOnce</c>. A <c>forEach</c> or <c>times</c> takes no <c>maxPasses</c> or <c>maxTime</c>. An <c>atOnce</c> is a positive whole number.
    /// Each of those is <see cref="DiagnosticCodes.InvalidRepeatLimits"/> at its property. A <c>waitBetween</c>, and a <c>maxTime</c> that is not
    /// already a wrong limit, is a positive fixed duration, or <see cref="DiagnosticCodes.InvalidTaskDueIn"/> at its property.
    /// </summary>
    private static void CheckRepeat(ProcessStepDefinition step, string path, Action<string, string, string> report)
    {
        const string DurationForm = "weeks, such as 'P2W', or days with an optional time part, such as 'P3D', 'PT4H' or 'P1DT12H'. Years and months are not allowed.";

        void CheckDuration(string property, string? value)
        {
            if (value is not null && !IsoDuration.TryParse(value, out _))
            {
                report(
                    DiagnosticCodes.InvalidTaskDueIn,
                    $"The duration '{value}' is not valid. '{property}' is a positive ISO 8601 duration in whole numbers: {DurationForm}",
                    $"{path}/{property}");
            }
        }

        CheckDuration("waitBetween", step.WaitBetween);

        var kinds = new[] { step.ForEach is not null, step.Times is not null, step.While is not null, step.Until is not null }.Count(set => set);
        if (kinds != 1)
        {
            report(
                DiagnosticCodes.InvalidRepeatKind,
                $"The repeat step '{step.Name}' must have exactly one of 'forEach', 'times', 'while' and 'until'.",
                path);
            return;
        }

        var conditional = step.While is not null || step.Until is not null;
        var kind = conditional ? (step.While is not null ? "while" : "until") : step.ForEach is not null ? "forEach" : "times";
        if (conditional)
        {
            if (step.MaxPasses is not { } maxPasses || !IsPositiveWhole(maxPasses))
            {
                report(
                    DiagnosticCodes.InvalidRepeatLimits,
                    $"A '{kind}' repeat needs 'maxPasses', a positive whole number. It stops a condition that never changes.",
                    $"{path}/maxPasses");
            }

            if (step.AtOnce is not null)
            {
                report(
                    DiagnosticCodes.InvalidRepeatLimits,
                    $"A '{kind}' repeat takes no 'atOnce'. Its passes run one after another. Only 'forEach' and 'times' run passes at once.",
                    $"{path}/atOnce");
            }

            CheckDuration("maxTime", step.MaxTime);
        }
        else
        {
            if (step.MaxPasses is not null)
            {
                report(DiagnosticCodes.InvalidRepeatLimits, $"A '{kind}' repeat takes no 'maxPasses'. It ends when its passes run out.", $"{path}/maxPasses");
            }

            if (step.MaxTime is not null)
            {
                report(DiagnosticCodes.InvalidRepeatLimits, $"A '{kind}' repeat takes no 'maxTime'. It ends when its passes run out.", $"{path}/maxTime");
            }

            if (step.AtOnce is { } atOnce && !IsPositiveWhole(atOnce))
            {
                report(DiagnosticCodes.InvalidRepeatLimits, $"The 'atOnce' {atOnce} is not valid. It is a positive whole number.", $"{path}/atOnce");
            }
        }
    }

    private static bool IsPositiveWhole(decimal number) => number >= 1 && number == decimal.Truncate(number);

    /// <summary>
    /// Checks the <c>forEach</c> of each <c>repeat</c> step. A name is a child collection or a <c>references</c> field of
    /// <paramref name="entity"/>, found ignoring letter case, and is not checked when the entity is unknown. A process without a subject
    /// has none, so a name there is always <see cref="DiagnosticCodes.InvalidRepeatItems"/>. A <c>dataSource</c> is a loaded data source, unless its
    /// file failed to load, which is not reported again. Reported at <c>{path}/forEach</c>.
    /// See <c>docs/reference/process-blocks.md#repeat-step</c>.
    /// </summary>
    private static void CheckRepeatItems(
        ProcessResource process,
        EntityResource? entity,
        Func<string, DataSourceResource?> findDataSource,
        IReadOnlySet<string> unloadedDataSourceNames,
        Action<string, string, string> report)
    {
        foreach (var (step, path) in StepsOf(process))
        {
            if (step is not { Type: ProcessStepDefinition.Repeat, ForEach: { } items })
            {
                continue;
            }

            var forEachPath = $"{path}/forEach";
            if (items.DataSource is { } dataSourceName)
            {
                if (findDataSource(dataSourceName) is null && !unloadedDataSourceNames.Contains(dataSourceName))
                {
                    report(
                        DiagnosticCodes.InvalidRepeatItems,
                        $"The data source '{dataSourceName}' was not found. No loaded data source has that name.",
                        forEachPath);
                }

                continue;
            }

            var name = items.Field!;
            if (process.Entity is null)
            {
                report(
                    DiagnosticCodes.InvalidRepeatItems,
                    $"The process has no subject record, so '{name}' is not a field of it. Repeat over a data source instead, or give the process an 'entity'.",
                    forEachPath);
                continue;
            }

            if (entity is null)
            {
                continue;
            }

            var field = FindField(entity, name);
            if (field is null)
            {
                report(
                    DiagnosticCodes.InvalidRepeatItems,
                    $"The field '{name}' was not found. The entity '{entity.Name}' has no field with that name. A repeat goes over a child collection or a references field.",
                    forEachPath);
            }
            else if (FieldTypes.Parse(field.Type) is not (FieldType.ChildCollection or FieldType.References))
            {
                report(
                    DiagnosticCodes.InvalidRepeatItems,
                    $"The field '{field.Name}' is not a child collection or a references field. A repeat goes over one of those, or a data source.",
                    forEachPath);
            }
        }
    }

    /// <summary>
    /// Checks the pass name of each <c>repeat</c> step, its <c>as</c>, or <c>pass</c> when it has none. It may not be <c>id</c> or <c>outer</c>,
    /// which an expression reads in a way of its own, nor the name of a field of <paramref name="entity"/>, a collection included, a
    /// parameter or a variable of the process, a rule of the application, or the pass name of a repeat around the step. Names are compared ignoring
    /// letter case. A clash is <see cref="DiagnosticCodes.InvalidRepeatPass"/> at <c>{path}/as</c>, also when <c>as</c> is left out.
    /// See <c>docs/reference/process-blocks.md#compile-checks</c>.
    /// </summary>
    private static void CheckRepeatPasses(
        ProcessResource process,
        EntityResource? entity,
        IEnumerable<ExpressionRule> rules,
        Action<string, string, string> report)
    {
        var ruleNames = rules.Where(rule => rule.Module is null).Select(rule => rule.Name).ToList();
        foreach (var list in ListsOf(process))
        {
            for (var index = 0; index < list.Steps.Count; index++)
            {
                var step = list.Steps[index];
                if (step.Type != ProcessStepDefinition.Repeat)
                {
                    continue;
                }

                var name = PassName(step);
                var message = PassClash(name, step.As is null, entity, process.Parameters, process.Variables, ruleNames, list.Repeats);
                if (message is not null)
                {
                    report(DiagnosticCodes.InvalidRepeatPass, message, $"{list.Path}/{index}/as");
                }
            }
        }
    }

    /// <summary>Why a repeat cannot name its pass <paramref name="name"/>, or null when it can.</summary>
    private static string? PassClash(
        string name,
        bool isDefault,
        EntityResource? entity,
        IReadOnlyList<ProcessParameterDefinition>? parameters,
        IReadOnlyList<ProcessVariableDefinition>? variables,
        IReadOnlyList<string> ruleNames,
        IReadOnlyList<ProcessStepDefinition> outerRepeats)
    {
        bool Same(string other) => string.Equals(name, other, StringComparison.OrdinalIgnoreCase);

        var given = isDefault ? $"A repeat without 'as' names its pass '{name}'" : $"The pass name '{name}'";
        var fix = isDefault ? "Give the repeat an 'as' with another name." : "Choose another name.";
        if (Same("id"))
        {
            return $"{given} is the subject's id, which a pass cannot hide. {fix}";
        }

        if (Same("outer"))
        {
            return $"{given} is reserved, because 'outer' reads the record of an aggregate's item expression. {fix}";
        }

        if (entity?.Fields.FirstOrDefault(field => Same(field.Name)) is { } clashingField)
        {
            return $"{given} is already the name of the field '{clashingField.Name}' of the entity '{entity.Name}'. {fix}";
        }

        if (parameters?.FirstOrDefault(parameter => Same(parameter.Name)) is { } clashingParameter)
        {
            return $"{given} is already the name of the process parameter '{clashingParameter.Name}'. {fix}";
        }

        if (variables?.FirstOrDefault(variable => Same(variable.Name)) is { } clashingVariable)
        {
            return $"{given} is already the name of the process variable '{clashingVariable.Name}'. {fix}";
        }

        if (ruleNames.FirstOrDefault(Same) is { } clashingRule)
        {
            return $"{given} is already the name of the rule '{clashingRule}'. {fix}";
        }

        if (outerRepeats.FirstOrDefault(repeat => Same(PassName(repeat))) is { } outerRepeat)
        {
            return $"{given} is already the pass name of the repeat '{outerRepeat.Name}' around it. A nested repeat needs a name of its own. {fix}";
        }

        return null;
    }

    private static void CheckBranches(ProcessStepDefinition step, string path, Action<string, string, string> report)
    {
        if (step.Branches is not { Count: > 0 } branches)
        {
            report(DiagnosticCodes.InvalidParallelBranches, $"The parallel step '{step.Name}' needs at least one branch.", $"{path}/branches");
            return;
        }

        var firstIndexByName = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (var index = 0; index < branches.Count; index++)
        {
            var branch = branches[index];
            var branchPath = $"{path}/branches/{index}";
            var name = branch.Name;
            if (branch.Start is null)
            {
                report(DiagnosticCodes.InvalidParallelBranches, $"The branch '{name}' needs a 'start': the name of its first step.", branchPath);
            }
            else if (branch.Steps is not { Count: > 0 })
            {
                report(DiagnosticCodes.InvalidParallelBranches, $"The branch '{name}' needs at least one step in 'steps'.", branchPath);
            }
            else if (!firstIndexByName.TryAdd(name, index))
            {
                report(
                    DiagnosticCodes.InvalidParallelBranches,
                    $"The branch name '{name}' is already used by the branch at '{path}/branches/{firstIndexByName[name]}'.",
                    branchPath);
            }
        }
    }

    private static void CheckBlockCompletion(StepCompletionDefinition completion, string path, Action<string, string, string> report)
    {
        string? problem = completion.Rule switch
        {
            StepCompletionDefinition.All or StepCompletionDefinition.Any or StepCompletionDefinition.CountRule or StepCompletionDefinition.ConditionRule => null,
            _ => $"The rule '{completion.Rule}' is not valid. A parallel step's rule is 'all', 'any', 'count' or 'condition'.",
        };
        problem ??= completion switch
        {
            { Rule: StepCompletionDefinition.CountRule, Count: null } => "The rule 'count' needs a 'count'.",
            { Rule: StepCompletionDefinition.CountRule, Count: { } count } when count < 1 || count != decimal.Truncate(count) =>
                $"The 'count' {count} is not valid. It is a positive whole number.",
            { Rule: StepCompletionDefinition.ConditionRule, Condition: null } => "The rule 'condition' needs a 'condition'.",
            { Rule: not StepCompletionDefinition.ConditionRule, Condition: not null } => $"The rule '{completion.Rule}' takes no 'condition'. Only the rule 'condition' does.",
            _ => null,
        };
        if (problem is not null)
        {
            report(DiagnosticCodes.InvalidCompletion, problem, path);
        }
    }

    /// <summary>
    /// Registers the step names of every list, in the order of <paramref name="lists"/>, so a name is
    /// unique across the whole process ignoring letter case. A later step with a name already used is
    /// reported as a duplicate at its name. Gives the first step of each name, as its list and index,
    /// and for each list the steps that are duplicates.
    /// </summary>
    private static (Dictionary<string, (int List, int Index)> Names, bool[][] Duplicates) RegisterStepNames(
        IReadOnlyList<StepList> lists, Action<string, string, string> report)
    {
        var names = new Dictionary<string, (int List, int Index)>(StringComparer.OrdinalIgnoreCase);
        var duplicates = new bool[lists.Count][];
        for (var list = 0; list < lists.Count; list++)
        {
            var steps = lists[list].Steps;
            duplicates[list] = new bool[steps.Count];
            for (var index = 0; index < steps.Count; index++)
            {
                var name = steps[index].Name;
                if (!names.TryAdd(name, (list, index)))
                {
                    duplicates[list][index] = true;
                    var (firstList, firstIndex) = names[name];
                    report(
                        DiagnosticCodes.DuplicateStepName,
                        $"The step name '{name}' is already used by step '{lists[firstList].Steps[firstIndex].Name}' at '{lists[firstList].Path}/{firstIndex}'.",
                        $"{lists[list].Path}/{index}/name");
                }
            }
        }

        return (names, duplicates);
    }

    /// <summary>
    /// Checks the list <paramref name="listIndex"/> of <paramref name="lists"/>, the top level or one branch of a parallel
    /// step: the branch names of each decision step and the escalation names of each
    /// task step, each unique in its list ignoring letter case, and the transitions, then walks the steps: breadth-first from
    /// the list's start for reachability, to a fixed point for the path to an end, and depth-first in
    /// file order for cycles. A transition resolves to the first step with its name in
    /// <paramref name="names"/>, and stays in its own list: a name that another list holds is reported as a transition that
    /// crosses a block. See <c>docs/reference/process-blocks.md#structure</c>.
    /// </summary>
    private static void CheckList(
        IReadOnlyList<StepList> lists,
        int listIndex,
        Dictionary<string, (int List, int Index)> names,
        bool[] duplicate,
        Action<string, string, string> report)
    {
        var list = lists[listIndex];
        var steps = list.Steps;

        // A step of this list that repeats the name of a step of an outer list is already reported as a duplicate name, which is
        // the root cause of a transition that names it.
        var duplicateNames = steps.Where((_, index) => duplicate[index]).Select(step => step.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);

        // Reports a name that an earlier element of the same list already uses, at the later element's name.
        void CheckElementNames(string element, string listPath, IEnumerable<string> elementNames)
        {
            var firstIndexByName = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            var position = 0;
            foreach (var name in elementNames)
            {
                if (!firstIndexByName.TryAdd(name, position))
                {
                    report(
                        DiagnosticCodes.DuplicateProcessElementName,
                        $"The {element} name '{name}' is already used by the {element} at '{listPath}/{firstIndexByName[name]}'.",
                        $"{listPath}/{position}/name");
                }

                position++;
            }
        }

        // The index of the step a transition names, or null when it names none.
        int? Resolve(string name, string path)
        {
            if (names.TryGetValue(name, out var first))
            {
                if (first.List == listIndex)
                {
                    return first.Index;
                }

                if (!duplicateNames.Contains(name))
                {
                    report(
                        DiagnosticCodes.TransitionCrossesBlock,
                        $"The step '{name}' is at '{lists[first.List].Path}/{first.Index}', in another list of steps. A path stays in its block, so a transition names a step of its own list.",
                        path);
                }

                return null;
            }

            report(DiagnosticCodes.UnknownStep, $"The step '{name}' was not found. No step of this process has that name.", path);
            return null;
        }

        var start = list.Start is { } startName && steps.Count > 0 ? Resolve(startName, list.StartPath) : null;
        var transitions = new List<Transition>[steps.Count];
        for (var index = 0; index < steps.Count; index++)
        {
            var step = steps[index];
            var path = $"{list.Path}/{index}";
            if (step.Type == ProcessStepDefinition.Decision)
            {
                CheckElementNames("branch", $"{path}/branches", (step.Branches ?? []).Select(branch => branch.Name));
            }

            CheckElementNames("escalation", $"{path}/escalations", (step.Escalations ?? []).Select(escalation => escalation.Name));
            transitions[index] = [];
            if (step.Type == ProcessStepDefinition.Decision)
            {
                for (var branch = 0; branch < (step.Branches?.Count ?? 0); branch++)
                {
                    var branchPath = $"{path}/branches/{branch}/next";
                    transitions[index].Add(new Transition(Resolve(step.Branches![branch].Next!, branchPath), branchPath));
                }
            }

            if (step.Otherwise is { } otherwise)
            {
                transitions[index].Add(new Transition(Resolve(otherwise, $"{path}/otherwise"), $"{path}/otherwise"));
            }

            if (step.Next is { } next)
            {
                transitions[index].Add(new Transition(Resolve(next, $"{path}/next"), $"{path}/next"));
            }

            for (var outcome = 0; outcome < (step.Outcomes?.Count ?? 0); outcome++)
            {
                var outcomePath = $"{path}/outcomes/{outcome}/next";
                transitions[index].Add(new Transition(Resolve(step.Outcomes![outcome].Next, outcomePath), outcomePath));
            }

            for (var entry = 0; entry < (step.Events?.Count ?? 0); entry++)
            {
                var entryPath = $"{path}/events/{entry}/next";
                transitions[index].Add(new Transition(Resolve(step.Events![entry].Next, entryPath), entryPath));
            }

            if (step.Deadline is { } deadline)
            {
                var deadlinePath = $"{path}/deadline/next";
                transitions[index].Add(new Transition(Resolve(deadline.Next, deadlinePath), deadlinePath));
            }

            if (step.Timeout is { } timeout)
            {
                var timeoutPath = $"{path}/timeout/next";
                transitions[index].Add(new Transition(Resolve(timeout.Next, timeoutPath), timeoutPath));
            }

            for (var entry = 0; entry < (step.OnError?.Count ?? 0); entry++)
            {
                var errorPath = $"{path}/onError/{entry}/next";
                transitions[index].Add(new Transition(Resolve(step.OnError![entry].Next, errorPath), errorPath));
            }
        }

        // Every step would be unreachable from an unknown start, which is already reported.
        if (start is { } startIndex)
        {
            CheckReachable(list, transitions, duplicate, startIndex, report);
        }

        CheckEnds(list, transitions, duplicate, report);
        CheckCycles(list, transitions, duplicate, list.RepeatBody ? start : null, report);
    }

    private static void CheckReachable(
        StepList list, List<Transition>[] transitions, bool[] duplicate, int start, Action<string, string, string> report)
    {
        var steps = list.Steps;
        var reached = new bool[steps.Count];
        reached[start] = true;
        var queue = new Queue<int>([start]);
        while (queue.TryDequeue(out var current))
        {
            foreach (var transition in transitions[current])
            {
                if (transition.Target is { } target && !reached[target])
                {
                    reached[target] = true;
                    queue.Enqueue(target);
                }
            }
        }

        for (var index = 0; index < steps.Count; index++)
        {
            if (!duplicate[index] && !reached[index])
            {
                report(
                    DiagnosticCodes.UnreachableStep,
                    $"The step '{steps[index].Name}' cannot be reached from the start step '{steps[start].Name}'.",
                    $"{list.Path}/{index}");
            }
        }
    }

    /// <summary>
    /// Reports each step with no path to an <c>end</c> step. A step with a transition to an unknown
    /// step counts as having one, because that transition is already reported.
    /// </summary>
    private static void CheckEnds(
        StepList list, List<Transition>[] transitions, bool[] duplicate, Action<string, string, string> report)
    {
        var steps = list.Steps;
        var canEnd = new bool[steps.Count];
        bool changed;
        do
        {
            changed = false;
            for (var index = 0; index < steps.Count; index++)
            {
                if (!canEnd[index]
                    && (steps[index].Type == ProcessStepDefinition.End
                        || transitions[index].Exists(transition => transition.Target is not { } target || canEnd[target])))
                {
                    canEnd[index] = true;
                    changed = true;
                }
            }
        }
        while (changed);

        for (var index = 0; index < steps.Count; index++)
        {
            if (!duplicate[index] && !canEnd[index])
            {
                report(
                    DiagnosticCodes.StepWithoutEnd,
                    $"The step '{steps[index].Name}' has no path to an '{ProcessStepDefinition.End}' step.",
                    $"{list.Path}/{index}");
            }
        }
    }

    /// <summary>
    /// Reports each transition that closes a cycle with no waiting step, at that transition, naming
    /// the steps in the cycle. A <c>task</c> step waits for a person, a <c>timer</c> step waits for
    /// a time and a <c>waitEvent</c> step waits for an event, so their transitions are not followed and a loop through one is allowed. The steps are walked depth-first in file order,
    /// each step's transitions in order: the branches, then <c>otherwise</c>, then <c>next</c>, then
    /// the outcomes, then the events, then the deadline and timeout, then each <c>onError</c> entry (see <c>docs/reference/processes.md#error-paths</c>). A step with two transitions to the same step is reported once. In the body of a repeat step, <paramref name="bodyStart"/>
    /// is the index of the body's start step, and a transition to it is not followed: it begins the next pass,
    /// which the repeat's own limits end. See <c>docs/reference/process-blocks.md#structure</c>.
    /// </summary>
    private static void CheckCycles(
        StepList list, List<Transition>[] transitions, bool[] duplicate, int? bodyStart, Action<string, string, string> report)
    {
        var steps = list.Steps;
        var onPath = new bool[steps.Count];
        var done = new bool[steps.Count];
        var path = new List<int>();
        var reported = new HashSet<(int From, int To)>();

        void Visit(int index)
        {
            onPath[index] = true;
            path.Add(index);
            foreach (var transition in steps[index].Type is ProcessStepDefinition.TaskStep or ProcessStepDefinition.Timer or ProcessStepDefinition.WaitEvent ? [] : (IEnumerable<Transition>)transitions[index])
            {
                if (transition.Target is not { } target || target == bodyStart)
                {
                    continue;
                }

                if (onPath[target])
                {
                    if (reported.Add((index, target)))
                    {
                        var members = path.Skip(path.IndexOf(target)).Append(target);
                        var names = string.Join(" → ", members.Select(member => $"'{steps[member].Name}'"));
                        report(DiagnosticCodes.ProcessStepCycle, $"Steps {names} form a cycle with no waiting step, so the process would run for ever.", transition.Path);
                    }
                }
                else if (!done[target])
                {
                    Visit(target);
                }
            }

            path.RemoveAt(path.Count - 1);
            onPath[index] = false;
            done[index] = true;
        }

        for (var index = 0; index < steps.Count; index++)
        {
            if (!duplicate[index] && !done[index])
            {
                Visit(index);
            }
        }
    }

    /// <summary>
    /// Checks the start condition, each decision <c>when</c>, each parallel branch's <c>when</c>, each parallel completion's <c>condition</c> and
    /// each repeat's <c>while</c>, <c>until</c> and <c>stopWhen</c> as a boolean, and each repeat's <c>times</c> as an integer. Each
    /// is checked in the scope of the list its step is in, so a step in a repeat's body reads the pass, and the repeat's own limits
    /// read the scope around it. A repeat's <c>gather.value</c> is checked in the scope of its body as an expression of any type,
    /// and its <c>gather.into</c> must name a list variable, or it is <c>AXC0388</c>.
    /// A problem is reported at the expression with its own code.
    /// See <c>docs/reference/process-blocks.md#repeat-step</c>.
    /// </summary>
    private static void CheckConditions(
        ProcessResource process, StepScopes scopes, ProcessVariables variables, ReferenceIndexBuilder references, Action<string, string, string> report)
    {
        void Check(string expression, ExpressionScope scope, ExpressionType expected, string path)
        {
            var problem = CheckExpression(process, expression, scope, expected, path, references);
            if (problem is not null)
            {
                report(problem.Code, problem.Message, path);
            }
        }

        if (process.StartCondition is { } startCondition)
        {
            Check(startCondition.Expression, scopes.Root, ExpressionType.Boolean, "/startCondition/expression");
        }

        foreach (var (step, path) in StepsOf(process))
        {
            var scope = scopes.Of(step);
            var branches = step.Branches ?? [];
            for (var branch = 0; branch < branches.Count; branch++)
            {
                if (branches[branch].When is { } when)
                {
                    Check(when, scope, ExpressionType.Boolean, $"{path}/branches/{branch}/when");
                }
            }

            if (step.Completion?.Condition is { } condition)
            {
                Check(condition, scope, ExpressionType.Boolean, $"{path}/completion/condition");
            }

            if (step.Type != ProcessStepDefinition.Repeat)
            {
                continue;
            }

            if (step.Times is { } times)
            {
                Check(times, scope, ExpressionType.Integer, $"{path}/times");
            }

            if (step.While is { } whileCondition)
            {
                Check(whileCondition, scope, ExpressionType.Boolean, $"{path}/while");
            }

            if (step.Until is { } until)
            {
                Check(until, scope, ExpressionType.Boolean, $"{path}/until");
            }

            if (step.StopWhen is { } stopWhen)
            {
                Check(stopWhen, scope, ExpressionType.Boolean, $"{path}/stopWhen");
            }

            // The value may be of any type: the list variable it is gathered into is not typed by the value.
            if (step.Gather is { } gather)
            {
                var into = variables.Valid.FirstOrDefault(
                    candidate => string.Equals(candidate.Name, gather.Into, StringComparison.OrdinalIgnoreCase));
                if (into is null)
                {
                    // A variable that has AXC0387 is reported at its declaration.
                    if (!variables.Declared.Any(candidate => string.Equals(candidate.Name, gather.Into, StringComparison.OrdinalIgnoreCase)))
                    {
                        report(
                            DiagnosticCodes.UnknownProcessVariable,
                            $"The variable '{gather.Into}' was not found. The process declares no variable with that name in 'variables'.",
                            $"{path}/gather/into");
                    }
                }
                else if (into.List != true)
                {
                    report(
                        DiagnosticCodes.UnknownProcessVariable,
                        $"The variable '{into.Name}' is not a list, so a repeat cannot gather into it. Declare it with 'list': true.",
                        $"{path}/gather/into");
                }

                Check(gather.Value, scopes.BodyOf(step), ExpressionType.Null, $"{path}/gather/value");
            }
        }
    }

    /// <summary>
    /// Parses and type-checks <paramref name="expression"/> against <paramref name="expected"/> and gives its
    /// problem, or null. When it type-checks, the rules it calls are added to <paramref name="references"/> at <paramref name="path"/>.
    /// </summary>
    private static ExpressionDiagnostic? CheckExpression(
        Resource process, string expression, ExpressionScope scope, ExpressionType expected, string path, ReferenceIndexBuilder references, bool stepSet = false) =>
        CheckExpression(process, expression, scope, expected, path, references, out _, out _, stepSet);

    /// <summary>
    /// Like the overload without outputs, and also gives the parsed expression and its check result
    /// when the expression type-checks, and null for both otherwise.
    /// </summary>
    internal static ExpressionDiagnostic? CheckExpression(
        Resource process,
        string expression,
        ExpressionScope scope,
        ExpressionType expected,
        string path,
        ReferenceIndexBuilder references,
        out ExpressionNode? node,
        out ExpressionCheckResult? result,
        bool stepSet = false)
    {
        node = null;
        result = null;
        var parsed = ExpressionParser.Parse(expression);
        if (!parsed.Succeeded)
        {
            references.RecordExpression(process, path, null, parsed.Diagnostic);
            return parsed.Diagnostic;
        }

        var check = ExpressionTypeChecker.Check(parsed.Expression, scope, expected, stepSet: stepSet);
        if (check.Succeeded)
        {
            references.AddRuleCalls(process, path, check);
            node = parsed.Expression;
            result = check;
        }

        references.RecordExpression(process, path, check.Type, check.Diagnostic, check.Place);
        return check.Diagnostic;
    }

    /// <summary>
    /// Checks each operation step: its operation is <c>updateRecord</c>, <c>setVariables</c>, <c>callConnector</c>,
    /// <c>raiseEvent</c>, <c>createRecord</c>, <c>notify</c> or a package operation, which contains a <c>/</c>,
    /// matched exactly as a step <c>type</c> is. A connector call is checked by
    /// <see cref="CheckConnectorCall"/>, a package operation by <see cref="CheckPackageCall"/>, a
    /// raised event by <see cref="CheckRaiseEvent"/>, a record create by
    /// <see cref="CheckCreateRecord"/>, a variable set by <see cref="CheckSetVariables"/> and a notification by <see cref="CheckNotify"/>. Each <c>set</c> key
    /// of an <c>updateRecord</c> names a field of <paramref name="entity"/>, ignoring letter case, that no
    /// earlier key of the step names and that can be set. Its expression then fits the field's type over
    /// <paramref name="scopes"/>. The
    /// <c>set</c> is not checked when the subject entity is unknown. The other properties of an
    /// unknown operation are not checked, as their meaning depends on the operation.
    /// </summary>
    private static void CheckOperations(
        ProcessResource process,
        EntityResource? entity,
        StepScopes? scopes,
        ProcessVariables variables,
        Func<EntityResource, ExpressionScope> childScope,
        Func<string, EntityResource?> findEntity,
        Func<string, string?> ownerOf,
        IReadOnlySet<string> unloadedEntityNames,
        Func<string, ConnectorResource?> findConnector,
        IReadOnlySet<string> unloadedConnectorNames,
        Func<string, EventResource?> findEvent,
        IReadOnlySet<string> unloadedEventNames,
        Func<string, PinnedOperations?> findPackage,
        IReadOnlySet<string>? declaredPackageIds,
        Func<string, RoleResource?> findRole,
        IReadOnlySet<string> unloadedRoleNames,
        Func<string, PageResource?> findPage,
        IReadOnlySet<string> unloadedPageNames,
        Func<string, IReadOnlyList<(string Locale, string Value)>> textValues,
        ReferenceIndexBuilder references,
        Action<string, string, string> report,
        List<Diagnostic> diagnostics,
        Func<string, ModuleConnectorSlot?>? findSlot,
        IReadOnlySet<string>? webhookEvents)
    {
        foreach (var (step, path) in StepsOf(process))
        {
            var scope = scopes?.Of(step);
            if (step.Type != ProcessStepDefinition.OperationStep)
            {
                continue;
            }

            if (step.Operation!.Contains('/', StringComparison.Ordinal))
            {
                CheckPackageCall(process, step, path, entity, scope, childScope, findEntity, findPackage, declaredPackageIds, references, report);
                continue;
            }

            if (string.Equals(step.Operation, ProcessStepDefinition.CallConnector, StringComparison.Ordinal))
            {
                CheckConnectorCall(process, step, path, entity, scope, childScope, findEntity, findConnector, unloadedConnectorNames, findSlot, references, report);
                continue;
            }

            if (string.Equals(step.Operation, ProcessStepDefinition.RaiseEvent, StringComparison.Ordinal))
            {
                // A process without a subject has no record to raise an event about, which is reported already.
                if (process.Entity is not null)
                {
                    CheckRaiseEvent(process, step, path, entity, scope, findEntity, findEvent, unloadedEventNames, webhookEvents, references, report);
                }

                continue;
            }

            if (string.Equals(step.Operation, ProcessStepDefinition.CreateRecord, StringComparison.Ordinal))
            {
                CheckCreateRecord(process, step, path, scope, findEntity, ownerOf, unloadedEntityNames, references, report);
                continue;
            }

            if (string.Equals(step.Operation, ProcessStepDefinition.Notify, StringComparison.Ordinal))
            {
                CheckNotify(
                    process,
                    step.To!,
                    step.Channels!,
                    step.Message!,
                    step.Open,
                    path,
                    entity,
                    scope,
                    findEntity,
                    findRole,
                    unloadedRoleNames,
                    findPage,
                    unloadedPageNames,
                    textValues,
                    references,
                    report,
                    diagnostics);
                continue;
            }

            if (string.Equals(step.Operation, ProcessStepDefinition.SetVariables, StringComparison.Ordinal))
            {
                CheckSetVariables(process, step, path, variables, scope, references, report);
                continue;
            }

            if (!string.Equals(step.Operation, ProcessStepDefinition.UpdateRecord, StringComparison.Ordinal))
            {
                report(
                    DiagnosticCodes.UnknownOperation,
                    $"The operation '{step.Operation}' was not found. The built-in operations are '{ProcessStepDefinition.UpdateRecord}', '{ProcessStepDefinition.SetVariables}', '{ProcessStepDefinition.CallConnector}', '{ProcessStepDefinition.RaiseEvent}', '{ProcessStepDefinition.CreateRecord}' and '{ProcessStepDefinition.Notify}'. A package operation is written '<package>/<operation>'.",
                    $"{path}/operation");
                continue;
            }

            // The fields cannot be checked without the entity.
            if (entity is null || scope is null)
            {
                continue;
            }

            CheckSet(process, step, path, entity, scope, references, report, create: false);
        }
    }

    /// <summary>
    /// The variables a process declares: <see cref="Declared"/> holds every declaration and
    /// <see cref="Valid"/> those without <c>AXC0387</c>, which are the only ones in the scope.
    /// </summary>
    private sealed record ProcessVariables(IReadOnlyList<ProcessVariableDefinition> Declared, IReadOnlyList<ProcessVariableDefinition> Valid)
    {
        /// <summary>The name and type of each valid variable that is not a list, which are the ones an expression reads.</summary>
        public IEnumerable<(string Name, ExpressionType Type)> ScopeNames =>
            Valid.Where(variable => variable.List != true).Select(variable => (variable.Name, ExpressionScopes.TypeOf(variable.Type)));
    }

    /// <summary>
    /// Checks the <c>variables</c> of a process, see <c>docs/reference/processes.md#variables</c>. A variable
    /// is refused with <c>AXC0387</c> at <c>/variables/{i}</c>, once, when its name repeats the name of an earlier
    /// variable, ignoring letter case, or is the name of one of <paramref name="fieldNames"/>, of a parameter or of a
    /// rule, or when its type is not <c>text</c>, <c>integer</c>, <c>decimal</c>, <c>boolean</c>, <c>date</c> or <c>date-time</c>.
    /// It gives the declarations and those that were not refused.
    /// </summary>
    private static ProcessVariables CheckVariables(
        ProcessResource process,
        IEnumerable<string> fieldNames,
        IEnumerable<ExpressionRule> rules,
        Action<string, string, string> report)
    {
        var declared = process.Variables ?? [];
        var fields = new HashSet<string>(fieldNames, StringComparer.OrdinalIgnoreCase);
        var parameters = new HashSet<string>(process.Parameters?.Select(parameter => parameter.Name) ?? [], StringComparer.OrdinalIgnoreCase);
        var ruleNames = new HashSet<string>(rules.Select(rule => rule.Name), StringComparer.OrdinalIgnoreCase);
        var firstIndexByName = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var valid = new List<ProcessVariableDefinition>();
        for (var index = 0; index < declared.Count; index++)
        {
            var variable = declared[index];
            string? problem = null;
            if (!firstIndexByName.TryAdd(variable.Name, index))
            {
                var firstIndex = firstIndexByName[variable.Name];
                problem = $"The variable name '{variable.Name}' is already used by variable '{declared[firstIndex].Name}' at '/variables/{firstIndex}'.";
            }
            else if (fields.Contains(variable.Name))
            {
                problem = $"The variable name '{variable.Name}' is the name of a field of the subject entity. Choose another name.";
            }
            else if (parameters.Contains(variable.Name))
            {
                problem = $"The variable name '{variable.Name}' is the name of a parameter of the process. Choose another name.";
            }
            else if (ruleNames.Contains(variable.Name))
            {
                problem = $"The variable name '{variable.Name}' is the name of a rule. Choose another name.";
            }
            else if (!(FieldTypes.TryParse(variable.Type, out var type) && EventChecker.IsScalar(type)))
            {
                problem = $"The variable type '{variable.Type}' is not a scalar type. A variable has the type text, integer, decimal, boolean, date or date-time.";
            }

            if (problem is null)
            {
                valid.Add(variable);
            }
            else
            {
                report(DiagnosticCodes.InvalidProcessVariable, problem, $"/variables/{index}");
            }
        }

        return new ProcessVariables(declared, valid);
    }

    /// <summary>
    /// Checks each <c>set</c> key of a <c>setVariables</c> step, see <c>docs/reference/processes.md#variables</c>.
    /// A key that names no declared variable, ignoring letter case, or a variable that an earlier key of the step
    /// sets, is <c>AXC0388</c>. A key that names a variable with <c>AXC0387</c> is not reported again. A list
    /// variable is <c>AXC0048</c>, because no expression gives a list. Any other value fits the variable's type over
    /// <paramref name="scope"/>, which is not checked when it is null.
    /// </summary>
    private static void CheckSetVariables(
        ProcessResource process,
        ProcessStepDefinition step,
        string stepPath,
        ProcessVariables variables,
        ExpressionScope? scope,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        // The key that first set each variable, by the variable's declared name.
        var setBy = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (key, expression) in step.Set ?? new Dictionary<string, string>())
        {
            var path = $"{stepPath}/set/{key}";
            var variable = variables.Valid.FirstOrDefault(candidate => string.Equals(candidate.Name, key, StringComparison.OrdinalIgnoreCase));
            if (variable is null)
            {
                // A variable that has AXC0387 is reported at its declaration.
                if (!variables.Declared.Any(candidate => string.Equals(candidate.Name, key, StringComparison.OrdinalIgnoreCase)))
                {
                    report(
                        DiagnosticCodes.UnknownProcessVariable,
                        $"The variable '{key}' was not found. The process declares no variable with that name in 'variables'.",
                        path);
                }

                continue;
            }

            if (!setBy.TryAdd(variable.Name, key))
            {
                report(
                    DiagnosticCodes.UnknownProcessVariable,
                    $"The variable '{variable.Name}' is already set by '{setBy[variable.Name]}' in this step.",
                    path);
                continue;
            }

            if (variable.List == true)
            {
                report(
                    ExpressionDiagnosticCodes.ResultTypeMismatch,
                    $"The variable '{variable.Name}' is a list, and no expression gives a list, so a step cannot set it.",
                    path);
                continue;
            }

            if (scope is null)
            {
                continue;
            }

            var problem = CheckExpression(process, expression, scope, ExpressionScopes.TypeOf(variable.Type), path, references);
            if (problem is not null)
            {
                report(problem.Code, problem.Message, path);
            }
        }
    }

    /// <summary>
    /// Checks a <c>createRecord</c> step: its <c>entity</c> is a loaded entity that is not a child
    /// entity, found ignoring letter case. An entity whose file was not loaded because of its own
    /// errors is not reported again. The <c>set</c> is checked against that entity like the one of
    /// an <c>updateRecord</c>, and a creator field cannot be set, as the new record's creator is
    /// <c>system</c>. It is not checked when the entity is unknown or <paramref name="scope"/> is null.
    /// </summary>
    private static void CheckCreateRecord(
        ProcessResource process,
        ProcessStepDefinition step,
        string stepPath,
        ExpressionScope? scope,
        Func<string, EntityResource?> findEntity,
        Func<string, string?> ownerOf,
        IReadOnlySet<string> unloadedEntityNames,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        var path = $"{stepPath}/entity";
        if (findEntity(step.Entity!) is not { } target)
        {
            if (!unloadedEntityNames.Contains(step.Entity!))
            {
                report(
                    DiagnosticCodes.UnknownCreateRecordEntity,
                    $"The entity '{step.Entity}' was not found. No loaded entity has that name.",
                    path);
            }

            return;
        }

        references.Add(process, path, ReferenceRelations.CreatedEntity, ResourceNode.Of(target));
        if (ownerOf(target.Name) is { } owner)
        {
            // A child row is written only through its owner, so a step cannot create one.
            report(
                DiagnosticCodes.CreateRecordOverChildEntity,
                $"The entity '{target.Name}' is a child entity owned by '{owner}'. A createRecord step creates a record of a root entity.",
                path);
        }

        if (scope is not null)
        {
            CheckSet(process, step, stepPath, target, scope, references, report, create: true);
        }
    }

    /// <summary>
    /// Checks each <c>set</c> key of an <c>updateRecord</c> or <c>createRecord</c> step: it names a
    /// field of <paramref name="target"/>, ignoring letter case, that no earlier key of the step
    /// names and that can be set. Its expression then fits the field's type over
    /// <paramref name="scope"/>. A <paramref name="create"/> step cannot set a creator field either.
    /// </summary>
    private static void CheckSet(
        ProcessResource process,
        ProcessStepDefinition step,
        string stepPath,
        EntityResource target,
        ExpressionScope scope,
        ReferenceIndexBuilder references,
        Action<string, string, string> report,
        bool create)
    {
        // The key that first set each field, by the field's declared name.
        var setBy = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (key, expression) in step.Set ?? new Dictionary<string, string>())
        {
            var path = $"{stepPath}/set/{key}";
            var field = FindField(target, key);
            if (field is null)
            {
                report(
                    DiagnosticCodes.UnknownSetField,
                    $"The field '{key}' was not found. The entity '{target.Name}' has no field with that name.",
                    path);
                continue;
            }

            if (!setBy.TryAdd(field.Name, key))
            {
                report(
                    DiagnosticCodes.UnknownSetField,
                    $"The field '{field.Name}' is already set by '{setBy[field.Name]}' in this step.",
                    path);
                continue;
            }

            var reason = ReadOnlyReason(field) ?? (create && field.Creator == true ? "is set to its creator" : null);
            if (reason is not null)
            {
                report(DiagnosticCodes.ReadOnlySetField, $"The field '{field.Name}' {reason}, so an operation cannot set it.", path);
                continue;
            }

            var problem = CheckExpression(process, expression, scope, ExpressionScopes.TypeOf(field)!, path, references, stepSet: true);
            if (problem is not null)
            {
                report(problem.Code, problem.Message, path);
            }
        }
    }

    /// <summary>
    /// Checks a <c>notify</c> step, or the <c>notify</c> of a task escalation, whose properties are
    /// written under <paramref name="path"/>. <c>to</c> has a recipient, and each recipient has exactly one of
    /// <c>user</c>, <c>role</c> and <c>email</c>. A <c>role</c> is a declared role, compared exactly,
    /// unless its file was not loaded, and is not used with the <c>email</c> channel, because a role has
    /// no address. A <c>user</c> and an <c>email</c> are <c>text</c> expressions over
    /// <paramref name="scope"/>. <c>channels</c> has a channel. The subject and body each have a text key.
    /// Each <c>values</c> expression is checked over <paramref name="scope"/> for its syntax, names and
    /// rules, but not for a result type, because a value is formatted by its type. The page <c>open</c>
    /// names is checked like the page of a navigate action. A <c>values</c> expression that reads a
    /// sensitive field, directly, through a reference path, in an aggregate or as an argument to a rule, is
    /// reported at the value. The expressions are not checked when the
    /// subject entity is unknown. Last, for each locale that has both texts, each placeholder of the
    /// subject or body has a key in <c>values</c> and each key appears in a placeholder. A locale with a
    /// bad brace is reported for that brace only.
    /// </summary>
    private static void CheckNotify(
        ProcessResource process,
        IReadOnlyList<NotifyRecipientDefinition> recipients,
        IReadOnlyList<string> channels,
        NotifyMessageDefinition message,
        NotifyOpenDefinition? open,
        string path,
        EntityResource? entity,
        ExpressionScope? scope,
        Func<string, EntityResource?> findEntity,
        Func<string, RoleResource?> findRole,
        IReadOnlySet<string> unloadedRoleNames,
        Func<string, PageResource?> findPage,
        IReadOnlySet<string> unloadedPageNames,
        Func<string, IReadOnlyList<(string Locale, string Value)>> textValues,
        ReferenceIndexBuilder references,
        Action<string, string, string> report,
        List<Diagnostic> diagnostics)
    {
        if (recipients.Count == 0)
        {
            report(DiagnosticCodes.EmptyNotifyRecipients, "A notify step needs at least one recipient in 'to'.", $"{path}/to");
        }

        for (var recipient = 0; recipient < recipients.Count; recipient++)
        {
            var recipientPath = $"{path}/to/{recipient}";
            var definition = recipients[recipient];
            var kinds = (definition.User is null ? 0 : 1) + (definition.Role is null ? 0 : 1) + (definition.Email is null ? 0 : 1);
            if (kinds != 1)
            {
                report(DiagnosticCodes.InvalidNotifyRecipient, "A recipient must have exactly one of 'user', 'role' and 'email'.", recipientPath);
            }

            // A role file that was not loaded because of its own errors is not reported again.
            if (definition.Role is { } role)
            {
                // A role recipient has no reference edge yet.
                if (findRole(role) is null && !unloadedRoleNames.Contains(role))
                {
                    report(DiagnosticCodes.UnknownNotifyRole, $"The role '{role}' was not found. No declared role has that name.", $"{recipientPath}/role");
                }

                if (channels.Contains("email", StringComparer.Ordinal))
                {
                    report(
                        DiagnosticCodes.RoleRecipientWithEmail,
                        $"The role '{role}' has no email address. A role recipient can be notified on the 'inApp' channel only.",
                        $"{recipientPath}/role");
                }
            }

            if (scope is null)
            {
                continue;
            }

            foreach (var (expression, name) in new[] { (definition.User, "user"), (definition.Email, "email") })
            {
                if (expression is null)
                {
                    continue;
                }

                var problem = CheckExpression(process, expression, scope, ExpressionType.Text, $"{recipientPath}/{name}", references);
                if (problem is not null)
                {
                    report(problem.Code, problem.Message, $"{recipientPath}/{name}");
                }
            }
        }

        if (channels.Count == 0)
        {
            report(DiagnosticCodes.EmptyNotifyChannels, "A notify step needs at least one channel in 'channels'.", $"{path}/channels");
        }

        ApplicationCompiler.CheckTextKey(message.Subject, process, $"{path}/message/subject", references, diagnostics);
        ApplicationCompiler.CheckTextKey(message.Body, process, $"{path}/message/body", references, diagnostics);

        var values = message.Values ?? new Dictionary<string, string>();
        if (scope is not null)
        {
            foreach (var (key, expression) in values)
            {
                var valuePath = $"{path}/message/values/{key}";
                var problem = CheckExpression(process, expression, scope, ExpressionType.Null, valuePath, references, out var node, out var check);
                if (problem is not null)
                {
                    report(problem.Code, problem.Message, valuePath);
                }
                else if (entity is not null
                    && SensitiveReads.Find(node!, check!, entity, scope, findEntity) is var (readEntity, readField))
                {
                    report(
                        DiagnosticCodes.SensitiveNotifyValue,
                        $"The value '{key}' reads the sensitive field '{readEntity}.{readField}'. A notification never carries a sensitive value.",
                        valuePath);
                }
            }
        }

        if (open is not null)
        {
            NavigateChecker.CheckTarget(
                open.Page, open.Parameters, $"{path}/open", scope, process, unloadedPageNames, findPage, references, diagnostics, "step");
        }

        CheckPlaceholders(message, $"{path}/message", values, textValues, report);
    }

    /// <summary>
    /// Checks the placeholders of the subject and the body in each locale that has both texts, in ordinal
    /// locale order. Each placeholder needs a key in <paramref name="values"/>, and each key needs a
    /// placeholder. Each problem is reported once for a locale and a name.
    /// </summary>
    private static void CheckPlaceholders(
        NotifyMessageDefinition message,
        string path,
        IReadOnlyDictionary<string, string> values,
        Func<string, IReadOnlyList<(string Locale, string Value)>> textValues,
        Action<string, string, string> report)
    {
        var subjects = textValues(message.Subject.TextKey).DistinctBy(text => text.Locale, StringComparer.OrdinalIgnoreCase).ToDictionary(text => text.Locale, text => text.Value, StringComparer.OrdinalIgnoreCase);
        var bodies = textValues(message.Body.TextKey).DistinctBy(text => text.Locale, StringComparer.OrdinalIgnoreCase).ToDictionary(text => text.Locale, text => text.Value, StringComparer.OrdinalIgnoreCase);
        foreach (var locale in subjects.Keys.Where(bodies.ContainsKey).Order(StringComparer.OrdinalIgnoreCase))
        {
            var used = new HashSet<string>(StringComparer.Ordinal);
            var valid = true;
            foreach (var (key, text) in new[] { (message.Subject.TextKey, subjects[locale]), (message.Body.TextKey, bodies[locale]) })
            {
                if (TextPlaceholders.TryParse(text, out var names, out var problem))
                {
                    used.UnionWith(names);
                }
                else
                {
                    report(DiagnosticCodes.InvalidPlaceholder, $"The text '{key}' in the locale '{locale}' is not valid. {problem}", path);
                    valid = false;
                }
            }

            if (!valid)
            {
                continue;
            }

            foreach (var name in used.Where(name => !values.ContainsKey(name)).Order(StringComparer.Ordinal))
            {
                report(
                    DiagnosticCodes.MissingPlaceholderValue,
                    $"The placeholder '{{{name}}}' in the locale '{locale}' has no value. Add '{name}' to 'values'.",
                    path);
            }

            foreach (var key in values.Keys.Where(key => !used.Contains(key)))
            {
                report(
                    DiagnosticCodes.UnusedPlaceholderValue,
                    $"The value '{key}' has no placeholder in the subject or body in the locale '{locale}'.",
                    path);
            }
        }
    }

    /// <summary>
    /// Checks a <c>callConnector</c> step: its connector is loaded, unless its file was not loaded
    /// because of its own errors, and its operation is an operation of that connector, both
    /// ignoring letter case. Only then are its inputs and outputs checked: each key names an input
    /// or output of the operation, ignoring letter case, that no earlier key names. Every required
    /// input has a key, and each input expression fits the input's type over
    /// <paramref name="scope"/>. Each output is written to a field of <paramref name="entity"/>,
    /// ignoring letter case, that no earlier output writes, that an <c>updateRecord</c> could set
    /// and whose type fits the output's: the same type, or a decimal field for an integer output.
    /// The expressions and fields are not checked when the subject entity is unknown. The retry
    /// <c>backoff</c>, when set, is a positive fixed duration. A module process has no application
    /// connector to name: when <paramref name="findSlot"/> is set, the step names a connector slot of
    /// its module, matched exactly, and one of the slot's operations, ignoring letter case. Its inputs
    /// and outputs are then checked against the slot operation's fields, and the step adds no reference.
    /// </summary>
    private static void CheckConnectorCall(
        ProcessResource process,
        ProcessStepDefinition step,
        string path,
        EntityResource? entity,
        ExpressionScope? scope,
        Func<EntityResource, ExpressionScope> childScope,
        Func<string, EntityResource?> findEntity,
        Func<string, ConnectorResource?> findConnector,
        IReadOnlySet<string> unloadedConnectorNames,
        Func<string, ModuleConnectorSlot?>? findSlot,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        var reference = step.Connector!;
        if (findSlot is not null)
        {
            CheckSlotCall(process, step, path, entity, scope, childScope, findEntity, findSlot, references, report);
            CheckRetry(step, path, report);
            return;
        }

        if (findConnector(reference.Name) is not { } connector)
        {
            // A connector file that was not loaded because of its own errors is not reported again.
            if (!unloadedConnectorNames.Contains(reference.Name))
            {
                report(
                    DiagnosticCodes.UnknownConnector,
                    $"The connector '{reference.Name}' was not found. No loaded connector has that name.",
                    $"{path}/connector/name");
            }
        }
        else
        {
            // The edge goes to the connector, so it does not depend on the operation.
            references.Add(process, $"{path}/connector/name", ReferenceRelations.ConnectorCall, ResourceNode.Of(connector));
            if (FindOperation(connector, reference.Operation) is not { } operation)
            {
                report(
                    DiagnosticCodes.UnknownConnectorOperation,
                    $"The operation '{reference.Operation}' was not found. The connector '{connector.Name}' has no operation with that name.",
                    $"{path}/connector/operation");
            }
            else
            {
                CheckInputs(process, step, path, operation.Name, ToFields(operation.Input), entity, scope, childScope, findEntity, references, report);
                // An output of a process without a subject is reported already, as it has no field to write.
                if (process.Entity is not null)
                {
                    CheckOutputs(step, path, operation.Name, ToFields(operation.Output), entity, report);
                }
            }
        }

        CheckRetry(step, path, report);
    }

    /// <summary>
    /// Checks a <c>callConnector</c> step of a module process against the connector slots of its
    /// module. The slot is found by exact name and its operation ignoring letter case. The inputs and
    /// outputs are then checked like those of an application connector, against the slot operation's fields.
    /// </summary>
    private static void CheckSlotCall(
        ProcessResource process,
        ProcessStepDefinition step,
        string path,
        EntityResource? entity,
        ExpressionScope? scope,
        Func<EntityResource, ExpressionScope> childScope,
        Func<string, EntityResource?> findEntity,
        Func<string, ModuleConnectorSlot?> findSlot,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        var reference = step.Connector!;
        if (findSlot(reference.Name) is not { } slot)
        {
            report(
                DiagnosticCodes.UnknownConnector,
                $"The connector slot '{reference.Name}' was not found. Module '{ApplicationCompiler.ModuleIdOf(process.Name)}' has no connector slot with that name. A module process calls a connector slot of its module, not an application connector.",
                $"{path}/connector/name");
            return;
        }

        if (slot.Operations.FirstOrDefault(candidate => string.Equals(candidate.Name, reference.Operation, StringComparison.OrdinalIgnoreCase)) is not { } operation)
        {
            report(
                DiagnosticCodes.UnknownConnectorOperation,
                $"The operation '{reference.Operation}' was not found. The connector slot '{slot.Name}' has no operation with that name. A module process calls a connector slot of its module.",
                $"{path}/connector/operation");
            return;
        }

        // A slot is not a resource, so the call adds no reference. The application's mapping records the edge to the connector.
        CheckInputs(process, step, path, operation.Name, ToFields(operation.Input), entity, scope, childScope, findEntity, references, report);
        // An output of a process without a subject is reported already, as it has no field to write.
        if (process.Entity is not null)
        {
            CheckOutputs(step, path, operation.Name, ToFields(operation.Output), entity, report);
        }
    }

    /// <summary>
    /// Checks a package operation step: its package is pinned or is one of the application's own, and its operation is an
    /// operation of the manifest of the pinned version or of the application's package, ignoring letter case. A package that
    /// is not found is reported only when the application neither lists it nor holds it under <c>packages/</c>: a listed
    /// package that failed pinning is already reported, and so is a broken package folder and an <c>application.json</c> that
    /// was not loaded. Only then are its inputs and outputs checked like those of a connector call, against the manifest's
    /// fields. The retry <c>backoff</c>, when set, is a positive fixed duration.
    /// </summary>
    private static void CheckPackageCall(
        ProcessResource process,
        ProcessStepDefinition step,
        string path,
        EntityResource? entity,
        ExpressionScope? scope,
        Func<EntityResource, ExpressionScope> childScope,
        Func<string, EntityResource?> findEntity,
        Func<string, PinnedOperations?> findPackage,
        IReadOnlySet<string>? declaredPackageIds,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        var separator = step.Operation!.IndexOf('/', StringComparison.Ordinal);
        var packageId = step.Operation[..separator];
        var operationName = step.Operation[(separator + 1)..];
        if (findPackage(packageId) is not { } package)
        {
            if (declaredPackageIds is not null && !declaredPackageIds.Contains(packageId))
            {
                report(
                    DiagnosticCodes.UnknownStepPackage,
                    ApplicationCompiler.IsModuleResource(process)
                        ? $"The package '{packageId}' is not one of the module's packages. Add it to 'packages' in module.json."
                        : $"The package '{packageId}' is not one of the application's packages. Add it to 'packages' in application.json, or add its folder under 'packages/'.",
                    $"{path}/operation");
            }
        }
        else
        {
            // An operation is not a node, so the edge goes to the package whatever the operation's name.
            references.Add(process, $"{path}/operation", ReferenceRelations.PackageOperation, new PackageNode(package.Id));
            if (FindPackageOperation(package, operationName) is not { } operation)
            {
                report(
                    DiagnosticCodes.UnknownPackageOperation,
                    $"The operation '{operationName}' was not found. Package '{package.Id}' {package.Version} has no operation with that name.",
                    $"{path}/operation");
            }
            else
            {
                CheckInputs(process, step, path, operation.Name, ToFields(operation.Input), entity, scope, childScope, findEntity, references, report);
                // An output of a process without a subject is reported already, as it has no field to write.
                if (process.Entity is not null)
                {
                    CheckOutputs(step, path, operation.Name, ToFields(operation.Output), entity, report);
                }
            }
        }

        CheckRetry(step, path, report);
    }

    private static void CheckRetry(ProcessStepDefinition step, string path, Action<string, string, string> report)
    {
        if (step.Retry?.Backoff is { } backoff && !IsoDuration.TryParse(backoff, out _))
        {
            report(
                DiagnosticCodes.InvalidRetryBackoff,
                $"The duration '{backoff}' is not valid. 'backoff' is a positive ISO 8601 duration in whole numbers: weeks, such as 'P2W', or days with an optional time part, such as 'P1D', 'PT30S' or 'P1DT12H'. Years and months are not allowed.",
                $"{path}/retry/backoff");
        }
    }

    private static IReadOnlyList<OperationField> ToFields(IReadOnlyList<ConnectorFieldDefinition> fields) =>
        [.. fields.Select(field => new OperationField(field.Name, FieldTypes.Parse(field.Type), field.Required, ToFields(field.Fields ?? [])))];

    private static IReadOnlyList<OperationField> ToFields(IReadOnlyList<PackageField> fields) =>
        [.. fields.Select(field => new OperationField(field.Name, field.Type, field.Required, []))];

    private static void CheckInputs(
        ProcessResource process,
        ProcessStepDefinition step,
        string path,
        string operationName,
        IReadOnlyList<OperationField> fields,
        EntityResource? entity,
        ExpressionScope? scope,
        Func<EntityResource, ExpressionScope> childScope,
        Func<string, EntityResource?> findEntity,
        ReferenceIndexBuilder references,
        Action<string, string, string> report) =>
        CheckMappings(process, step.Input!, $"{path}/input", operationName, fields, entity, scope, childScope, findEntity, references, report);

    /// <summary>
    /// Checks the mappings of one container, the <c>input</c> of a step or the <c>fields</c> of an
    /// <c>object</c> or <c>list</c> mapping, against the declared <paramref name="fields"/>. An
    /// unknown or repeated name is reported at the key, and a required field the container does not
    /// give at the container. A scalar input needs an expression, an <c>object</c> needs <c>fields</c>
    /// and a <c>list</c> needs <c>fields</c> and a <c>from</c>. The <c>from</c> of a list names a child
    /// collection of <paramref name="entity"/>, and its items are checked over a row of the child.
    /// The expressions are not checked when the subject entity is unknown.
    /// </summary>
    private static void CheckMappings(
        ProcessResource process,
        IReadOnlyDictionary<string, InputMappingDefinition> mappings,
        string containerPath,
        string operationName,
        IReadOnlyList<OperationField> fields,
        EntityResource? entity,
        ExpressionScope? scope,
        Func<EntityResource, ExpressionScope> childScope,
        Func<string, EntityResource?> findEntity,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        // The key that first named each input, by the input's declared name.
        var namedBy = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (key, mapping) in mappings)
        {
            var keyPath = $"{containerPath}/{key}";
            var input = fields.FirstOrDefault(candidate => string.Equals(candidate.Name, key, StringComparison.OrdinalIgnoreCase));
            if (input is null)
            {
                report(
                    DiagnosticCodes.UnknownConnectorInput,
                    $"The input '{key}' was not found. The operation '{operationName}' has no input with that name.",
                    keyPath);
                continue;
            }

            if (!namedBy.TryAdd(input.Name, key))
            {
                report(
                    DiagnosticCodes.UnknownConnectorInput,
                    $"The input '{input.Name}' is already given by '{namedBy[input.Name]}' in this step.",
                    keyPath);
                continue;
            }

            if (MismatchOf(input, mapping) is { } mismatch)
            {
                report(DiagnosticCodes.MismatchedInputMapping, mismatch, keyPath);
                continue;
            }

            if (mapping.Expression is { } expression)
            {
                // The expression cannot be checked without the entity.
                if (scope is null)
                {
                    continue;
                }

                var problem = CheckExpression(process, expression, scope, ExpressionScopes.TypeOf(input.Type), keyPath, references);
                if (problem is not null)
                {
                    report(problem.Code, problem.Message, keyPath);
                }

                continue;
            }

            var nested = mapping.Fields!;
            var nestedPath = $"{keyPath}/fields";
            if (mapping.From is not { } from)
            {
                CheckMappings(process, nested, nestedPath, operationName, input.Fields, entity, scope, childScope, findEntity, references, report);
                continue;
            }

            // The items cannot be checked without a child row, but their names still can.
            EntityResource? child = null;
            ExpressionScope? itemScope = null;
            if (process.Entity is null)
            {
                report(
                    DiagnosticCodes.InvalidMappingSource,
                    $"The process has no subject record, so '{from}' is not a child collection of it. A list maps from a child collection of the subject.",
                    $"{keyPath}/from");
            }
            else if (scope is not null)
            {
                var field = entity is null ? null : FindField(entity, from);
                if (field is not null && FieldTypes.Parse(field.Type) == FieldType.ChildCollection)
                {
                    child = field.Target is { } target ? findEntity(target) : null;
                    itemScope = child is null ? null : childScope(child);
                }
                else
                {
                    report(
                        DiagnosticCodes.InvalidMappingSource,
                        field is null
                            ? $"The field '{from}' was not found. The entity '{entity?.Name}' has no field with that name. A list maps from a child collection of the subject."
                            : $"The field '{field.Name}' is not a child collection. A list maps from a child collection of the subject.",
                        $"{keyPath}/from");
                }
            }

            CheckMappings(process, nested, nestedPath, operationName, input.Fields, child, itemScope, childScope, findEntity, references, report);
        }

        foreach (var input in fields)
        {
            if (input.Required && !namedBy.ContainsKey(input.Name))
            {
                report(
                    DiagnosticCodes.MissingConnectorInput,
                    $"The input '{input.Name}' is required by the operation '{operationName}', but the step does not give it.",
                    containerPath);
            }
        }
    }

    // What is wrong with the shape of a mapping for its input, or null when the shape fits.
    private static string? MismatchOf(OperationField input, InputMappingDefinition mapping) =>
        input.Type switch
        {
            FieldType.Object when mapping.Fields is null || mapping.From is not null =>
                $"The input '{input.Name}' is an object, so it is mapped as {{ \"fields\": {{ ... }} }}, without a 'from'.",
            FieldType.List when mapping.Fields is null || mapping.From is null =>
                $"The input '{input.Name}' is a list, so it is mapped as {{ \"from\": \"<child collection>\", \"fields\": {{ ... }} }}.",
            FieldType.Object or FieldType.List => null,
            _ when mapping.Fields is not null =>
                $"The input '{input.Name}' is not an object or a list, so it is given by an expression, not by 'fields'.",
            _ => null,
        };

    private static void CheckOutputs(
        ProcessStepDefinition step,
        string path,
        string operationName,
        IReadOnlyList<OperationField> fields,
        EntityResource? entity,
        Action<string, string, string> report)
    {
        // The key that first named each output, by the output's declared name, and the key that
        // first wrote each field, by the field's declared name.
        var namedBy = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var writtenBy = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (key, fieldName) in step.Output ?? new Dictionary<string, string>())
        {
            var keyPath = $"{path}/output/{key}";
            var output = fields.FirstOrDefault(candidate => string.Equals(candidate.Name, key, StringComparison.OrdinalIgnoreCase));
            if (output is null)
            {
                report(
                    DiagnosticCodes.UnknownConnectorOutput,
                    $"The output '{key}' was not found. The operation '{operationName}' has no output with that name.",
                    keyPath);
                continue;
            }

            if (!namedBy.TryAdd(output.Name, key))
            {
                report(
                    DiagnosticCodes.UnknownConnectorOutput,
                    $"The output '{output.Name}' is already written by '{namedBy[output.Name]}' in this step.",
                    keyPath);
                continue;
            }

            // The field cannot be checked without the entity.
            if (entity is null)
            {
                continue;
            }

            var field = FindField(entity, fieldName);
            if (field is null)
            {
                report(
                    DiagnosticCodes.UnknownOutputField,
                    $"The field '{fieldName}' was not found. The entity '{entity.Name}' has no field with that name.",
                    keyPath);
                continue;
            }

            if (!writtenBy.TryAdd(field.Name, key))
            {
                report(
                    DiagnosticCodes.UnknownOutputField,
                    $"The field '{field.Name}' is already written by the output '{writtenBy[field.Name]}' in this step.",
                    keyPath);
                continue;
            }

            if (ReadOnlyReason(field) is { } reason)
            {
                report(DiagnosticCodes.InvalidOutputField, $"The field '{field.Name}' {reason}, so an output cannot write it.", keyPath);
                continue;
            }

            var outputType = output.Type;
            var fieldType = FieldTypes.Parse(field.Type);
            if (outputType != fieldType && !(outputType == FieldType.Integer && fieldType == FieldType.Decimal))
            {
                report(
                    DiagnosticCodes.InvalidOutputField,
                    $"The output '{output.Name}' is {FieldTypes.Name(outputType)}, so it cannot be written to the field '{field.Name}', which is {field.Type}.",
                    keyPath);
            }
        }
    }

    /// <summary>
    /// Checks a <c>raiseEvent</c> step with <see cref="RaiseEventChecks"/>: its event is about the
    /// process's <paramref name="entity"/> and its <c>fields</c> are checked over
    /// <paramref name="scope"/>. A sensitive field that an expression reads is refused when
    /// <paramref name="webhookEvents"/> holds the event.
    /// </summary>
    private static void CheckRaiseEvent(
        ProcessResource process,
        ProcessStepDefinition step,
        string path,
        EntityResource? entity,
        ExpressionScope? scope,
        Func<string, EntityResource?> findEntity,
        Func<string, EventResource?> findEvent,
        IReadOnlySet<string> unloadedEventNames,
        IReadOnlySet<string>? webhookEvents,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        RaiseEventChecks.Check(
            process,
            step.Event!,
            step.Fields!,
            $"{path}/event",
            $"{path}/fields",
            ReferenceRelations.RaisedEvent,
            "step",
            "A step can raise only an event about the process's entity '{0}'.",
            entity,
            scope,
            findEntity,
            findEvent,
            unloadedEventNames.Contains,
            webhookEvents,
            (node, check) => entity is not null && scope is not null
                && SensitiveReads.Find(node, check, entity, scope, findEntity) is var (readEntity, readField)
                    ? $"the sensitive field '{readEntity}.{readField}'"
                    : null,
            references,
            report);
    }

    /// <summary>Finds the first field of <paramref name="entity"/> with <paramref name="name"/>, ignoring letter case.</summary>
    private static FieldDefinition? FindField(EntityResource entity, string name) =>
        entity.Fields.FirstOrDefault(candidate => string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase));

    /// <summary>Finds the first operation of <paramref name="connector"/> with <paramref name="name"/>, ignoring letter case.</summary>
    internal static ConnectorOperationDefinition? FindOperation(ConnectorResource connector, string name) =>
        connector.Operations.FirstOrDefault(candidate => string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase));

    /// <summary>Finds the first operation of <paramref name="package"/> with <paramref name="name"/>, ignoring letter case.</summary>
    internal static PackageOperation? FindPackageOperation(PinnedOperations package, string name) =>
        package.Operations.FirstOrDefault(candidate => string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase));

    /// <summary>Why a process cannot write <paramref name="field"/>, or null when it can.</summary>
    internal static string? ReadOnlyReason(FieldDefinition field) =>
        field.Expression is not null ? "is computed"
        : field.Sequence is not null ? "is numbered by a sequence"
        : field.Match is not null ? "is set by its match"
        : FieldTypes.Parse(field.Type) == FieldType.ChildCollection ? "is a child collection"
        : FieldTypes.Parse(field.Type) == FieldType.References ? "is a references field"
        : null;

    /// <summary>
    /// Checks each timer step: it has exactly one of <c>wait</c> and <c>until</c>. A <c>wait</c> is a
    /// positive fixed duration, as a task's <c>dueIn</c> is. An <c>until</c> type-checks as a
    /// <c>date-time</c> over <paramref name="scopes"/>, and is not checked when the subject entity is
    /// unknown.
    /// </summary>
    private static void CheckTimers(
        ProcessResource process, StepScopes? scopes, ReferenceIndexBuilder references, Action<string, string, string> report)
    {
        foreach (var (step, path) in StepsOf(process))
        {
            var scope = scopes?.Of(step);
            if (step.Type != ProcessStepDefinition.Timer)
            {
                continue;
            }

            if ((step.Wait is null) == (step.Until is null))
            {
                report(DiagnosticCodes.InvalidTimerStep, "A timer step must have exactly one of 'wait' and 'until'.", path);
            }

            if (step.Wait is { } wait && !IsoDuration.TryParse(wait, out _))
            {
                report(
                    DiagnosticCodes.InvalidTaskDueIn,
                    $"The duration '{wait}' is not valid. 'wait' is a positive ISO 8601 duration in whole numbers: weeks, such as 'P2W', or days with an optional time part, such as 'P3D', 'PT4H' or 'P1DT12H'. Years and months are not allowed.",
                    $"{path}/wait");
            }

            if (step.Until is { } until && scope is not null)
            {
                var problem = CheckExpression(process, until, scope, ExpressionType.DateTime, $"{path}/until", references);
                if (problem is not null)
                {
                    report(problem.Code, problem.Message, $"{path}/until");
                }
            }
        }
    }

    /// <summary>
    /// Checks each <c>waitEvent</c> step. A <c>timeout.after</c> is a positive fixed duration, as a
    /// timer's <c>wait</c> is. Its <c>event</c> is loaded, unless its file was not loaded because of
    /// its own errors, ignoring letter case, and the step then stops. The event is about
    /// <paramref name="entity"/>, unless the subject entity or the event's own entity is unknown. A
    /// <c>when</c> type-checks as a <c>boolean</c> over the payload fields of the event.
    /// A step has exactly one of <c>event</c> and a non-empty <c>events</c>, and no <c>when</c> or <c>next</c>
    /// beside <c>events</c>, or it is <see cref="DiagnosticCodes.InvalidWaitEventEvents"/> at the step. An entry
    /// whose event repeats an earlier one, ignoring letter case, is the same code at the entry. Each entry's
    /// <c>event</c> and <c>when</c> get those checks at <c>/steps/{i}/events/{j}</c>.
    /// See <c>docs/reference/process-flow.md#wait-for-event-step</c>.
    /// </summary>
    private static void CheckWaitEvents(
        ProcessResource process,
        EntityResource? entity,
        Func<string, EntityResource?> findEntity,
        Func<string, EventResource?> findEvent,
        IReadOnlySet<string> unloadedEventNames,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        foreach (var (step, path) in StepsOf(process))
        {
            if (step.Type != ProcessStepDefinition.WaitEvent)
            {
                continue;
            }

            if (step.Timeout is { } timeout && !IsoDuration.TryParse(timeout.After, out _))
            {
                report(
                    DiagnosticCodes.InvalidTaskDueIn,
                    $"The duration '{timeout.After}' is not valid. 'after' is a positive ISO 8601 duration in whole numbers: weeks, such as 'P2W', or days with an optional time part, such as 'P3D', 'PT4H' or 'P1DT12H'. Years and months are not allowed.",
                    $"{path}/timeout/after");
            }

            var hasEvent = step.Event is not null;
            var hasEvents = step.Events is not null;
            if (hasEvent == hasEvents)
            {
                report(
                    DiagnosticCodes.InvalidWaitEventEvents,
                    hasEvent
                        ? "A 'waitEvent' step has both 'event' and 'events'. Keep one: 'event' for a single event, or 'events' for a list of events that each have their own 'next'."
                        : "A 'waitEvent' step has neither 'event' nor 'events'. Name the event it waits for in 'event', or list several in 'events'.",
                    path);
                continue;
            }

            if (step.Events is not { } events)
            {
                CheckAwaited(step.Event!, step.When, path);
                continue;
            }

            if (events.Count == 0)
            {
                report(
                    DiagnosticCodes.InvalidWaitEventEvents,
                    "The 'events' of a 'waitEvent' step is empty. List at least one event, each with its own 'next'.",
                    path);
                continue;
            }

            if (step.When is not null || step.Next is not null)
            {
                report(
                    DiagnosticCodes.InvalidWaitEventEvents,
                    $"A 'waitEvent' step with 'events' has a '{(step.When is not null ? "when" : "next")}' of its own. Move it into the entry of 'events' that it belongs to.",
                    path);
                continue;
            }

            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (var j = 0; j < events.Count; j++)
            {
                if (!seen.Add(events[j].Event))
                {
                    report(
                        DiagnosticCodes.InvalidWaitEventEvents,
                        $"The event '{events[j].Event}' is named by an earlier entry of 'events'. Name each event once and merge the entries.",
                        $"{path}/events/{j}");
                }

                CheckAwaited(events[j].Event, events[j].When, $"{path}/events/{j}");
            }

            // The event is loaded, unless its file was not loaded because of its own errors, and is about
            // the process's entity. A when type-checks as a boolean over the event's payload.
            void CheckAwaited(string eventName, string? when, string basePath)
            {
                if (findEvent(eventName) is not { } @event)
                {
                    // An event file that was not loaded because of its own errors is not reported again.
                    if (!unloadedEventNames.Contains(eventName))
                    {
                        report(
                            DiagnosticCodes.UnknownStepEvent,
                            $"The event '{eventName}' was not found. No loaded event has that name.",
                            $"{basePath}/event");
                    }

                    return;
                }

                references.Add(process, $"{basePath}/event", ReferenceRelations.AwaitedEvent, ResourceNode.Of(@event));

                if (entity is not null && findEntity(@event.Entity) is { } eventEntity && !ReferenceEquals(eventEntity, entity))
                {
                    report(
                        DiagnosticCodes.WaitEventOverOtherEntity,
                        $"The event '{@event.Name}' is about the entity '{eventEntity.Name}'. A step can wait only for an event about the process's entity '{entity.Name}'.",
                        $"{basePath}/event");
                }

                if (when is not null)
                {
                    var problem = CheckExpression(process, when, ExpressionScopes.ForEventPayload(@event.Fields), ExpressionType.Boolean, $"{basePath}/when", references);
                    if (problem is not null)
                    {
                        report(problem.Code, problem.Message, $"{basePath}/when");
                    }
                }
            }
        }
    }

    /// <summary>
    /// Checks who a task is assigned to, or reassigned to, written under <paramref name="path"/>: exactly
    /// one of <c>user</c> and <c>role</c>, a <c>user</c> expression that gives <c>text</c> over
    /// <paramref name="scope"/>, and a <c>role</c> that <paramref name="findRole"/> finds, compared
    /// exactly, unless its file was not loaded. The expression is not checked when the subject entity is unknown.
    /// A task step may have <c>users</c> instead, which <paramref name="entity"/> is the subject of, and is null for a
    /// reassignment: <c>users</c> beside <c>user</c> or <c>role</c> is <see cref="DiagnosticCodes.InvalidTaskUsers"/>
    /// at <c>{path}/users</c>, so is a <c>from</c> that is not a child collection or <c>references</c> field of the subject,
    /// and <c>users.user</c> gives <c>text</c> over one item of <c>from</c>, see <c>docs/reference/processes.md#compile-checks</c>.
    /// In a module process, <paramref name="roleSlots"/> is set and a <c>role</c> must be one of its slots,
    /// compared exactly. Any other name is <see cref="DiagnosticCodes.ModuleTaskRoleNotSlot"/>, and no role is looked up.
    /// </summary>
    private static void CheckAssignee(
        ProcessResource process,
        TaskAssigneeDefinition assignee,
        string path,
        EntityResource? entity,
        ExpressionScope? scope,
        Func<string, RoleResource?> findRole,
        IReadOnlySet<string> unloadedRoleNames,
        ReferenceIndexBuilder references,
        Action<string, string, string> report,
        (string ModuleId, IReadOnlySet<string> Slots)? roleSlots = null)
    {
        if (assignee.Users is { } users)
        {
            CheckUsers(process, users, assignee.User is not null || assignee.Role is not null, path, entity, scope, references, report);
        }
        else if ((assignee.User is null) == (assignee.Role is null))
        {
            report(DiagnosticCodes.InvalidTaskAssignee, "A task's assignee must have exactly one of 'user' and 'role'.", path);
        }

        // A role file that was not loaded because of its own errors is not reported again.
        if (assignee.Role is { } role && roleSlots is { } module)
        {
            // A module task names a slot, and each application maps the slot to its own role.
            if (!module.Slots.Contains(role))
            {
                report(
                    DiagnosticCodes.ModuleTaskRoleNotSlot,
                    module.Slots.Count == 0
                        ? $"The module '{module.ModuleId}' has no role slots, so '{role}' names nothing. A module task's assignee names role slots of its module."
                        : $"'{role}' is not a role slot of the module '{module.ModuleId}'. A module task's assignee names role slots, not roles. The slots are {string.Join(", ", module.Slots.Order(StringComparer.Ordinal).Select(slot => $"'{slot}'"))}.",
                    $"{path}/role");
            }
        }
        else if (assignee.Role is { } applicationRole)
        {
            if (findRole(applicationRole) is { } roleResource)
            {
                references.Add(process, $"{path}/role", ReferenceRelations.TaskRole, ResourceNode.Of(roleResource));
            }
            else if (!unloadedRoleNames.Contains(applicationRole))
            {
                report(DiagnosticCodes.UnknownTaskRole, $"The role '{applicationRole}' was not found. No declared role has that name.", $"{path}/role");
            }
        }

        if (assignee.User is { } user && scope is not null)
        {
            var problem = CheckExpression(process, user, scope, ExpressionType.Text, $"{path}/user", references);
            if (problem is not null)
            {
                report(problem.Code, problem.Message, $"{path}/user");
            }
        }
    }

    /// <summary>
    /// Checks the <c>users</c> of a task's assignee written under <paramref name="path"/>/users. It is
    /// <see cref="DiagnosticCodes.InvalidTaskUsers"/> when it sits beside <c>user</c> or <c>role</c>
    /// (<paramref name="beside"/>), or when <c>from</c> is not a child collection or <c>references</c> field of
    /// <paramref name="entity"/>, unless that field's target was not loaded, which is reported already.
    /// <c>user</c> gives <c>text</c> over one item of <c>from</c>. Nothing is checked against the subject
    /// when it is unknown. See <c>docs/reference/processes.md#compile-checks</c>.
    /// </summary>
    private static void CheckUsers(
        ProcessResource process,
        TaskUsersDefinition users,
        bool beside,
        string path,
        EntityResource? entity,
        ExpressionScope? scope,
        ReferenceIndexBuilder references,
        Action<string, string, string> report)
    {
        if (beside)
        {
            report(
                DiagnosticCodes.InvalidTaskUsers,
                "A task's assignee must have exactly one of 'user', 'role' and 'users'. 'users' cannot sit beside 'user' or 'role'.",
                $"{path}/users");
        }

        if (scope is null)
        {
            return;
        }

        if (!scope.TryGetCollection(users.From, out var collection))
        {
            // A collection whose target entity was not loaded is not in the scope, and its own file is reported.
            var field = entity?.Fields.FirstOrDefault(candidate => string.Equals(candidate.Name, users.From, StringComparison.OrdinalIgnoreCase));
            if (field is null || field.Target is null || FieldTypes.Parse(field.Type) is not (FieldType.ChildCollection or FieldType.References))
            {
                report(
                    DiagnosticCodes.InvalidTaskUsers,
                    $"'{users.From}' is not a child collection or references field of the process's subject. 'users.from' names one of them.",
                    $"{path}/users");
            }

            return;
        }

        var problem = CheckExpression(process, users.User, collection.Items, ExpressionType.Text, $"{path}/users/user", references);
        if (problem is not null)
        {
            report(problem.Code, problem.Message, $"{path}/users/user");
        }
    }

    /// <summary>
    /// Checks the <c>completion</c> of a task step written under <paramref name="path"/>/completion, which only a
    /// task with <c>users</c> has: <paramref name="hasUsers"/> says whether it does. A task with <c>users</c> and no
    /// <c>completion</c> is <see cref="DiagnosticCodes.InvalidTaskUsers"/> at <c>{path}/assignee/users</c>, a
    /// <c>completion</c> without <c>users</c> is the same code at <c>{path}/completion</c>. A <c>completion</c> has a rule that is
    /// <c>all</c>, <c>any</c>, <c>majority</c> or <c>count</c>, a <c>count</c> that is a positive whole number with
    /// the rule <c>count</c> and is not set with another rule, and an <c>otherwise</c> that names an outcome of the step,
    /// ignoring letter case. Any other is <see cref="DiagnosticCodes.InvalidCompletion"/>. See <c>docs/reference/processes.md#compile-checks</c>.
    /// </summary>
    private static void CheckCompletion(ProcessStepDefinition step, bool hasUsers, string path, Action<string, string, string> report)
    {
        if (step.Completion is not { } completion)
        {
            if (hasUsers)
            {
                report(
                    DiagnosticCodes.InvalidTaskUsers,
                    "A task for several people needs a 'completion' that says how the task is decided.",
                    $"{path}/assignee/users");
            }

            return;
        }

        var completionPath = $"{path}/completion";
        if (!hasUsers)
        {
            report(
                DiagnosticCodes.InvalidTaskUsers,
                "A task has a 'completion' only when its assignee has 'users'. A task for one person is decided by that person.",
                completionPath);
            return;
        }

        switch (completion.Rule)
        {
            case null:
                report(DiagnosticCodes.InvalidCompletion, "A completion needs a 'rule': 'all', 'any', 'majority' or 'count'.", completionPath);
                break;
            case "condition":
                report(DiagnosticCodes.InvalidCompletion, "A task takes no 'condition' rule. Its rule is 'all', 'any', 'majority' or 'count'.", completionPath);
                break;
            case TaskCompletionRules.Count:
                if (completion.Count is not { } count)
                {
                    report(DiagnosticCodes.InvalidCompletion, "The rule 'count' needs a 'count'.", completionPath);
                }
                else if (count != decimal.Truncate(count) || count < 1 || count > int.MaxValue)
                {
                    report(DiagnosticCodes.InvalidCompletion, $"The 'count' {count} is not valid. It is a positive whole number.", completionPath);
                }

                break;
            case TaskCompletionRules.All or TaskCompletionRules.Any or TaskCompletionRules.Majority:
                if (completion.Count is not null)
                {
                    report(DiagnosticCodes.InvalidCompletion, $"The rule '{completion.Rule}' takes no 'count'. Only the rule 'count' does.", completionPath);
                }

                break;
            default:
                report(
                    DiagnosticCodes.InvalidCompletion,
                    $"The rule '{completion.Rule}' is not valid. A task's rule is 'all', 'any', 'majority' or 'count'.",
                    completionPath);
                break;
        }

        if (completion.Otherwise is not { } otherwise)
        {
            report(DiagnosticCodes.InvalidCompletion, "A completion needs an 'otherwise': the outcome taken when no outcome can win.", completionPath);
        }
        else if (!step.Outcomes!.Any(outcome => string.Equals(outcome.Name, otherwise, StringComparison.OrdinalIgnoreCase)))
        {
            report(
                DiagnosticCodes.InvalidCompletion,
                $"The 'otherwise' '{otherwise}' is not an outcome of the task. It names one of the step's outcomes.",
                completionPath);
        }
    }

    /// <summary>
    /// Checks the <c>escalations</c> of each task step. Each <c>after</c> is a positive fixed duration,
    /// and shorter than the step's <c>deadline.after</c> when the step has a deadline and both are valid.
    /// An escalation has at least one of <c>reassign</c> and <c>notify</c>. A <c>reassign</c> is checked like
    /// a task's assignee by <see cref="CheckAssignee"/>, which names a role slot in a module process, and takes only <c>user</c> or <c>role</c>, and a <c>notify</c> like a <c>notify</c> step by
    /// <see cref="CheckNotify"/>. The escalations are not checked when the process has no subject, which
    /// is reported already. They may be in any order of <c>after</c>.
    /// </summary>
    private static void CheckEscalations(
        ProcessResource process,
        EntityResource? entity,
        StepScopes? scopes,
        Func<string, EntityResource?> findEntity,
        Func<string, RoleResource?> findRole,
        IReadOnlySet<string> unloadedRoleNames,
        Func<string, PageResource?> findPage,
        IReadOnlySet<string> unloadedPageNames,
        Func<string, IReadOnlyList<(string Locale, string Value)>> textValues,
        ReferenceIndexBuilder references,
        Action<string, string, string> report,
        List<Diagnostic> diagnostics,
        (string ModuleId, IReadOnlySet<string> Slots)? roleSlots = null)
    {
        if (process.Entity is null)
        {
            return;
        }

        foreach (var (step, stepPath) in StepsOf(process))
        {
            var scope = scopes?.Of(step);
            if (step.Type != ProcessStepDefinition.TaskStep || step.Escalations is not { } escalations)
            {
                continue;
            }

            TimeSpan? deadlineAfter = step.Deadline is { } deadline && IsoDuration.TryParse(deadline.After, out var parsedDeadline)
                ? parsedDeadline
                : null;
            for (var escalation = 0; escalation < escalations.Count; escalation++)
            {
                var definition = escalations[escalation];
                var path = $"{stepPath}/escalations/{escalation}";
                if (!IsoDuration.TryParse(definition.After, out var after))
                {
                    report(
                        DiagnosticCodes.InvalidTaskDueIn,
                        $"The duration '{definition.After}' is not valid. An escalation's 'after' is a positive ISO 8601 duration in whole numbers: weeks, such as 'P2W', or days with an optional time part, such as 'P3D', 'PT4H' or 'P1DT12H'. Years and months are not allowed.",
                        $"{path}/after");
                }
                else if (deadlineAfter is { } limit && after >= limit)
                {
                    report(
                        DiagnosticCodes.EscalationNotBeforeDeadline,
                        $"The escalation's 'after' '{definition.After}' is not shorter than the deadline's 'after' '{step.Deadline!.After}'. An escalation must come before the deadline.",
                        $"{path}/after");
                }

                if (definition.Reassign is null && definition.Notify is null)
                {
                    report(DiagnosticCodes.EscalationWithoutAction, "An escalation needs at least one of 'reassign' and 'notify'.", path);
                }

                if (definition.Reassign is { } reassign)
                {
                    CheckAssignee(process, reassign, $"{path}/reassign", null, scope, findRole, unloadedRoleNames, references, report, roleSlots);
                }

                if (definition.Notify is { } notify)
                {
                    CheckNotify(
                        process,
                        notify.To,
                        notify.Channels,
                        notify.Message,
                        notify.Open,
                        $"{path}/notify",
                        entity,
                        scope,
                        findEntity,
                        findRole,
                        unloadedRoleNames,
                        findPage,
                        unloadedPageNames,
                        textValues,
                        references,
                        report,
                        diagnostics);
                }
            }
        }
    }

    /// <summary>
    /// Checks each task step: its assignee has exactly one of <c>user</c>, <c>role</c> and <c>users</c>, a
    /// <c>user</c> expression gives <c>text</c> over <paramref name="scopes"/>, its <c>users</c> and <c>completion</c> are
    /// checked by <see cref="CheckAssignee"/> and <see cref="CheckCompletion"/>, and a <c>role</c> is
    /// a role <paramref name="findRole"/> finds, compared exactly, unless its file was not loaded. In a module
    /// process (<paramref name="roleSlots"/> set) a <c>role</c> is one of the module's role slots instead. Its
    /// form is a loaded form whose entity is <paramref name="entity"/>. Its <c>dueIn</c>, when set, is a positive
    /// fixed duration, and its outcome names are unique ignoring letter case. The expression and the
    /// form's entity are not checked when the subject entity is unknown, and the form's entity is not
    /// checked when the form's own entity is unknown.
    /// </summary>
    private static void CheckTasks(
        ProcessResource process,
        EntityResource? entity,
        StepScopes? scopes,
        Func<string, EntityResource?> findEntity,
        Func<string, FormResource?> findForm,
        IReadOnlySet<string> unloadedFormNames,
        Func<string, RoleResource?> findRole,
        IReadOnlySet<string> unloadedRoleNames,
        ReferenceIndexBuilder references,
        Action<string, string, string> report,
        (string ModuleId, IReadOnlySet<string> Slots)? roleSlots = null)
    {
        foreach (var (step, path) in StepsOf(process))
        {
            var scope = scopes?.Of(step);

            // A task in a process without a subject is reported already, and its other properties are not checked.
            if (step.Type != ProcessStepDefinition.TaskStep || process.Entity is null)
            {
                continue;
            }

            CheckAssignee(process, step.Assignee!, $"{path}/assignee", entity, scope, findRole, unloadedRoleNames, references, report, roleSlots);
            CheckCompletion(step, step.Assignee!.Users is not null, path, report);

            var formName = step.Form!;
            if (findForm(formName) is { } form)
            {
                references.Add(process, $"{path}/form", ReferenceRelations.TaskForm, ResourceNode.Of(form));
                if (entity is not null && findEntity(form.Entity) is { } formEntity && !ReferenceEquals(formEntity, entity))
                {
                    report(
                        DiagnosticCodes.TaskFormOverOtherEntity,
                        $"The form '{form.Name}' is over the entity '{formEntity.Name}'. A task's form must be over the process's entity '{entity.Name}'.",
                        $"{path}/form");
                }
            }
            else if (!unloadedFormNames.Contains(formName))
            {
                report(DiagnosticCodes.UnknownTaskForm, $"The form '{formName}' was not found. No loaded form has that name.", $"{path}/form");
            }

            if (step.DueIn is { } dueIn && !IsoDuration.TryParse(dueIn, out _))
            {
                report(
                    DiagnosticCodes.InvalidTaskDueIn,
                    $"The duration '{dueIn}' is not valid. 'dueIn' is a positive ISO 8601 duration in whole numbers: weeks, such as 'P2W', or days with an optional time part, such as 'P3D', 'PT4H' or 'P1DT12H'. Years and months are not allowed.",
                    $"{path}/dueIn");
            }

            if (step.Deadline is { } deadline && !IsoDuration.TryParse(deadline.After, out _))
            {
                report(
                    DiagnosticCodes.InvalidTaskDueIn,
                    $"The duration '{deadline.After}' is not valid. 'deadline.after' is a positive ISO 8601 duration in whole numbers: weeks, such as 'P2W', or days with an optional time part, such as 'P3D', 'PT4H' or 'P1DT12H'. Years and months are not allowed.",
                    $"{path}/deadline/after");
            }

            var firstIndexByName = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            var outcomes = step.Outcomes!;
            for (var outcome = 0; outcome < outcomes.Count; outcome++)
            {
                var name = outcomes[outcome].Name;
                if (!firstIndexByName.TryAdd(name, outcome))
                {
                    var firstIndex = firstIndexByName[name];
                    report(
                        DiagnosticCodes.DuplicateOutcomeName,
                        $"The outcome name '{name}' is already used by outcome '{outcomes[firstIndex].Name}' at '{path}/outcomes/{firstIndex}'.",
                        $"{path}/outcomes/{outcome}/name");
                }
            }
        }
    }

    /// <summary>An input or output field of a connector or package operation, with its type as a field type.</summary>
    private sealed record OperationField(string Name, FieldType Type, bool Required, IReadOnlyList<OperationField> Fields);

    /// <summary>
    /// The scope each step's expressions are checked and compiled in. A step in the body of a repeat reads the pass of that
    /// repeat and of every repeat around it, by the name each gives (<c>as</c>, or <c>pass</c>). Any other step reads the
    /// scope of the process. A repeat's own <c>times</c>, <c>while</c>, <c>until</c> and <c>stopWhen</c> are in the list
    /// around it, so they read the scope around the repeat. <see cref="BodyOf"/> is the scope of the repeat's body, which
    /// is also the scope of its <c>gather.value</c>. One scope is made for each list of steps.
    /// See <c>docs/reference/process-blocks.md#repeat-step</c>.
    /// </summary>
    private sealed class StepScopes
    {
        private readonly Dictionary<ProcessStepDefinition, IReadOnlyList<ProcessStepDefinition>> _repeatsOfStep =
            new(ReferenceEqualityComparer.Instance);

        private readonly Dictionary<ProcessStepDefinition, IReadOnlyList<ProcessStepDefinition>> _repeatsOfBody =
            new(ReferenceEqualityComparer.Instance);

        private readonly Dictionary<ProcessStepDefinition, ExpressionScope> _scopes = new(ReferenceEqualityComparer.Instance);
        private readonly Func<IReadOnlyList<ExpressionScopes.RepeatPass>, ExpressionScope> _create;
        private readonly Func<ProcessStepDefinition, string?> _itemEntityOf;

        public StepScopes(
            ProcessResource process,
            ExpressionScope root,
            Func<IReadOnlyList<ExpressionScopes.RepeatPass>, ExpressionScope> create,
            Func<ProcessStepDefinition, string?> itemEntityOf)
        {
            Root = root;
            _create = create;
            _itemEntityOf = itemEntityOf;
            foreach (var list in ListsOf(process))
            {
                foreach (var step in list.Steps)
                {
                    _repeatsOfStep[step] = list.Repeats;
                    if (step.Type == ProcessStepDefinition.Repeat)
                    {
                        _repeatsOfBody[step] = [.. list.Repeats, step];
                    }
                }
            }
        }

        /// <summary>The scope of the process, outside every repeat.</summary>
        public ExpressionScope Root { get; }

        /// <summary>The scope of the list of steps that <paramref name="step"/> is in.</summary>
        public ExpressionScope Of(ProcessStepDefinition step) => ScopeOf(_repeatsOfStep[step]);

        /// <summary>The scope of the body of <paramref name="repeat"/>, and of its <c>gather.value</c>.</summary>
        public ExpressionScope BodyOf(ProcessStepDefinition repeat) => ScopeOf(_repeatsOfBody[repeat]);

        // The innermost repeat gives the repeats around a list, so one scope is made for each of them.
        private ExpressionScope ScopeOf(IReadOnlyList<ProcessStepDefinition> repeats)
        {
            if (repeats.Count == 0)
            {
                return Root;
            }

            if (!_scopes.TryGetValue(repeats[^1], out var scope))
            {
                scope = _create([.. repeats.Select(repeat => new ExpressionScopes.RepeatPass(PassName(repeat), _itemEntityOf(repeat)))]);
                _scopes[repeats[^1]] = scope;
            }

            return scope;
        }
    }

    /// <summary>
    /// The name of the entity a <c>forEach</c> repeat's <c>&lt;as&gt;.item</c> is a record of: the child or target of the
    /// subject's field, or the entity of the data source. Null for any other repeat, and when the field or the data source
    /// is not found, which is reported already.
    /// </summary>
    private static string? ItemEntityOf(
        ProcessStepDefinition repeat, EntityResource? entity, Func<string, DataSourceResource?> findDataSource)
    {
        if (repeat.ForEach is not { } items)
        {
            return null;
        }

        if (items.DataSource is { } dataSourceName)
        {
            return findDataSource(dataSourceName)?.Entity;
        }

        return entity is not null && items.Field is { } fieldName
            && FindField(entity, fieldName) is { Target: { } target } field
            && FieldTypes.Parse(field.Type) is FieldType.ChildCollection or FieldType.References
                ? target
                : null;
    }

    /// <summary>The name a repeat's pass is read by: its <c>as</c>, or <c>pass</c>.</summary>
    private static string PassName(ProcessStepDefinition repeat) => repeat.As ?? DefaultPassName;

    /// <summary>
    /// A list of steps in the process file, the top level, one branch of a parallel step or the body of a repeat step, with its JSON path, the name of its first step and the path of that name, and its depth in blocks (0 at the top level).
    /// <paramref name="RepeatBody"/> is true for the body of a repeat step. <paramref name="RepeatsAround"/> holds the repeat steps the list sits in, outer first.
    /// See <c>docs/reference/process-blocks.md#structure</c>.
    /// </summary>
    private sealed record StepList(
        IReadOnlyList<ProcessStepDefinition> Steps,
        string Path,
        string? Start,
        string StartPath,
        int Depth,
        bool RepeatBody = false,
        IReadOnlyList<ProcessStepDefinition>? RepeatsAround = null)
    {
        /// <summary>The repeat steps the list sits in, outer first. Each one's pass is readable in the list.</summary>
        public IReadOnlyList<ProcessStepDefinition> Repeats => RepeatsAround ?? [];
    }

    /// <summary>The lists of steps of the process: the top level, then each branch of a parallel step and the body of each repeat step. Outer lists come first. See <c>docs/reference/process-blocks.md#structure</c>.</summary>
    private static IEnumerable<StepList> ListsOf(ProcessResource process)
    {
        var queue = new Queue<StepList>();
        queue.Enqueue(new StepList(process.Steps, "/steps", process.Start, "/start", 0));
        while (queue.Count > 0)
        {
            var list = queue.Dequeue();
            yield return list;
            for (var index = 0; index < list.Steps.Count; index++)
            {
                var step = list.Steps[index];
                var stepPath = $"{list.Path}/{index}";
                if (step.Type == ProcessStepDefinition.Repeat)
                {
                    queue.Enqueue(new StepList(
                        step.Steps ?? [],
                        $"{stepPath}/steps",
                        step.Start,
                        $"{stepPath}/start",
                        list.Depth + 1,
                        RepeatBody: true,
                        RepeatsAround: [.. list.Repeats, step]));
                    continue;
                }

                if (step.Type != ProcessStepDefinition.Parallel)
                {
                    continue;
                }

                for (var branch = 0; branch < (step.Branches?.Count ?? 0); branch++)
                {
                    var definition = step.Branches![branch];
                    queue.Enqueue(new StepList(
                        definition.Steps ?? [],
                        $"{stepPath}/branches/{branch}/steps",
                        definition.Start,
                        $"{stepPath}/branches/{branch}/start",
                        list.Depth + 1,
                        RepeatsAround: list.Repeats));
                }
            }
        }
    }

    /// <summary>Each step of every list of the process, with its JSON path.</summary>
    private static IEnumerable<(ProcessStepDefinition Step, string Path)> StepsOf(ProcessResource process) =>
        ListsOf(process).SelectMany(list => list.Steps.Select((step, index) => (step, $"{list.Path}/{index}")));

    /// <summary>A transition and its path in the process file. <see cref="Target"/> is the index of the step it names, or null when it names none.</summary>
    private readonly record struct Transition(int? Target, string Path);
}

/// <summary>
/// The pinned version of an extension package: its id, its <c>major.minor.patch</c> version and the operations its manifest offers.
/// <paramref name="CustomerHosted"/> is true when the package runs in a customer-hosted runner, see
/// <c>docs/reference/package-runners.md#customer-hosted-runners</c>.
/// </summary>
internal sealed record PinnedOperations(string Id, string Version, IReadOnlyList<PackageOperation> Operations, bool CustomerHosted = false);
