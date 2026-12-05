namespace Axis.Tenancy.Platform;

/// <summary>
/// A row of <c>platform.person_secret_keys</c>: the data key of one person secret. <see cref="Key"/> holds the base64 text of 32 random
/// bytes encrypted by <see cref="TenantSecretCipher"/> with the field <see cref="TenantSecretFields.PersonSecretKey"/> and the id of the
/// owning tenant, never the plain key. Deleting the row destroys the key for good.
/// </summary>
public sealed class PersonSecretKeyRow
{
    public Guid Id { get; set; }

    public byte[] Key { get; set; } = [];
}
