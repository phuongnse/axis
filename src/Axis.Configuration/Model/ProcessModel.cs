using System.Diagnostics.CodeAnalysis;
using Axis.Configuration.Packages;
using Axis.Configuration.Resources;

namespace Axis.Configuration.Model;

/// <summary>
/// A compiled process: its subject entity or, without a subject, its parameters, its variables, its optional start condition, its first step and its
/// steps. Every transition names a step of the process by its declared name, every condition
/// is a boolean expression checked over the subject entity's fields and the named rules, every
/// value an operation sets is checked against its field's type over the same scope, and a task's
/// <c>user</c> assignee is a <c>text</c> expression over that scope too. Every input a connector
/// or package operation call sends is checked against the input's type over that scope, and every
/// output it writes names a field that fits the output's type. Every payload field a raised event carries is checked
/// against the field's type over that scope. A notify step's recipient expressions, placeholder values and
/// page parameters are compiled over that scope too.
/// </summary>
public sealed record ProcessModel
{
    public required Guid Id { get; init; }

    public required string Name { get; init; }

    /// <summary>The text that names the process to people.</summary>
    public required TextReference Title { get; init; }

    /// <summary>The process's file, relative to the application folder with <c>/</c> separators.</summary>
    public required string File { get; init; }

    /// <summary>The subject entity, a root entity, or null for a process without a subject.</summary>
    public EntityReference? Entity { get; init; }

    /// <summary>The typed parameters of a process without a subject. Empty when the process has a subject.</summary>
    public IReadOnlyList<ProcessParameterModel> Parameters { get; init; } = [];

    /// <summary>The variables the process declares, in declaration order. Empty when it declares none. See <c>docs/reference/processes.md#variables</c>.</summary>
    public IReadOnlyList<ProcessVariableModel> Variables { get; init; } = [];

    /// <summary>The condition a subject record must meet for a start, or null when every start is allowed.</summary>
    public ProcessStartConditionModel? StartCondition { get; init; }

    /// <summary>The declared name of the first step.</summary>
    public required string Start { get; init; }

    /// <summary>The steps, in declaration order.</summary>
    public required IReadOnlyList<ProcessStepModel> Steps { get; init; }

    /// <summary>Finds a step by name, ignoring letter case.</summary>
    public bool TryGetStep(string name, [NotNullWhen(true)] out ProcessStepModel? step)
    {
        step = Steps.FirstOrDefault(candidate => string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase));
        return step is not null;
    }

    /// <summary>
    /// Finds a step by name, ignoring letter case, among the steps of the process, then among the steps of the branches of its
    /// <c>parallel</c> blocks and the bodies of its <c>repeat</c> steps. Step names are unique across the process, see <c>docs/reference/process-blocks.md</c>.
    /// </summary>
    public bool TryFindStep(string name, [NotNullWhen(true)] out ProcessStepModel? step)
    {
        if (TryGetStep(name, out step))
        {
            return true;
        }

        step = Steps
            .OfType<ParallelStepModel>()
            .SelectMany(block => block.Branches)
            .SelectMany(branch => branch.Steps)
            .Concat(Steps.OfType<RepeatStepModel>().SelectMany(repeat => repeat.Steps))
            .FirstOrDefault(candidate => string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase));
        return step is not null;
    }
}

/// <summary>A parameter of a process without a subject: its name and scalar type.</summary>
public sealed record ProcessParameterModel(string Name, FieldType Type);

/// <summary>A variable of a process: its name, its scalar type and whether it is a list of that type, see <c>docs/reference/processes.md#variables</c>.</summary>
public sealed record ProcessVariableModel(string Name, FieldType Type, bool List);

/// <summary>A process start condition: a boolean expression over the subject record, and the text shown when a start fails it.</summary>
public sealed record ProcessStartConditionModel(ExpressionModel Expression, TextReference Message);

/// <summary>A step of a process.</summary>
public abstract record ProcessStepModel(string Name)
{
    /// <summary>The step's label, or null when it has none. A task always has one.</summary>
    public TextReference? Label { get; init; }

    /// <summary>
    /// The step's error paths in file order, empty when it has none. The engine takes them for a step on the main line of steps; a step on a path inside a block does not take them yet.
    /// See <c>docs/reference/processes.md#error-paths</c>.
    /// </summary>
    public IReadOnlyList<StepErrorModel> OnError { get; init; } = Array.Empty<StepErrorModel>();
}

/// <summary>An error path of a step: the kind of failure and the declared name of the step to go on at. See <c>docs/reference/processes.md#error-paths</c>.</summary>
public sealed record StepErrorModel(string Error, string Next);

/// <summary>
/// A decision: its branches are evaluated in order and the first one that is true is taken. A
/// <c>when</c> that gives null counts as false. <see cref="Otherwise"/> is taken when no branch is true.
/// </summary>
public sealed record DecisionStepModel(string Name, IReadOnlyList<DecisionBranchModel> Branches, string Otherwise) : ProcessStepModel(Name);

/// <summary>A branch of a decision: its declared name, its boolean condition, the declared name of the step it leads to and its label, or null.</summary>
public sealed record DecisionBranchModel(string Name, ExpressionModel When, string Next)
{
    /// <summary>The label of the branch, or null when it has none.</summary>
    public TextReference? Label { get; init; }
}

/// <summary>
/// A human task: a person assigned through <see cref="Assignee"/> completes it on
/// <see cref="Form"/>, shown over the subject record, with one of its <see cref="Outcomes"/>.
/// <see cref="DueIn"/> is the time from the task's creation to its due date, or null when it has none.
/// <see cref="Deadline"/> is when the task expires and where the process goes then, or null when it has none.
/// <see cref="Escalations"/> are what happens to the task before its deadline, in file order. The engine runs the <c>reassign</c> of an escalation, and does not send its <c>notify</c> yet.
/// </summary>
public sealed record TaskStepModel(
    string Name,
    TaskAssigneeModel Assignee,
    FormReference Form,
    TimeSpan? DueIn,
    IReadOnlyList<TaskOutcomeModel> Outcomes,
    TaskDeadlineModel? Deadline,
    IReadOnlyList<TaskEscalationModel> Escalations) : ProcessStepModel(Name)
{
    /// <summary>
    /// How the task is decided when <see cref="TaskAssigneeModel.Users"/> is set, or null. See
    /// <c>docs/reference/processes.md#steps</c>.
    /// </summary>
    public TaskCompletionModel? Completion { get; init; }

    /// <summary>The label of the task, shown in the task inbox and on the task page. It is the step's <see cref="ProcessStepModel.Label"/>, which a task always has.</summary>
    public new required TextReference Label
    {
        get => base.Label!;
        init => base.Label = value;
    }
}

/// <summary>
/// The assignee of a task: exactly one of <see cref="User"/>, a <c>text</c> expression over the
/// subject record that gives a user id, <see cref="Role"/>, a role name, and <see cref="Users"/>,
/// several people. See <c>docs/reference/processes.md#steps</c>.
/// </summary>
public sealed record TaskAssigneeModel(ExpressionModel? User, string? Role)
{
    /// <summary>The several people the task goes to, or null. A task step has it, an escalation's reassignment does not.</summary>
    public TaskUsersModel? Users { get; init; }
}

/// <summary>
/// The people of a task for several people: the declared name of the child collection or <c>references</c>
/// field of the subject they come from, and the <c>text</c> expression over one item of it that gives a user id.
/// </summary>
public sealed record TaskUsersModel(string From, ExpressionModel User);

/// <summary>
/// How a task for several people is decided: its rule, one of <see cref="TaskCompletionRules"/>, the
/// <paramref name="Count"/> of the rule <c>count</c> and null for any other rule, and the declared name
/// of the outcome taken when no outcome can win.
/// </summary>
public sealed record TaskCompletionModel(string Rule, int? Count, string Otherwise);

/// <summary>The rules that decide a task for several people. See <c>docs/reference/processes.md#steps</c>.</summary>
public static class TaskCompletionRules
{
    public const string All = "all";

    public const string Any = "any";

    public const string Majority = "majority";

    public const string Count = "count";
}

/// <summary>An outcome of a task: its name, its label and the declared name of the step it leads to.</summary>
public sealed record TaskOutcomeModel(string Name, TextReference Label, string Next);

/// <summary>The deadline of a task: the time from the task's creation until it expires, and the declared name of the step the process then moves to.</summary>
public sealed record TaskDeadlineModel(TimeSpan After, string Next);

/// <summary>
/// An escalation of a task: the time from the task's creation until it runs, who the task is
/// reassigned to, or null, and the notification it sends, or null. At least one of them is set.
/// </summary>
public sealed record TaskEscalationModel(TimeSpan After, TaskAssigneeModel? Reassign, TaskEscalationNotifyModel? Notify);

/// <summary>
/// The notification of a task escalation: the same as a <see cref="NotifyStepModel"/> without its
/// next step. The values are in ordinal order of their names.
/// </summary>
public sealed record TaskEscalationNotifyModel(
    IReadOnlyList<NotifyRecipientModel> Recipients,
    IReadOnlyList<string> Channels,
    TextReference Subject,
    TextReference Body,
    IReadOnlyList<NotifyValueModel> Values,
    NotifyOpenModel? Open,
    string Kind = NotificationKinds.Info) : INotificationModel;

/// <summary>
/// The shape that a <c>notify</c> step and a task escalation's <c>notify</c> share: who is notified,
/// on which channels, the texts, the placeholder values and the page the notification opens.
/// </summary>
public interface INotificationModel
{
    /// <summary>The recipients.</summary>
    IReadOnlyList<NotifyRecipientModel> Recipients { get; }

    /// <summary>The channels the notification goes out on.</summary>
    IReadOnlyList<string> Channels { get; }

    /// <summary>The subject's text.</summary>
    TextReference Subject { get; }

    /// <summary>The body's text.</summary>
    TextReference Body { get; }

    /// <summary>The placeholder values, in ordinal order of their names.</summary>
    IReadOnlyList<NotifyValueModel> Values { get; }

    /// <summary>The page the notification opens, or null.</summary>
    NotifyOpenModel? Open { get; }

    /// <summary>The kind of the notification, one of <see cref="NotificationKinds"/>.</summary>
    string Kind { get; }
}

/// <summary>
/// The kinds of an in-app notification: <c>info</c> is only for the reader to know, <c>warning</c>
/// warns them and <c>action</c> asks them to do something, see
/// docs/reference/notifications.md#in-app-notifications.
/// </summary>
public static class NotificationKinds
{
    /// <summary>The notification is only for the reader to know.</summary>
    public const string Info = "info";

    /// <summary>The notification warns the reader.</summary>
    public const string Warning = "warning";

    /// <summary>The notification asks the reader to do something.</summary>
    public const string Action = "action";
}

/// <summary>
/// A timer: the process waits for <see cref="Wait"/> from the time the step runs, or until the time
/// <see cref="Until"/> gives, then goes on at <see cref="Next"/>. Exactly one of <see cref="Wait"/>
/// and <see cref="Until"/> is set.
/// </summary>
public sealed record TimerStepModel(string Name, TimeSpan? Wait, ExpressionModel? Until, string Next) : ProcessStepModel(Name);

/// <summary>
/// A <c>waitEvent</c> step: the process waits for one of the events in <see cref="Events"/>, each
/// of the declared name about the subject record and accepted by its <c>when</c> when that is set,
/// and goes on at the <c>Next</c> of the entry whose matching occurrence is the earliest. A step
/// written with one <c>event</c> has one entry. When <see cref="Timeout"/> is set and no entry
/// matches in time, it goes on at the timeout's step instead.
/// </summary>
public sealed record WaitEventStepModel(string Name, IReadOnlyList<WaitEventEntryModel> Events, WaitTimeoutModel? Timeout) : ProcessStepModel(Name);

/// <summary>
/// One entry of a <see cref="WaitEventStepModel"/>: the declared event name, the expression over its
/// payload that must hold, or null, and the step taken when this entry matches.
/// </summary>
public sealed record WaitEventEntryModel(string Event, ExpressionModel? When, string Next);

/// <summary>
/// The timeout of a <see cref="WaitEventStepModel"/>: how long the wait lasts, the duration's text as the process file writes it
/// (<see cref="AfterText"/>, such as <c>PT1H</c>) and the step taken when it runs out.
/// </summary>
public sealed record WaitTimeoutModel(TimeSpan After, string AfterText, string Next);

/// <summary>
/// An <c>updateRecord</c> operation step: it sets each field in
/// <see cref="Set"/> on the subject record through the record update rules, then moves to
/// <see cref="Next"/>.
/// </summary>
public sealed record OperationStepModel(string Name, string Operation, IReadOnlyList<RecordAssignmentModel> Set, string Next) : ProcessStepModel(Name);

/// <summary>
/// A field an <c>updateRecord</c> operation sets: the field's declared name, and the expression
/// over the subject record that gives its value, checked against the field's type.
/// </summary>
public sealed record RecordAssignmentModel(string Field, ExpressionModel Value);

/// <summary>
/// A <c>setVariables</c> operation step: it sets each variable in <see cref="Set"/>, in the order the
/// process declares the variables, then moves to <see cref="Next"/>, see <c>docs/reference/processes.md#variables</c>.
/// </summary>
public sealed record SetVariablesStepModel(string Name, IReadOnlyList<VariableAssignmentModel> Set, string Next) : ProcessStepModel(Name);

/// <summary>
/// A variable a <c>setVariables</c> step sets: the variable's declared name, and the expression that
/// gives its value, checked against the variable's type, see <c>docs/reference/processes.md#variables</c>.
/// </summary>
public sealed record VariableAssignmentModel(string Variable, ExpressionModel Value);

/// <summary>
/// A <c>createRecord</c> operation step: it creates a record of <see cref="Entity"/> through the
/// record create rules, as <c>system</c>, with the values <see cref="Set"/> gives, then moves to
/// <see cref="Next"/>. The expressions are over the process's subject or parameters.
/// </summary>
public sealed record CreateRecordStepModel(string Name, EntityReference Entity, IReadOnlyList<RecordAssignmentModel> Set, string Next) : ProcessStepModel(Name);

/// <summary>
/// A <c>callConnector</c> operation step: it calls <see cref="Operation"/> of
/// <see cref="Connector"/>, both by their declared names, with <see cref="Input"/>, writes
/// <see cref="Output"/> to the subject record, and moves to <see cref="Next"/> when the call
/// succeeds. <see cref="Retry"/> says how often and how soon a failed attempt is tried again.
/// </summary>
public sealed record CallConnectorStepModel(
    string Name,
    string Connector,
    string Operation,
    IReadOnlyList<ConnectorInputModel> Input,
    IReadOnlyList<ConnectorOutputModel> Output,
    RetryPolicyModel Retry,
    string Next) : ProcessStepModel(Name);

/// <summary>
/// An input a <c>callConnector</c> or package operation step sends: the input's declared name, and
/// the expression over the subject record that gives its value, checked against the input's type.
/// An <c>object</c> or <c>list</c> input has no <see cref="Value"/> and holds its nested inputs in
/// <see cref="Fields"/>, in the operation's declaration order. A list also names the child
/// collection of the subject in <see cref="From"/>, and its nested expressions run over a row of
/// that collection. The inputs of a step are in the operation's declaration order.
/// </summary>
public sealed record ConnectorInputModel(string Input, ExpressionModel? Value)
{
    /// <summary>The declared name of the child collection a list input maps from, or null.</summary>
    public string? From { get; init; }

    /// <summary>The nested inputs of an object or list input, or empty for an input with a <see cref="Value"/>.</summary>
    public IReadOnlyList<ConnectorInputModel> Fields { get; init; } = [];

    /// <summary>Whether the operation declares the input <c>required</c>, so staging fails the step when its value is null.</summary>
    public bool Required { get; init; }
}

/// <summary>
/// An output a <c>callConnector</c> or package operation step writes: the output's declared name
/// and the declared name of the subject field it is written to. The outputs of a step are in the
/// operation's declaration order.
/// </summary>
public sealed record ConnectorOutputModel(string Output, string Field);

/// <summary>
/// The retry policy of a <c>callConnector</c> or package operation step: <see cref="Attempts"/>
/// counts the first attempt, and <see cref="Backoff"/> is the delay before the second one.
/// </summary>
public sealed record RetryPolicyModel(int Attempts, TimeSpan Backoff);

/// <summary>
/// A package operation step: it runs <see cref="Operation"/> of <see cref="Package"/> at the
/// pinned <see cref="Version"/>, with <see cref="Input"/>, writes <see cref="Output"/> to the
/// subject record, and moves to <see cref="Next"/> when the run succeeds. <see cref="Package"/>
/// is the package id as the application lists it and <see cref="Operation"/> is the manifest's
/// declared name. <see cref="Retry"/> says how often and how soon a failed attempt is tried again.
/// <see cref="Idempotent"/>, <see cref="Timeout"/> and <see cref="Capabilities"/> come from the
/// manifest of that version. <see cref="Capabilities"/> names the <c>url</c> and <c>secret</c>
/// deployment bindings the operation declares. <see cref="CustomerHosted"/> is true when the package runs in a
/// customer-hosted runner, see <c>docs/reference/package-runners.md#customer-hosted-runners</c>.
/// </summary>
public sealed record PackageOperationStepModel(
    string Name,
    string Package,
    string Version,
    string Operation,
    IReadOnlyList<ConnectorInputModel> Input,
    IReadOnlyList<ConnectorOutputModel> Output,
    RetryPolicyModel Retry,
    bool Idempotent,
    TimeSpan Timeout,
    string Next,
    PackageCapabilities Capabilities,
    bool CustomerHosted = false) : ProcessStepModel(Name);

/// <summary>
/// A <c>raiseEvent</c> operation step: it raises <see cref="Event"/>, by its declared name, about
/// the subject record with the payload <see cref="Fields"/> gives, stores the occurrence, and moves
/// to <see cref="Next"/>.
/// </summary>
public sealed record RaiseEventStepModel(string Name, string Event, IReadOnlyList<EventPayloadModel> Fields, string Next) : ProcessStepModel(Name);

/// <summary>
/// A payload field a <c>raiseEvent</c> step or an endpoint gives: the field's declared name, and
/// the expression that gives its value, checked against the field's type. It is over the subject
/// record for a step, and over the input fields for an endpoint. The fields of a step or an
/// endpoint are in the event's declaration order.
/// </summary>
public sealed record EventPayloadModel(string Field, ExpressionModel Value);

/// <summary>
/// A <c>notify</c> operation step: it sends a notification to <see cref="Recipients"/> on each of
/// <see cref="Channels"/>, <c>inApp</c> or <c>email</c>, then moves to <see cref="Next"/>. The
/// notification's subject and body are the texts <see cref="Subject"/> and <see cref="Body"/> name, and
/// each <c>{name}</c> placeholder in them takes the value <see cref="Values"/> gives. The values are
/// in ordinal order of their names. <see cref="Open"/> is the page the notification opens, or null.
/// <see cref="Kind"/> is the kind of the notification, <c>info</c> when the step sets none.
/// </summary>
public sealed record NotifyStepModel(
    string Name,
    IReadOnlyList<NotifyRecipientModel> Recipients,
    IReadOnlyList<string> Channels,
    TextReference Subject,
    TextReference Body,
    IReadOnlyList<NotifyValueModel> Values,
    NotifyOpenModel? Open,
    string Next,
    string Kind = NotificationKinds.Info) : ProcessStepModel(Name), INotificationModel;

/// <summary>
/// A recipient of a <c>notify</c> step: exactly one of <see cref="User"/>, a <c>text</c> expression
/// over the subject record that gives a user id, <see cref="Role"/>, a role name, and
/// <see cref="Email"/>, a <c>text</c> expression over the subject record that gives an email address.
/// </summary>
public sealed record NotifyRecipientModel(ExpressionModel? User, string? Role, ExpressionModel? Email);

/// <summary>A placeholder value of a <c>notify</c> step: the placeholder's name, and the expression over the subject record that gives its value.</summary>
public sealed record NotifyValueModel(string Name, ExpressionModel Value);

/// <summary>
/// The page a <c>notify</c> step's notification opens, and the parameters it gives, each by the
/// declared name of the page's parameter. The parameters are in the page's declaration order.
/// </summary>
public sealed record NotifyOpenModel(PageReference Page, IReadOnlyList<NotifyParameterModel> Parameters);

/// <summary>A parameter a <c>notify</c> step gives the page it opens: the parameter's declared name, and the expression over the subject record that gives its value, checked against the parameter's type.</summary>
public sealed record NotifyParameterModel(string Parameter, ExpressionModel Value);

/// <summary>
/// A <c>subProcess</c> step: it starts the process <see cref="ProcessId"/>, named <see cref="Process"/>
/// by its declared name, and moves to <see cref="Next"/> when that process ends. <see cref="Subject"/>
/// gives the record the child runs for, a reference to the child's subject entity, or is null when
/// the child has no subject or runs for the parent's own record. <see cref="Parameters"/> are the
/// values of a child without a subject, in the child's declaration order.
/// </summary>
public sealed record SubProcessStepModel(
    string Name,
    Guid ProcessId,
    string Process,
    ExpressionModel? Subject,
    IReadOnlyList<SubProcessParameterModel> Parameters,
    string Next) : ProcessStepModel(Name);

/// <summary>
/// A parameter a <c>subProcess</c> step gives: the child's declared parameter name, and the
/// expression over the parent's scope that gives its value, checked against the parameter's type.
/// </summary>
public sealed record SubProcessParameterModel(string Parameter, ExpressionModel Value);

/// <summary>
/// A block of branches that run at once. <see cref="Completion"/> says when the step is complete, and the process goes on at
/// <see cref="Next"/>: see <c>docs/reference/process-blocks.md#parallel-step</c>.
/// </summary>
public sealed record ParallelStepModel(string Name, IReadOnlyList<ParallelBranchModel> Branches, ParallelCompletionModel Completion, string Next) : ProcessStepModel(Name)
{
    /// <summary>
    /// Whether the file names a <c>completion</c> rule. <see cref="Completion"/> holds <c>all</c> when it names none, and the instance detail
    /// shows <c>completion</c> as null for such a block, see <c>docs/reference/process-inspection.md#instance-detail</c>.
    /// </summary>
    public bool NamesCompletion { get; init; }
}

/// <summary>
/// A branch of a parallel step: its declared name, the condition that starts it or null when it always starts, the declared name of
/// its first step and its steps. The steps hold the transitions of the branch, which name only steps of the branch:
/// see <c>docs/reference/process-blocks.md#parallel-step</c>.
/// </summary>
public sealed record ParallelBranchModel(string Name, ExpressionModel? When, string Start, IReadOnlyList<ProcessStepModel> Steps)
{
    /// <summary>The label of the branch, or null when it has none.</summary>
    public TextReference? Label { get; init; }
}

/// <summary>
/// When a parallel step is complete: the rule (<c>all</c>, <c>any</c>, <c>count</c> or <c>condition</c>), the number of branches the rule
/// <c>count</c> needs and the condition the rule <c>condition</c> needs, each null when the rule does not use it:
/// see <c>docs/reference/process-blocks.md#parallel-step</c>.
/// </summary>
public sealed record ParallelCompletionModel(string Rule, int? Count, ExpressionModel? Condition);

/// <summary>
/// A repeat: its body, <see cref="Steps"/>, runs for each item, a number of times, while a condition holds or until one does, and the
/// process then goes on at <see cref="Next"/>: see <c>docs/reference/process-blocks.md#repeat-step</c>. <see cref="Kind"/> is
/// <c>forEach</c>, <c>times</c>, <c>while</c> or <c>until</c>, and the one matching property of <see cref="ForEachField"/> (the declared name of a
/// field of the subject entity), <see cref="ForEachDataSource"/>, <see cref="Times"/>, <see cref="While"/> and <see cref="Until"/> is set.
/// <see cref="Start"/> is the declared name of the body's first step, and the body's steps name only steps of the body.
/// </summary>
public sealed record RepeatStepModel(
    string Name,
    string Kind,
    string? ForEachField,
    DataSourceReference? ForEachDataSource,
    ExpressionModel? Times,
    ExpressionModel? While,
    ExpressionModel? Until,
    int? AtOnce,
    string Start,
    IReadOnlyList<ProcessStepModel> Steps,
    ExpressionModel? StopWhen,
    TimeSpan? WaitBetween,
    int? MaxPasses,
    TimeSpan? MaxTime,
    string Next) : ProcessStepModel(Name)
{
    /// <summary>The name the body reads its pass by: <c>&lt;as&gt;.number</c> and, for <c>forEach</c>, <c>&lt;as&gt;.item</c>. <c>pass</c> unless the step says otherwise. See <c>docs/reference/process-blocks.md#repeat-step</c>.</summary>
    public string As { get; init; } = "pass";

    /// <summary>What the repeat gathers from each pass, or null when it gathers nothing. See <c>docs/reference/process-blocks.md#repeat-step</c>.</summary>
    public RepeatGatherModel? Gather { get; init; }
}

/// <summary>
/// What a repeat gathers: the name of the list that receives one value from each pass and the expression of that value,
/// compiled in the scope of the repeat's body. See <c>docs/reference/process-blocks.md#repeat-step</c>.
/// </summary>
public sealed record RepeatGatherModel(string Into, ExpressionModel Value);

/// <summary>
/// An end step. An instance that reaches it is completed. <see cref="Skip"/> is true for an end step in a repeat body that ends its pass
/// and leaves the pass's item out of the gathered list: see <c>docs/reference/process-blocks.md#repeat-step</c>.
/// </summary>
public sealed record EndStepModel(string Name) : ProcessStepModel(Name)
{
    public bool Skip { get; init; }
}
