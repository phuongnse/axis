using Axis.Tenancy;
using Axis.Tenancy.Platform;

namespace Axis.Agent.Models;

/// <summary>
/// Hands out the adapter of a binding for a tenant. A request runs on its author's own key through <see cref="ForAuthor"/>, or on a binding that needs no key
/// through <see cref="ForBinding"/>, see <c>docs/reference/model-bindings.md#a-persons-own-key</c>. A tenant holds no model key, so no tenant key is read.
/// With a <see cref="TenantUsageStore"/>, which is there under <c>Tenancy:Source=directory</c>, every adapter it hands out adds the tokens of each
/// call to the tenant's usage by binding and model, see <c>docs/reference/tenant-quotas.md#usage</c>.
/// </summary>
public sealed class TenantModelAdapters(
    ModelAdapters adapters,
    AiSettings ai,
    ILogger<TenantModelAdapters> logger,
    TimeProvider time,
    TenantUsageStore? usage = null)
{
    /// <summary>
    /// The adapter of the binding on the author's AI connection, see <c>docs/reference/model-bindings.md#a-persons-own-key</c>: the connection gives the kind, the endpoint and the key,
    /// the binding the model and the output limit. The installation's key is never read.
    /// </summary>
    /// <exception cref="InvalidOperationException">No binding has this name. The message names the setting and never the name or the key.</exception>
    internal IModelAdapter ForAuthor(string tenantId, string bindingName, AuthorKey key)
    {
        ArgumentException.ThrowIfNullOrEmpty(tenantId);
        ArgumentException.ThrowIfNullOrEmpty(bindingName);
        ArgumentNullException.ThrowIfNull(key);

        return Recording(adapters.ForConnection(bindingName, key.Kind, key.Endpoint, key.Key), tenantId, bindingName);
    }

    /// <summary>The adapter of a binding that needs no key, as configured, see <c>docs/reference/model-bindings.md#a-persons-own-key</c>.</summary>
    /// <exception cref="InvalidOperationException">No binding has this name. The message names the setting and never the name.</exception>
    public IModelAdapter ForBinding(string tenantId, string bindingName)
    {
        ArgumentException.ThrowIfNullOrEmpty(tenantId);
        ArgumentException.ThrowIfNullOrEmpty(bindingName);

        return Recording(adapters.For(bindingName), tenantId, bindingName);
    }

    // The binding gives the canonical name and the model of the usage row. A scripted adapter answers for a name that no binding has, and records nothing.
    private IModelAdapter Recording(IModelAdapter adapter, string tenantId, string bindingName) =>
        usage is not null && ai.Bindings.TryGetValue(bindingName, out var binding)
            ? new UsageRecordingModelAdapter(adapter, tenantId, binding.Name, binding.Model, usage, time, logger)
            : adapter;
}
