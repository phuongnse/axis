namespace Axis.Configuration.Storage;

/// <summary>
/// A change that an author describes in words, stored by the server and worked on by the agent host. The server
/// inserts a row in the <c>planning</c> state and changes its state when the author approves, changes the plan or
/// drops it. The publisher moves a <c>ready</c> row to <c>accepted</c> when the accept of its draft succeeds. The agent host
/// changes everything else.
/// </summary>
public sealed class AuthoringRequest
{
    /// <summary>Every state of a request, in the order a request goes through them, see <c>docs/reference/authoring-requests.md#states</c>.</summary>
    public static readonly IReadOnlyList<string> States =
        ["blocked", "planning", "awaitingApproval", "working", "checking", "reviewing", "fixing", "ready", "accepted", "noChange", "dropped", "failed"];

    /// <summary>The <see cref="Client"/> of a request made in Studio.</summary>
    public const string StudioClient = "studio";

    public required Guid Id { get; init; }

    /// <summary>The <c>id</c> of the application manifest.</summary>
    public required Guid ApplicationId { get; init; }

    /// <summary>The user id of the author who sent the request.</summary>
    public required string Author { get; init; }

    public required string Text { get; init; }

    /// <summary>The client that made the request: <c>studio</c>, or an outside app's client id, see <c>docs/reference/authoring-request-storage.md</c>.</summary>
    public string Client { get; init; } = StudioClient;

    /// <summary>The outside app's registered name, or null for Studio.</summary>
    public string? ClientName { get; init; }

    /// <summary>The model binding the request uses, or null until one is chosen.</summary>
    public string? Binding { get; init; }

    /// <summary><c>blocked</c>, <c>planning</c>, <c>awaitingApproval</c>, <c>working</c>, <c>checking</c>, <c>reviewing</c>, <c>fixing</c>, <c>ready</c>, <c>accepted</c>, <c>noChange</c>, <c>dropped</c> or <c>failed</c>.</summary>
    public required string State { get; init; }

    public Guid? DraftId { get; init; }

    /// <summary>The plan as JSON of the plan's shape, see <c>docs/reference/authoring-requests.md#states</c>, or null until AI has proposed one.</summary>
    public string? Plan { get; init; }

    /// <summary>The title AI gave the request with its plan, at most 80 characters, or null until AI has proposed a plan.</summary>
    public string? Title { get; init; }

    /// <summary>
    /// The manifest name of the request's application, set when the request is sent, or null for an older request that no accept publish request could name. A notice of
    /// the request names the application with it, see <c>docs/reference/authoring-request-storage.md#authoring-requests</c>.
    /// </summary>
    public string? ApplicationName { get; init; }

    public int Round { get; init; }

    public long Tokens { get; init; }

    public bool AutoAccept { get; init; }

    public DateTimeOffset SentAt { get; init; }

    public DateTimeOffset? ApprovedAt { get; init; }

    public DateTimeOffset? FinishedAt { get; init; }

    public string? ClaimedBy { get; init; }

    public DateTimeOffset? ClaimedUntil { get; init; }

    /// <summary>The agent host's refresh token for the author, encrypted with the tenant data key, or null when none is stored.</summary>
    public byte[]? RefreshToken { get; init; }

    /// <summary>The engine state document as JSON, or null until one is stored, see <c>docs/reference/authoring-request-engine.md#the-state-document</c>.</summary>
    public string? EngineState { get; init; }

    /// <summary>The revision of <see cref="EngineState"/>: 0 until a document is stored, then raised by one with each write.</summary>
    public long EngineRevision { get; init; }

    /// <summary>
    /// The split request this request is a part of, or null for a request that is no part. The approve route sets it when it creates the parts of a split plan, and the
    /// part is deleted with its split request, see <c>docs/reference/authoring-request-storage.md#authoring-requests</c>.
    /// </summary>
    public Guid? PartOf { get; init; }

    /// <summary>The part's 1-based place in its split request's plan, or null for a request that is no part.</summary>
    public int? PartNumber { get; init; }
}
