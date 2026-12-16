using System.Text.Json;
using Axis.Administration;
using Axis.Hosting.Problems;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.Server.CellApi;

/// <summary>
/// The routes of a tenant administrator's AI authoring switch on the tenant's own host, see
/// <c>docs/reference/user-administration.md#ai-authoring</c>. They check, in order, a session (<c>401</c>), the administrator
/// role (<c>403</c>) and a tenant with a directory row that is not a preview tenant (<c>404</c>), and for <c>PUT</c> then the body
/// (<c>400</c>). They read no quota.
/// <para>
/// <c>PUT</c> stores the switch and raises the tenant's version, so every host reads it at its next refresh, with a platform audit
/// record in the same transaction that names <c>aiAuthoring</c>. <c>GET</c> answers the stored switch, on by default. While it is
/// off, <c>studioAi</c> is false and a new authoring request is refused, see <c>AiReadiness.AiAuthoringOn</c>.
/// </para>
/// </summary>
internal static class TenantAiAuthoringEndpoints
{
    internal const string SetCommand = "tenant ai-authoring set";

    public static void MapTenantAiAuthoringEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/tenant/ai-authoring", ReadAsync);
        endpoints.MapPut("/api/tenant/ai-authoring", SetAsync);
    }

    private static async Task<IResult> ReadAsync(
        HttpContext httpContext,
        NpgsqlDataSource dataSource,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await TenantAdministratorCheck.OpenAsync(httpContext, NoSetting);
        if (opening is not { } open)
        {
            return refusal!;
        }

        await using var platform = CellEndpoints.Open(dataSource);
        var stored = await platform.Tenants.AsNoTracking()
            .Where(row => row.Id == open.TenantId && row.PreviewOf == null)
            .Select(row => new { row.AiAuthoring })
            .SingleOrDefaultAsync(cancellationToken);
        return stored is null
            ? NoSetting()
            : Results.Ok(new TenantAiAuthoringResponse(stored.AiAuthoring));
    }

    private static async Task<IResult> SetAsync(
        HttpContext httpContext,
        CellPlatformWriter writer,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await TenantAdministratorCheck.OpenAsync(httpContext, NoSetting);
        if (opening is not { } open)
        {
            return refusal!;
        }

        TenantAiAuthoringRequest? body = null;
        if (httpContext.Request.HasJsonContentType())
        {
            try
            {
                body = await httpContext.Request.ReadFromJsonAsync<TenantAiAuthoringRequest>(cancellationToken);
            }
            catch (JsonException)
            {
            }
        }

        if (body?.On is not { } on)
        {
            return ProblemAnswer.Of(ProblemTypes.InvalidRequest, "The request needs on: true or false.");
        }

        await using var platform = writer.Open();
        await using var transaction = await platform.Database.BeginTransactionAsync(cancellationToken);
        var row = await platform.Tenants.SingleOrDefaultAsync(tenant => tenant.Id == open.TenantId && tenant.PreviewOf == null, cancellationToken);
        if (row is null)
        {
            return NoSetting();
        }

        row.AiAuthoring = on;
        row.Version++;
        row.UpdatedAt = DateTimeOffset.UtcNow;
        row.UpdatedBy = TenantActorKinds.TenantAdministrator;
        await PlatformAuditRecords.WriteAsync(platform, SetCommand, open.TenantId, ["aiAuthoring"], open.CallerId, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.NoContent();
    }

    private static IResult NoSetting() =>
        ProblemAnswer.Of(ProblemTypes.NotFound, "This tenant has no AI authoring setting.");
}

/// <summary>The body of <c>PUT /api/tenant/ai-authoring</c>.</summary>
internal sealed record TenantAiAuthoringRequest(bool? On);

/// <summary>The answer of <c>GET /api/tenant/ai-authoring</c>.</summary>
internal sealed record TenantAiAuthoringResponse(bool On);
