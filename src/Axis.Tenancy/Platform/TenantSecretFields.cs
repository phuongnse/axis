using System.Globalization;

namespace Axis.Tenancy.Platform;

/// <summary>
/// The field names that <see cref="TenantSecretCipher"/> binds into an encrypted value. They are part of the stored
/// format, so a name never changes.
/// </summary>
public static class TenantSecretFields
{
    public const string RuntimePassword = "runtime_password";

    public const string SchemaPassword = "schema_password";

    public const string OidcClientSecret = "oidc_client_secret";

    /// <summary>The field of a client key for <c>private_key_jwt</c>. The current and the previous key share it.</summary>
    public const string OidcClientKey = "oidc_client_key";

    /// <summary>The field of a tenant's own SMTP password.</summary>
    public const string SmtpPassword = "smtp_password";

    /// <summary>The field of a tenant's own model key.</summary>
    public const string ModelKey = "model_key";

    /// <summary>The field of the secret of the tenant realm's client that activation uses to change providers and clients.</summary>
    public const string RealmActivationClientSecret = "realm_activation_client_secret";

    /// <summary>The field of the secret of the tenant realm's client that the users page uses to change users.</summary>
    public const string RealmUsersClientSecret = "realm_users_client_secret";

    /// <summary>The field of the secret of the tenant realm's client that the agent host exchanges an author's token with.</summary>
    public const string RealmAgentClientSecret = "realm_agent_client_secret";

    /// <summary>
    /// The field of a tenant's backup key in a cell. Unlike every other field, the value is wrapped by the cell's backup key
    /// (<c>Cell:BackupKeyFile</c>), not the installation key.
    /// </summary>
    public const string BackupKey = "backup_key";

    /// <summary>
    /// The field of a key that the key service wraps, bound with an empty tenant id. The purpose is <c>installation-key</c> or
    /// <c>agent-host-key</c>, so a key wrapped for one purpose does not unwrap for the other.
    /// </summary>
    public static string WrappedKey(string purpose)
    {
        ArgumentException.ThrowIfNullOrEmpty(purpose);
        return "wrapped_key:" + purpose;
    }

    /// <summary>The field of a data protection key. It is bound with an empty tenant id.</summary>
    public static string DataProtectionKey(Guid id) => "data_protection_key:" + id.ToString("D");

    /// <summary>
    /// The field of a person secret's data key, <c>person_secret_key:&lt;id&gt;</c>. It is part of the stored format, so a name never
    /// changes. It is bound with the id of the tenant that owns the secret.
    /// </summary>
    public static string PersonSecretKey(Guid id) => "person_secret_key:" + id.ToString("D");

    /// <summary>
    /// The field of a person secret's sealed value, <c>&lt;userId&gt;\0&lt;NAME&gt;</c> with the name in upper case. With the tenant id that
    /// the cipher binds first, the associated data is <c>tenantId\0userId\0NAME</c>. It is part of the stored format.
    /// </summary>
    public static string PersonSecretValue(string userId, string name)
    {
        ArgumentException.ThrowIfNullOrEmpty(userId);
        ArgumentException.ThrowIfNullOrEmpty(name);
        return userId + "\0" + name;
    }

    /// <summary>The field of a tenant data key. It is part of the stored format, so the number is in the name.</summary>
    public static string DataKey(int number) => "data_key:" + number.ToString(CultureInfo.InvariantCulture);

    /// <summary>The field of a tenant lookup key. It is part of the stored format, so the number is in the name.</summary>
    public static string LookupKey(int number) => "lookup_key:" + number.ToString(CultureInfo.InvariantCulture);

    /// <summary>The field of a <c>secret</c> binding. The name is lower case, because binding names ignore letter case.</summary>
    public static string Binding(string name)
    {
        ArgumentException.ThrowIfNullOrEmpty(name);
        return "binding:" + name.ToLowerInvariant();
    }
}
