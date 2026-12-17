using Axis.Configuration.Model;
using Axis.Processes.Instances;
using Axis.Processes.Storage;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// Upgrading a tenant database that holds a parent waiting on a sub-process step of the root path to the migration that adds
/// <c>parent_path_id</c> leaves the column null on the parent and the child, and the child's end still resumes the parent, see
/// <c>docs/reference/process-tables.md#process-instances</c>.
/// </summary>
public sealed class ProcessParentPathMigrationTests(ProcessStepFixture fixture) : IClassFixture<ProcessStepFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Migrating_a_database_with_a_root_path_sub_process_waiting_leaves_parent_path_id_null_and_the_childs_end_resumes_the_parent()
    {
        var (release, model) = await fixture.ActivateCopyWithFilesAsync(
            ("processes/parentpath-parent.json", """
                {
                  "id": "e1b0a0fc-f518-46b4-a0ae-b025c396bd01",
                  "kind": "process",
                  "title": { "textKey": "processes.submit.title" },
                  "name": "ParentPathParent",
                  "formatVersion": 1,
                  "entity": "Request",
                  "start": "fulfil",
                  "steps": [
                    { "name": "fulfil", "type": "subProcess", "process": "ParentPathChild", "next": "close" },
                    { "name": "close", "type": "end" }
                  ]
                }
                """),
            ("processes/parentpath-child.json", """
                {
                  "id": "e1b0a0fc-f518-46b4-a0ae-b025c396bd02",
                  "kind": "process",
                  "title": { "textKey": "processes.approve.title" },
                  "name": "ParentPathChild",
                  "formatVersion": 1,
                  "entity": "Request",
                  "start": "approve",
                  "steps": [
                    {
                      "name": "approve",
                      "type": "task",
                      "label": { "textKey": "request.approve" },
                      "assignee": { "user": "'maria'" },
                      "form": "RequestReview",
                      "outcomes": [{ "name": "approve", "label": { "textKey": "task.approve" }, "next": "done" }]
                    },
                    { "name": "done", "type": "end" }
                  ]
                }
                """));
        var request = await fixture.InsertRequestAsync(500m, 1);
        var parentId = await fixture.StartAsync("ParentPathParent", request, release, model);
        await fixture.RunUntilIdleAsync(CancellationToken);
        Assert.True(model.TryGetProcess("ParentPathChild", out var childProcess));
        var childId = (Guid)(await fixture.ScalarAsync("SELECT id FROM axis.process_instances WHERE process_id = @process", ("process", childProcess.Id)))!;
        Assert.Equal(ProcessStarts.Waiting, (await fixture.InstanceAsync(parentId)).State);
        Assert.Equal(ProcessStarts.Waiting, (await fixture.InstanceAsync(childId)).State);
        Assert.Equal(1L, await ColumnCountAsync());

        // Roll the database back to the migration before the column, so it has the old schema and the waiting parent.
        await using (var context = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(fixture.ConnectionString).Options))
        {
            var migrations = context.Database.GetMigrations().Order(StringComparer.Ordinal).ToArray();
            var added = Array.FindIndex(migrations, migration => migration.EndsWith("_AddInstanceParentPath", StringComparison.Ordinal));
            Assert.True(added > 0, "The processes context has no migration before AddInstanceParentPath.");
            await context.GetService<IMigrator>().MigrateAsync(migrations[added - 1], CancellationToken);
            Assert.Equal(0L, await ColumnCountAsync());

            await context.Database.MigrateAsync(CancellationToken);
        }

        // The migration changes a table the runtime role already has rights to, and the grant step is repeated as a server's is.
        await PostgreSqlServer.GrantRuntimeRoleAsync(fixture.ConnectionString, CancellationToken);
        NpgsqlConnection.ClearAllPools();
        Assert.Equal(1L, await ColumnCountAsync());
        Assert.Equal(
            2L,
            await fixture.CountAsync(
                "SELECT count(*) FROM axis.process_instances WHERE id = ANY(@ids) AND parent_path_id IS NULL",
                ("ids", new[] { parentId, childId })));

        // The child finishes as it would have without the migration, and its end resumes the parent on the root path.
        var task = Assert.Single(await fixture.TasksAsync(childId)).Id;
        await fixture.AnswerAndCommitAsync(model, release, task, "maria", "approve", CancellationToken);
        await fixture.RunUntilIdleAsync(CancellationToken);

        Assert.Equal(ProcessStarts.Completed, (await fixture.InstanceAsync(childId)).State);
        var parent = await fixture.InstanceAsync(parentId);
        Assert.Equal((ProcessStarts.Completed, "close", true), (parent.State, parent.Step, parent.Ended));
    }

    private Task<long> ColumnCountAsync() =>
        fixture.CountAsync("SELECT count(*) FROM information_schema.columns WHERE table_schema = 'axis' AND table_name = 'process_instances' AND column_name = 'parent_path_id'");
}
