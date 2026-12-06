namespace Axis.Tenancy.Platform;

/// <summary>
/// A row of <c>platform.person_secrets</c>: one secret of one person, see <c>docs/reference/storage.md#secrets-in-the-platform-database</c>.
/// <see cref="Name"/> is in upper case. <see cref="SealedValue"/> is the browser's HPKE value under the secret's own data key,
/// <see cref="DataKeyId"/>, with <see cref="TenantSecretCipher.EncryptBytes"/> and the field <see cref="TenantSecretFields.PersonSecretValue"/>,
/// never a plain value.
/// </summary>
public sealed class PersonSecretRow
{
    public string TenantId { get; set; } = "";

    public string UserId { get; set; } = "";

    public string Name { get; set; } = "";

    public byte[] SealedValue { get; set; } = [];

    public Guid DataKeyId { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }

    /// <summary>When the agent host last opened the secret, or <see langword="null"/> when it never has.</summary>
    public DateTimeOffset? LastUsedAt { get; set; }
}
