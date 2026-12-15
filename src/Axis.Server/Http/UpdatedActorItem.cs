namespace Axis.Server.Http;

/// <summary>
/// Updated by of a table row, see <c>docs/reference/tables.md#tables</c>: the actor's id and the profile's display name.
/// <c>Name</c> is <c>null</c> when the actor has no profile, such as the <c>tenant create</c> command.
/// </summary>
internal sealed record UpdatedActorItem(string Id, string? Name);
