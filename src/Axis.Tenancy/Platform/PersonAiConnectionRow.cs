namespace Axis.Tenancy.Platform;

/// <summary>
/// A row of <c>platform.person_ai_connections</c>: one AI connection of one person, see <c>docs/reference/storage.md#secrets-in-the-platform-database</c>.
/// <see cref="Name"/> keeps the case it was typed in and is unique for the person regardless of case. <see cref="SecretName"/> is a secret's name
/// in upper case, it need not name a secret that exists, and the row holds no secret value.
/// </summary>
public sealed class PersonAiConnectionRow
{
    public Guid Id { get; set; }

    public string TenantId { get; set; } = "";

    public string UserId { get; set; } = "";

    public string Name { get; set; } = "";

    /// <summary>One of the names of <see cref="AiProviders"/>.</summary>
    public string Provider { get; set; } = "";

    public string? Endpoint { get; set; }

    public string? SecretName { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }

    /// <summary>When the agent host last used the connection, or <see langword="null"/> when it never has.</summary>
    public DateTimeOffset? LastUsedAt { get; set; }
}
