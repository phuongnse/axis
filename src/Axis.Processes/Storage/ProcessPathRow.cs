namespace Axis.Processes.Storage;

/// <summary>
/// A row of <c>axis.process_paths</c>: one path that a <c>parallel</c> or <c>repeat</c> step started. The
/// instance is the root path and has no row, see <c>docs/reference/process-tables.md#paths</c>.
/// </summary>
public sealed class ProcessPathRow
{
    /// <summary>A version 7 UUID.</summary>
    public required Guid Id { get; init; }

    public required Guid ProcessInstanceId { get; init; }

    /// <summary>The path that waits on the block that started this one, or <see langword="null"/> when that path is the root path.</summary>
    public Guid? ParentPathId { get; init; }

    /// <summary>The declared name of the <c>parallel</c> or <c>repeat</c> step that started the path.</summary>
    public required string Block { get; init; }

    /// <summary>The name of the branch, or <see langword="null"/> for a pass.</summary>
    public string? Branch { get; init; }

    /// <summary>The number of the pass, counted from 1, or <see langword="null"/> for a branch.</summary>
    public int? Pass { get; init; }

    /// <summary>The item of the pass as JSON text, or <see langword="null"/> for a branch and for a pass without an item.</summary>
    public string? Item { get; init; }

    /// <summary><c>running</c>, <c>waiting</c>, <c>completed</c>, <c>failed</c> or <c>cancelled</c>.</summary>
    public required string State { get; init; }

    /// <summary>The declared name of the step the path runs next, or <see langword="null"/> for a pass that waits for its turn and for a path that has ended.</summary>
    public string? Step { get; init; }

    /// <summary>The path's revision. It starts at 1 and goes up each time the path changes.</summary>
    public required long Revision { get; init; }

    /// <summary>The value the pass gives to the repeat's <c>gather</c> as JSON text, or <see langword="null"/> until the pass ends.</summary>
    public string? Gathered { get; init; }

    public DateTimeOffset CreatedAt { get; init; }

    /// <summary>When the path became <c>completed</c>, <c>failed</c> or <c>cancelled</c>, or <see langword="null"/> before.</summary>
    public DateTimeOffset? EndedAt { get; init; }
}
