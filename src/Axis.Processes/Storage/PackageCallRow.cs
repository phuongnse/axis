namespace Axis.Processes.Storage;

/// <summary>
/// A row of <c>axis.package_calls</c>: one package operation call that a process step staged. Its
/// id is the call's operation identity. Times use the database clock. It keeps the values its operation returned, as <see cref="Returned"/> says.
/// </summary>
public sealed class PackageCallRow
{
    /// <summary>The call's operation identity, a version 7 UUID.</summary>
    public required Guid Id { get; init; }

    public required Guid ProcessInstanceId { get; init; }

    /// <summary>The declared name of the package operation step.</summary>
    public required string Step { get; init; }

    /// <summary>The path the row belongs to, or <see langword="null"/> for the root path, see <c>docs/reference/process-tables.md#paths</c>. Nothing writes it yet.</summary>
    public Guid? PathId { get; init; }

    /// <summary>The <c>pass</c> of that path, or <see langword="null"/> when the path is not a pass, see <c>docs/reference/process-tables.md#paths</c>. Nothing writes it yet.</summary>
    public int? Pass { get; init; }

    /// <summary>
    /// The instance revision the step ran at, which matches the step's history row for that run. A
    /// step stages one call per pass of a loop, and this tells the passes apart. A retry restage sets it to
    /// the revision of the new run.
    /// </summary>
    public required long StagedRevision { get; init; }

    /// <summary>The release the instance is pinned to.</summary>
    public required Guid ReleaseId { get; init; }

    /// <summary>The package id.</summary>
    public required string Package { get; init; }

    /// <summary>The package version the release pins.</summary>
    public required string Version { get; init; }

    /// <summary>The operation's declared name.</summary>
    public required string Operation { get; init; }

    /// <summary><c>pending</c>, <c>sending</c>, <c>unknown</c>, <c>succeeded</c> or <c>failed</c>.</summary>
    public required string State { get; init; }

    /// <summary>The attempts made so far, the first one included.</summary>
    public required int Attempts { get; init; }

    /// <summary>
    /// The attempts the step's retry policy allows, copied when the call is staged. A worker that
    /// lacks the pinned package version cannot read the policy from the release, so the call keeps it.
    /// </summary>
    public required int RetryAttempts { get; init; }

    /// <summary>The wait before the second attempt, from the step's retry policy.</summary>
    public required TimeSpan RetryBackoff { get; init; }

    /// <summary>
    /// Whether the operation is <c>idempotent</c>, copied when the call is staged. An unknown
    /// outcome is retried only then.
    /// </summary>
    public required bool Idempotent { get; init; }

    /// <summary>
    /// The evaluated input as JSON text, or <see langword="null"/> once the call settled. It is
    /// never copied to history, audit records or logs.
    /// </summary>
    public string? Input { get; init; }

    /// <summary>
    /// The values the operation returned, as a JSON object keyed by the operation's declared output
    /// names, kept after the call succeeds. It is never copied to history, audit records or logs, and
    /// the inspection API hides it as it hides the call's input. <see langword="null"/> before the call succeeds.
    /// </summary>
    public string? Returned { get; init; }

    /// <summary>The error of the last attempt. It holds no value of the input and no exception message.</summary>
    public string? LastError { get; init; }

    public DateTimeOffset CreatedAt { get; init; }

    /// <summary>When the call became <c>succeeded</c> or <c>failed</c>, or <see langword="null"/> before.</summary>
    public DateTimeOffset? SettledAt { get; init; }

    /// <summary>
    /// The customer-hosted runner that holds the lease, or <see langword="null"/> when no runner took the call. It has no foreign
    /// key, because <c>axis.package_runners</c> belongs to another context.
    /// </summary>
    public Guid? RunnerId { get; init; }

    /// <summary>The lease of the current attempt, a version 7 UUID, or <see langword="null"/> when no runner took the call.</summary>
    public Guid? LeaseId { get; init; }

    /// <summary>When the lease ends, by the database clock, or <see langword="null"/> when no runner took the call.</summary>
    public DateTimeOffset? LeaseUntil { get; init; }
}
