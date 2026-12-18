namespace Axis.Configuration.Resources;

/// <summary>
/// One entry of a <c>waitEvent</c> step's <c>events</c>: an event the step waits for, the optional
/// expression over its payload that must hold, and the step the wait goes on at when it is the
/// first match. See <c>docs/reference/process-flow.md#wait-for-event-step</c>.
/// </summary>
public sealed record WaitEventEntryDefinition
{
    /// <summary>The name of the event about the subject record that this entry waits for.</summary>
    public required string Event { get; init; }

    /// <summary>The expression of type <c>boolean</c> over the event's payload, or null when any such event matches.</summary>
    public string? When { get; init; }

    /// <summary>The step the wait goes on at when this entry matches first.</summary>
    public required string Next { get; init; }
}
