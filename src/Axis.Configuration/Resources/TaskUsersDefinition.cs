namespace Axis.Configuration.Resources;

/// <summary>
/// The several people a task step gives its task to, as written: <see cref="From"/> names a child
/// collection or <c>references</c> field of the subject, and <see cref="User"/> is a <c>text</c> expression over
/// one item of it that gives a user id. See <c>docs/reference/processes.md#steps</c>.
/// </summary>
public sealed record TaskUsersDefinition
{
    public required string From { get; init; }

    public required string User { get; init; }
}
