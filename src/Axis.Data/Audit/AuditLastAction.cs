namespace Axis.Data.Audit;

/// <summary>The time and actor of the newest administrator action on one person, see <see cref="AuditRecords.FindLastUserActionsAsync"/>.</summary>
public sealed record AuditLastAction(DateTimeOffset OccurredAt, string Actor);
