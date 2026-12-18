using Axis.Configuration.Packages;
using Axis.Data.Records;
using Axis.Expressions.Sql;
using Axis.Presentation.Texts;
using Axis.Processes.Instances;
using Axis.Processes.Work;
using Axis.Tenancy;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Axis.Scenarios.Runner;

/// <summary>
/// Runs the due process step, process timer, process resume, connector call, package call and event delivery work items of the
/// scenario's tenant in-process, as the worker would, until none is due. The items run in the order
/// they were queued, so a clock that steps back during a run cannot reorder them. The handlers are the real
/// ones, with the scenario's placeholder bindings, so an <c>async</c> event trigger starts its process
/// here. The scenario's stubs take the place of the HTTP request of a connector call and of the
/// package operation. A call that no stub answers fails the scenario before it runs. After an action,
/// schedule triggers, fan-outs, task escalations and task deadlines stay queued, so none of them fires on the real clock.
/// A timer comes due by the scenario's <c>now</c> like every item, so after an action only a timer
/// whose time has already passed runs. <see cref="AdvanceAsync"/> runs them too, and the <c>task.escalate</c> and <c>task.deadline</c> items,
/// after the scenario's <c>now</c> moved, so a task is escalated and expires only when the scenario's time reaches the escalation or the deadline. The items run over
/// the scenario's connection string, so they read the scenario's <c>now</c> too, and a due time is
/// compared with it. Leases keep the database clock. <see cref="AdvanceAsync"/> also runs the <c>notification.email</c> items
/// with no mail host, so each stays queued and nothing is sent. The application clock queues an email item, so when the
/// scenario's <c>now</c> is before it, <see cref="AdvanceAsync"/> makes the email items due once, after the other work is done.
/// </summary>
internal sealed class ScenarioWork : IDisposable
{
    private static readonly TimeSpan _lease = TimeSpan.FromMinutes(5);

    private string _connectionString;
    private readonly int _limit;
    private readonly ScenarioStubs _stubs;
    private readonly WorkItemRunner _runner;
    private readonly WorkItemRunner _timeRunner;
    private readonly ConnectorClient _client;
    private readonly PackageHttpTransport _transport;

    public ScenarioWork(string connectionString, ILoggerFactory loggerFactory, int limit, PackageCatalog packages, ScenarioStubs stubs, SensitiveValues sensitive)
    {
        _connectionString = connectionString;
        _limit = limit;
        _stubs = stubs;
        var models = new ReleaseModelCache(packages);
        var bindings = new ScenarioBindings();
        var settings = new ConnectorCallSettings(false);
        _client = new ConnectorClient(stubs.HttpHandler);
        _transport = new PackageHttpTransport();
        var handler = new ProcessStepHandler(models, PathLimits.Default, null, sensitive, loggerFactory.CreateLogger<ProcessStepHandler>());
        var timerHandler = new ProcessTimerHandler(models, loggerFactory.CreateLogger<ProcessTimerHandler>());
        IExternalWorkItemHandler[] externalHandlers =
        [
            new ConnectorCallHandler(models, bindings, _client, new ScenarioTokens(), settings, sensitive, loggerFactory.CreateLogger<ConnectorCallHandler>()),
            new PackageCallHandler(models, packages, bindings, settings, _transport, sensitive, loggerFactory.CreateLogger<PackageCallHandler>(), stubs.CreateOperation),
            new EventDeliveryHandler(models, new DeliverySettings(5), loggerFactory.CreateLogger<EventDeliveryHandler>()),
        ];
        var resume = new ProcessResumeHandler(models, loggerFactory.CreateLogger<ProcessResumeHandler>());
        _runner = CreateRunner([handler, timerHandler, resume], externalHandlers, loggerFactory);
        _timeRunner = CreateRunner(
            [
                handler,
                timerHandler,
                resume,
                new TaskEscalationHandler(models, null, loggerFactory.CreateLogger<TaskEscalationHandler>()),
                new TaskDeadlineHandler(models, loggerFactory.CreateLogger<TaskDeadlineHandler>()),
            ],
            [
                .. externalHandlers,
                new TriggerScheduleHandler(models, loggerFactory.CreateLogger<TriggerScheduleHandler>()),
                new TriggerFanOutHandler(models, new DeliverySettings(5), sensitive, loggerFactory.CreateLogger<TriggerFanOutHandler>()),
                new NotificationEmailHandler(new EmailDefaults(null), null, new DeliverySettings(5), new EmailSecuritySettings(false), new EmbeddedTextResourceProvider(), loggerFactory.CreateLogger<NotificationEmailHandler>()),
            ],
            loggerFactory);
    }

    /// <summary>The work item kinds the runner of <see cref="AdvanceAsync"/> runs.</summary>
    internal IReadOnlyList<string> TimeKinds => _timeRunner.Kinds;

    private WorkItemRunner CreateRunner(IWorkItemHandler[] handlers, IExternalWorkItemHandler[] externalHandlers, ILoggerFactory loggerFactory) =>
        new(
            new ScenarioConnections(() => _connectionString),
            new TenantContextAccessor(),
            handlers,
            loggerFactory.CreateLogger<WorkItemRunner>(),
            externalHandlers)
        {
            InQueueOrder = true,
        };

    public void Dispose()
    {
        _client.Dispose();
        _transport.Dispose();
    }

    /// <summary>
    /// Runs the due items until none is due. A step queues its next item as due at once, so the
    /// loop ends when the process waits or ends.
    /// </summary>
    /// <exception cref="StepFailedException">More items than the limit ran, or a due call has no stub.</exception>
    public Task RunDueAsync(CancellationToken cancellationToken) => RunAsync(_runner, withEmails: false, cancellationToken);

    /// <summary>
    /// Moves the work to <paramref name="connectionString"/>, whose <c>axis.now</c> is the new time of
    /// the scenario. Then runs the due items until none is due, <c>trigger.schedule</c> and
    /// <c>trigger.fanOut</c> included. The limit counts the whole step.
    /// </summary>
    /// <exception cref="StepFailedException">More items than the limit ran, or a due call has no stub.</exception>
    public Task AdvanceAsync(string connectionString, CancellationToken cancellationToken)
    {
        _connectionString = connectionString;
        return RunAsync(_timeRunner, withEmails: true, cancellationToken);
    }

    private async Task RunAsync(WorkItemRunner runner, bool withEmails, CancellationToken cancellationToken)
    {
        var ran = 0;
        var emailsMadeDue = false;
        while (true)
        {
            await CheckStubsAsync(cancellationToken);
            if (await runner.RunNextAsync(ScenarioRunner.TenantId, _lease, cancellationToken))
            {
                if (++ran > _limit)
                {
                    throw new StepFailedException($"more than {_limit} work items ran after the step");
                }

                continue;
            }

            if (await MakeDueAsync(cancellationToken))
            {
                continue;
            }

            // The emails run once the other work is done, once for each advanceTime step. With no mail host a run makes the
            // email due again after a lease, and a second run would only repeat it.
            if (withEmails && !emailsMadeDue && await MakeEmailsDueAsync(cancellationToken))
            {
                emailsMadeDue = true;
                continue;
            }

            return;
        }
    }

    // A call with no stub is found before it runs, which is the one point where the process step and
    // the operation are both known. Running it would change the instance for a call nobody planned.
    private async Task CheckStubsAsync(CancellationToken cancellationToken)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        await using (var command = new NpgsqlCommand(
            $"""
            SELECT c.step, c.connector, c.operation
            FROM axis.process_work_items w
            JOIN axis.connector_calls c ON c.id = w.connector_call_id
            WHERE w.tenant_id = @tenant AND w.due_at <= {SqlTranslator.NowSql} AND c.state = 'pending'
            """,
            connection))
        {
            command.Parameters.AddWithValue("tenant", ScenarioRunner.TenantId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                if (!_stubs.HasConnector(reader.GetString(1), reader.GetString(2)))
                {
                    throw new StepFailedException(
                        $"the process step '{reader.GetString(0)}' calls the connector operation '{reader.GetString(1)}/{reader.GetString(2)}', but no stub answers it");
                }
            }
        }

        await using (var command = new NpgsqlCommand(
            $"""
            SELECT p.step, p.package, p.operation
            FROM axis.process_work_items w
            JOIN axis.package_calls p ON p.id = w.package_call_id
            WHERE w.tenant_id = @tenant AND w.due_at <= {SqlTranslator.NowSql} AND p.state = 'pending'
            """,
            connection))
        {
            command.Parameters.AddWithValue("tenant", ScenarioRunner.TenantId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                if (!_stubs.HasPackage(reader.GetString(1), reader.GetString(2)))
                {
                    throw new StepFailedException(
                        $"the process step '{reader.GetString(0)}' calls the package operation '{reader.GetString(1)}/{reader.GetString(2)}', but no stub answers it");
                }
            }
        }
    }

    // The application clock queued an item, and the scenario's time decides when it is due. When the
    // two differ slightly, a waiting item is made due at once, so a step is never skipped. A schedule
    // item is not among the kinds, so it waits for its occurrence. A timer is not either: its due time
    // comes from the scenario's clock and is the point of the timer, so it waits until the clock reaches it.
    private async Task<bool> MakeDueAsync(CancellationToken cancellationToken)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var command = new NpgsqlCommand(
            $"UPDATE axis.process_work_items SET due_at = {SqlTranslator.NowSql} WHERE tenant_id = @tenant AND kind = ANY(@kinds) AND due_at > {SqlTranslator.NowSql}",
            connection);
        command.Parameters.AddWithValue("tenant", ScenarioRunner.TenantId);
        command.Parameters.AddWithValue(
            "kinds",
            new[]
            {
                ProcessStarts.StepWorkItemKind,
                ProcessStarts.ProcessResumeWorkItemKind,
                ProcessStarts.ConnectorCallWorkItemKind,
                ProcessStarts.PackageCallWorkItemKind,
                ProcessStarts.EventDeliverWorkItemKind,
            });
        return await command.ExecuteNonQueryAsync(cancellationToken) > 0;
    }

    // The application clock queued an email item, so the scenario's time may be before it. An advanceTime step runs
    // the items of the emails it finds, as the point of the step is that the email is tried.
    private async Task<bool> MakeEmailsDueAsync(CancellationToken cancellationToken)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var command = new NpgsqlCommand(
            $"UPDATE axis.process_work_items SET due_at = {SqlTranslator.NowSql} WHERE tenant_id = @tenant AND kind = @kind AND due_at > {SqlTranslator.NowSql}",
            connection);
        command.Parameters.AddWithValue("tenant", ScenarioRunner.TenantId);
        command.Parameters.AddWithValue("kind", ProcessStarts.NotificationEmailWorkItemKind);
        return await command.ExecuteNonQueryAsync(cancellationToken) > 0;
    }

    private sealed class ScenarioConnections(Func<string> connectionString) : ITenantConnectionFactory
    {
        public async ValueTask<NpgsqlConnection> OpenConnectionAsync(CancellationToken cancellationToken = default)
        {
            var connection = new NpgsqlConnection(connectionString());
            await connection.OpenAsync(cancellationToken);
            return connection;
        }
    }
}
