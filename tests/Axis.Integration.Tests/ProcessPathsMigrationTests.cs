using Axis.Configuration.Tests;
using Axis.Processes.Instances;
using Axis.Processes.Storage;
using Axis.Processes.Work;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// Upgrading a tenant database that holds running work to the migration that adds the paths of an instance
/// changes nothing for that work: it runs to its end, and no row it writes names a path, see
/// <c>docs/reference/process-tables.md#paths</c>.
/// </summary>
public sealed class ProcessPathsMigrationTests(ConnectorCallFixture fixture) : IClassFixture<ConnectorCallFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Migrating_a_database_with_an_open_task_and_a_staged_call_lets_both_instances_run_to_completion_with_no_path_on_any_row()
    {
        var tenant = fixture.Tenant("a");

        // One instance waits on a connector call and another on a task, both on the current schema.
        var (_, callInstance) = await fixture.StageAsync("a", CancellationToken, "Order");
        var manager = await tenant.InsertDepartmentAsync("bob");
        var subject = await tenant.InsertRequestAsync(500m, 1, manager);
        var taskInstance = await tenant.StartAsync("Approve", subject, tenant.FirstReleaseId);
        Assert.True(await tenant.RunNextStepAsync(CancellationToken));
        Assert.Equal(ProcessStarts.Waiting, (await tenant.InstanceAsync(taskInstance)).State);
        Assert.Equal("open", Assert.Single(await tenant.TasksAsync(taskInstance)).State);
        Assert.Equal(1L, await PathColumnCountAsync(tenant, "connector_calls"));

        // Roll the database back to the migration before the paths, so it has the old schema and the running work.
        await using (var context = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(tenant.ConnectionString).Options))
        {
            var migrations = context.Database.GetMigrations().Order(StringComparer.Ordinal).ToArray();
            var paths = Array.FindIndex(migrations, migration => migration.EndsWith("_AddProcessPaths", StringComparison.Ordinal));
            Assert.True(paths > 0, "The processes context has no migration before AddProcessPaths.");
            await context.GetService<IMigrator>().MigrateAsync(migrations[paths - 1], CancellationToken);
            Assert.Equal(0L, await PathColumnCountAsync(tenant, "connector_calls"));
            Assert.Equal(0L, await tenant.CountAsync("SELECT count(*) FROM pg_tables WHERE schemaname = 'axis' AND tablename = 'process_paths'"));

            await context.Database.MigrateAsync(CancellationToken);
        }

        // The migration creates a table the runtime role has no right to yet, as a server's grant step gives it.
        await PostgreSqlServer.GrantRuntimeRoleAsync(tenant.ConnectionString, CancellationToken);
        NpgsqlConnection.ClearAllPools();
        Assert.Equal(1L, await PathColumnCountAsync(tenant, "connector_calls"));
        await AssertNoPathAsync(tenant, callInstance, taskInstance);

        // The call and the task finish as they would have without the migration.
        Assert.Equal(WorkItemOutcome.Completed, await fixture.RunCallAsync("a", CancellationToken));
        Assert.Equal(WorkItemOutcome.Completed, await fixture.RunStepAsync("a", CancellationToken));
        await tenant.CompleteTaskAsync(taskInstance, "approve", "done", "bob", CancellationToken);
        await tenant.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Completed, (await tenant.InstanceAsync(callInstance)).State);
        Assert.Equal(ProcessStarts.Completed, (await tenant.InstanceAsync(taskInstance)).State);
        Assert.Equal(ConnectorCalls.Succeeded, await tenant.ScalarAsync("SELECT state FROM axis.connector_calls WHERE process_instance_id = @id", ("id", callInstance)));
        await AssertNoPathAsync(tenant, callInstance, taskInstance);
    }

    private static async Task<long> PathColumnCountAsync(ProcessStepFixture tenant, string table) =>
        await tenant.CountAsync(
            "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'axis' AND table_name = @table AND column_name = 'path_id'",
            ("table", table));

    /// <summary>
    /// Checks that the rows of the two instances in every table that names a path have a null <c>path_id</c> and,
    /// where the table has one, a null <c>pass</c>, and that the history, the task and the call rows exist.
    /// </summary>
    private static async Task AssertNoPathAsync(ProcessStepFixture tenant, params Guid[] instances)
    {
        foreach (var (table, pass) in new[]
        {
            ("process_step_history", "pass IS NOT NULL OR "),
            ("process_tasks", "pass IS NOT NULL OR "),
            ("connector_calls", "pass IS NOT NULL OR "),
            ("package_calls", "pass IS NOT NULL OR "),
            ("process_work_items", string.Empty),
        })
        {
            var named = await tenant.CountAsync(
                $"SELECT count(*) FROM axis.{table} WHERE ({pass}path_id IS NOT NULL) AND process_instance_id = ANY(@instances)",
                ("instances", instances));
            Assert.Equal(0L, named);
        }

        foreach (var table in new[] { "process_step_history", "process_tasks", "connector_calls" })
        {
            Assert.True(
                await tenant.CountAsync($"SELECT count(*) FROM axis.{table} WHERE process_instance_id = ANY(@instances)", ("instances", instances)) > 0,
                $"The instances wrote no row to {table}.");
        }
    }
}
