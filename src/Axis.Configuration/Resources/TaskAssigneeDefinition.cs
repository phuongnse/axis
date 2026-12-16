namespace Axis.Configuration.Resources;

/// <summary>
/// The assignee of a task step as written: a <c>text</c> expression over the subject record that
/// gives a user id, a role name, or <see cref="Users"/>, several people. Whether exactly one is set is
/// checked by <see cref="Compilation.ApplicationCompiler"/>. See <c>docs/reference/processes.md#steps</c>.
/// </summary>
public sealed record TaskAssigneeDefinition
{
    public string? User { get; init; }

    public string? Role { get; init; }

    /// <summary>The several people a task step gives its task to, or null. An escalation's <c>reassign</c> never has it.</summary>
    public TaskUsersDefinition? Users { get; init; }
}
