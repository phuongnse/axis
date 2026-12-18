using Axis.Processes.Instances;
using Microsoft.EntityFrameworkCore;

namespace Axis.Processes.Storage;

/// <summary>
/// The processes module's tables in a tenant database: the process instances, the history of
/// their steps, the paths that their blocks start, their human tasks, their staged connector calls, the attempts and lookups of those calls and of package calls, the events they raised and the occurrences their <c>waitEvent</c> steps used, the in-app notifications they stored and their read marks, the receipts of starts and of
/// endpoint calls that carried an <c>Idempotency-Key</c>, the receipts of trigger starts, the counted failures of deliveries and their dead letters, the state of schedule triggers, and the work that workers claim and run. The caller supplies the connection to the tenant database.
/// </summary>
public sealed class ProcessesDbContext(DbContextOptions<ProcessesDbContext> options) : DbContext(options)
{
    public const string Schema = "axis";

    /// <summary>
    /// Each module context in the <c>axis</c> schema keeps its own migrations history table, so
    /// their histories do not collide.
    /// </summary>
    public const string MigrationsHistoryTable = "__processes_migrations";

    public DbSet<ProcessInstanceRow> Instances => Set<ProcessInstanceRow>();

    public DbSet<ProcessPathRow> Paths => Set<ProcessPathRow>();

    public DbSet<ProcessStepHistoryRow> StepHistory => Set<ProcessStepHistoryRow>();

    public DbSet<ProcessTaskRow> Tasks => Set<ProcessTaskRow>();

    public DbSet<ConnectorCallRow> ConnectorCalls => Set<ConnectorCallRow>();

    public DbSet<PackageCallRow> PackageCalls => Set<PackageCallRow>();

    public DbSet<ProcessCallAttemptRow> CallAttempts => Set<ProcessCallAttemptRow>();

    public DbSet<EventRow> Events => Set<EventRow>();

    public DbSet<ProcessEventMatchRow> EventMatches => Set<ProcessEventMatchRow>();

    public DbSet<NotificationRow> Notifications => Set<NotificationRow>();

    public DbSet<NotificationReadRow> NotificationReads => Set<NotificationReadRow>();

    public DbSet<EmailOutboxRow> EmailOutbox => Set<EmailOutboxRow>();

    public DbSet<WebhookDeliveryRow> WebhookDeliveries => Set<WebhookDeliveryRow>();

    public DbSet<ProcessStartReceiptRow> StartReceipts => Set<ProcessStartReceiptRow>();

    public DbSet<EndpointReceiptRow> EndpointReceipts => Set<EndpointReceiptRow>();

    public DbSet<TriggerStartRow> TriggerStarts => Set<TriggerStartRow>();

    public DbSet<DeliveryFailureRow> DeliveryFailures => Set<DeliveryFailureRow>();

    public DbSet<DeadLetterRow> DeadLetters => Set<DeadLetterRow>();

    public DbSet<TriggerScheduleRow> TriggerSchedules => Set<TriggerScheduleRow>();

    public DbSet<WorkItemRow> WorkItems => Set<WorkItemRow>();

    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder) =>
        optionsBuilder.UseNpgsql(npgsql => npgsql.MigrationsHistoryTable(MigrationsHistoryTable, Schema));

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema(Schema);

        modelBuilder.Entity<ProcessInstanceRow>(instance =>
        {
            instance.ToTable("process_instances");
            instance.HasKey(i => i.Id).HasName("pk_process_instances");
            instance.Property(i => i.Id).HasColumnName("id").ValueGeneratedNever();
            instance.Property(i => i.ApplicationId).HasColumnName("application_id");
            instance.Property(i => i.ProcessId).HasColumnName("process_id");
            instance.Property(i => i.SubjectEntityId).HasColumnName("subject_entity_id");
            instance.Property(i => i.SubjectId).HasColumnName("subject_id");
            instance.Property(i => i.ReleaseId).HasColumnName("release_id");
            instance.Property(i => i.Parameters).HasColumnName("parameters").HasColumnType("jsonb");
            instance.Property(i => i.Result).HasColumnName("result").HasColumnType("jsonb");
            instance.Property(i => i.Variables).HasColumnName("variables").HasColumnType("jsonb");
            instance.Property(i => i.State).HasColumnName("state");
            instance.Property(i => i.Revision).HasColumnName("revision");
            instance.Property(i => i.Step).HasColumnName("step");
            instance.Property(i => i.ParentInstanceId).HasColumnName("parent_instance_id");
            instance.Property(i => i.ParentStep).HasColumnName("parent_step");
            instance.Property(i => i.ParentPathId).HasColumnName("parent_path_id");
            instance.Property(i => i.AccountableUser).HasColumnName("accountable_user");
            instance.Property(i => i.StartedBy).HasColumnName("started_by").HasColumnType("jsonb");
            instance.Property(i => i.DecisionTask).HasColumnName("decision_task");
            instance.Property(i => i.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
            instance.Property(i => i.EndedAt).HasColumnName("ended_at");

            // One start per submission: a record has at most one running or waiting instance of a process.
            // A process without a subject has a null subject id, and NULLS NOT DISTINCT makes the nulls
            // equal, so it has at most one running or waiting instance.
            instance.HasIndex(i => new { i.ApplicationId, i.ProcessId, i.SubjectId })
                .IsUnique()
                .AreNullsDistinct(false)
                .HasFilter("state IN ('running', 'waiting')")
                .HasDatabaseName(ProcessStarts.ActiveSubjectIndex);

            // The inspector lists a process's instances newest first, by state and by subject record.
            instance.HasIndex(i => new { i.ApplicationId, i.ProcessId, i.CreatedAt, i.Id })
                .IsDescending(false, false, true, true)
                .HasDatabaseName("ix_process_instances_application_id_process_id_created_at_id");
            instance.HasIndex(i => new { i.ApplicationId, i.ProcessId, i.State, i.CreatedAt, i.Id })
                .IsDescending(false, false, false, true, true)
                .HasDatabaseName("ix_process_instances_application_id_process_id_state_created_at");
            instance.HasIndex(i => i.SubjectId).HasDatabaseName("ix_process_instances_subject_id");
            instance.HasIndex(i => i.ParentInstanceId).HasDatabaseName("ix_process_instances_parent_instance_id");
        });

        modelBuilder.Entity<ProcessPathRow>(path =>
        {
            path.ToTable("process_paths", table =>
                table.HasCheckConstraint("ck_process_paths_state", "state IN ('running','waiting','completed','failed','cancelled')"));
            path.HasKey(p => p.Id).HasName("pk_process_paths");
            path.Property(p => p.Id).HasColumnName("id").ValueGeneratedNever();
            path.Property(p => p.ProcessInstanceId).HasColumnName("process_instance_id");
            path.Property(p => p.ParentPathId).HasColumnName("parent_path_id");
            path.Property(p => p.Block).HasColumnName("block");
            path.Property(p => p.Branch).HasColumnName("branch");
            path.Property(p => p.Pass).HasColumnName("pass");
            path.Property(p => p.Item).HasColumnName("item").HasColumnType("jsonb");
            path.Property(p => p.State).HasColumnName("state");
            path.Property(p => p.Step).HasColumnName("step");
            path.Property(p => p.Revision).HasColumnName("revision");
            path.Property(p => p.Gathered).HasColumnName("gathered").HasColumnType("jsonb");
            path.Property(p => p.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
            path.Property(p => p.EndedAt).HasColumnName("ended_at");

            // The engine finds the paths of an instance that still run.
            path.HasIndex(p => new { p.ProcessInstanceId, p.State })
                .HasDatabaseName("ix_process_paths_process_instance_id_state");
            path.HasIndex(p => p.ParentPathId).HasDatabaseName("ix_process_paths_parent_path_id");
            path.HasOne<ProcessInstanceRow>()
                .WithMany()
                .HasForeignKey(p => p.ProcessInstanceId)
                .HasConstraintName("fk_process_paths_process_instances_process_instance_id")
                .OnDelete(DeleteBehavior.Restrict);
            path.HasOne<ProcessPathRow>()
                .WithMany()
                .HasForeignKey(p => p.ParentPathId)
                .HasConstraintName("fk_process_paths_process_paths_parent_path_id")
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<ProcessStepHistoryRow>(history =>
        {
            history.ToTable("process_step_history");
            history.HasKey(h => h.Id).HasName("pk_process_step_history");
            history.Property(h => h.Id).HasColumnName("id").ValueGeneratedNever();
            history.Property(h => h.ProcessInstanceId).HasColumnName("process_instance_id");
            history.Property(h => h.Step).HasColumnName("step");
            history.Property(h => h.PathId).HasColumnName("path_id");
            history.Property(h => h.Pass).HasColumnName("pass");
            history.Property(h => h.Revision).HasColumnName("revision");
            history.Property(h => h.Input).HasColumnName("input").HasColumnType("jsonb");
            history.Property(h => h.Output).HasColumnName("output").HasColumnType("jsonb");
            history.Property(h => h.Decision).HasColumnName("decision");
            history.Property(h => h.Error).HasColumnName("error");
            history.Property(h => h.Problem).HasColumnName("problem").HasColumnType("jsonb");
            history.Property(h => h.Read).HasColumnName("read").HasColumnType("jsonb");
            history.Property(h => h.Changes).HasColumnName("changes").HasColumnType("jsonb");
            history.Property(h => h.Notified).HasColumnName("notified").HasColumnType("jsonb");
            history.Property(h => h.StartedAt).HasColumnName("started_at");
            history.Property(h => h.FinishedAt).HasColumnName("finished_at");
            history.Property(h => h.TraceId).HasColumnName("trace_id");
            history.HasIndex(h => h.ProcessInstanceId).HasDatabaseName("ix_process_step_history_process_instance_id");
            history.HasOne<ProcessInstanceRow>()
                .WithMany()
                .HasForeignKey(h => h.ProcessInstanceId)
                .HasConstraintName("fk_process_step_history_process_instances_process_instance_id")
                .OnDelete(DeleteBehavior.Restrict);
            history.HasIndex(h => h.PathId).HasDatabaseName("ix_process_step_history_path_id");
            history.HasOne<ProcessPathRow>()
                .WithMany()
                .HasForeignKey(h => h.PathId)
                .HasConstraintName("fk_process_step_history_process_paths_path_id")
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<ProcessTaskRow>(task =>
        {
            task.ToTable("process_tasks");
            task.HasKey(t => t.Id).HasName("pk_process_tasks");
            task.Property(t => t.Id).HasColumnName("id").ValueGeneratedNever();
            task.Property(t => t.ProcessInstanceId).HasColumnName("process_instance_id");
            task.Property(t => t.ProcessId).HasColumnName("process_id");
            task.Property(t => t.ReleaseId).HasColumnName("release_id");
            task.Property(t => t.ApplicationId).HasColumnName("application_id");
            task.Property(t => t.Step).HasColumnName("step");
            task.Property(t => t.PathId).HasColumnName("path_id");
            task.Property(t => t.Pass).HasColumnName("pass");
            task.Property(t => t.GroupId).HasColumnName("group_id");
            task.Property(t => t.SubjectEntityId).HasColumnName("subject_entity_id");
            task.Property(t => t.SubjectId).HasColumnName("subject_id");
            task.Property(t => t.AssigneeKind).HasColumnName("assignee_kind");
            task.Property(t => t.Assignee).HasColumnName("assignee");
            task.Property(t => t.FormId).HasColumnName("form_id");
            task.Property(t => t.DueAt).HasColumnName("due_at");
            task.Property(t => t.State).HasColumnName("state");
            task.Property(t => t.Outcome).HasColumnName("outcome");
            task.Property(t => t.CompletedBy).HasColumnName("completed_by");
            task.Property(t => t.CompletedAt).HasColumnName("completed_at");
            task.Property(t => t.ExpiredAt).HasColumnName("expired_at");
            task.Property(t => t.ClaimedBy).HasColumnName("claimed_by");
            task.Property(t => t.ClaimedAt).HasColumnName("claimed_at");
            task.Property(t => t.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
            task.HasIndex(t => t.ProcessInstanceId).HasDatabaseName("ix_process_tasks_process_instance_id");

            // The task inbox finds a user's open tasks by their id or by any role they hold.
            task.HasIndex(t => new { t.ApplicationId, t.State, t.AssigneeKind, t.Assignee })
                .HasDatabaseName("ix_process_tasks_application_id_state_assignee");
            task.HasOne<ProcessInstanceRow>()
                .WithMany()
                .HasForeignKey(t => t.ProcessInstanceId)
                .HasConstraintName("fk_process_tasks_process_instances_process_instance_id")
                .OnDelete(DeleteBehavior.Restrict);
            task.HasIndex(t => t.PathId).HasDatabaseName("ix_process_tasks_path_id");

            // A group's tasks are found by their group id, see docs/reference/process-tables.md#tasks.
            task.HasIndex(t => t.GroupId).HasDatabaseName("ix_process_tasks_group_id");
            task.HasOne<ProcessPathRow>()
                .WithMany()
                .HasForeignKey(t => t.PathId)
                .HasConstraintName("fk_process_tasks_process_paths_path_id")
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<ConnectorCallRow>(call =>
        {
            call.ToTable("connector_calls");
            call.HasKey(c => c.Id).HasName("pk_connector_calls");
            call.Property(c => c.Id).HasColumnName("id").ValueGeneratedNever();
            call.Property(c => c.ProcessInstanceId).HasColumnName("process_instance_id");
            call.Property(c => c.Step).HasColumnName("step");
            call.Property(c => c.PathId).HasColumnName("path_id");
            call.Property(c => c.Pass).HasColumnName("pass");
            call.Property(c => c.StagedRevision).HasColumnName("staged_revision");
            call.Property(c => c.ReleaseId).HasColumnName("release_id");
            call.Property(c => c.Connector).HasColumnName("connector");
            call.Property(c => c.Operation).HasColumnName("operation");
            call.Property(c => c.State).HasColumnName("state");
            call.Property(c => c.Attempts).HasColumnName("attempts");
            call.Property(c => c.Lookups).HasColumnName("lookups").HasDefaultValue(0);
            call.Property(c => c.Input).HasColumnName("input").HasColumnType("jsonb");
            call.Property(c => c.Request).HasColumnName("request").HasColumnType("jsonb");
            call.Property(c => c.LastStatus).HasColumnName("last_status");
            call.Property(c => c.LastError).HasColumnName("last_error");
            call.Property(c => c.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
            call.Property(c => c.SettledAt).HasColumnName("settled_at");

            // A step stages at most one call per path and pass. A null path, the root path, counts as one
            // value, see docs/reference/process-tables.md#connector-calls.
            call.HasIndex(c => new { c.ProcessInstanceId, c.PathId, c.Step, c.StagedRevision })
                .IsUnique()
                .AreNullsDistinct(false)
                .HasDatabaseName("ux_connector_calls_instance_path_step_staged_revision");
            call.HasOne<ProcessInstanceRow>()
                .WithMany()
                .HasForeignKey(c => c.ProcessInstanceId)
                .HasConstraintName("fk_connector_calls_process_instances_process_instance_id")
                .OnDelete(DeleteBehavior.Restrict);
            call.HasIndex(c => c.PathId).HasDatabaseName("ix_connector_calls_path_id");
            call.HasOne<ProcessPathRow>()
                .WithMany()
                .HasForeignKey(c => c.PathId)
                .HasConstraintName("fk_connector_calls_process_paths_path_id")
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<PackageCallRow>(call =>
        {
            call.ToTable("package_calls");
            call.HasKey(c => c.Id).HasName("pk_package_calls");
            call.Property(c => c.Id).HasColumnName("id").ValueGeneratedNever();
            call.Property(c => c.ProcessInstanceId).HasColumnName("process_instance_id");
            call.Property(c => c.Step).HasColumnName("step");
            call.Property(c => c.PathId).HasColumnName("path_id");
            call.Property(c => c.Pass).HasColumnName("pass");
            call.Property(c => c.StagedRevision).HasColumnName("staged_revision");
            call.Property(c => c.ReleaseId).HasColumnName("release_id");
            call.Property(c => c.Package).HasColumnName("package");
            call.Property(c => c.Version).HasColumnName("version");
            call.Property(c => c.Operation).HasColumnName("operation");
            call.Property(c => c.State).HasColumnName("state");
            call.Property(c => c.Attempts).HasColumnName("attempts");

            // The defaults are the retry policy and flag of a call staged before they were stored.
            call.Property(c => c.RetryAttempts).HasColumnName("retry_attempts").HasDefaultValue(3);
            call.Property(c => c.RetryBackoff).HasColumnName("retry_backoff").HasColumnType("interval").HasDefaultValueSql("'30 seconds'::interval");
            call.Property(c => c.Idempotent).HasColumnName("idempotent").HasDefaultValue(false);
            call.Property(c => c.Input).HasColumnName("input").HasColumnType("jsonb");
            call.Property(c => c.Returned).HasColumnName("returned").HasColumnType("jsonb");
            call.Property(c => c.LastError).HasColumnName("last_error");
            call.Property(c => c.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
            call.Property(c => c.SettledAt).HasColumnName("settled_at");
            call.Property(c => c.RunnerId).HasColumnName("runner_id");
            call.Property(c => c.LeaseId).HasColumnName("lease_id");
            call.Property(c => c.LeaseUntil).HasColumnName("lease_until");

            // A step stages at most one call per path and pass, as for a connector call, see
            // docs/reference/process-tables.md#package-calls.
            call.HasIndex(c => new { c.ProcessInstanceId, c.PathId, c.Step, c.StagedRevision })
                .IsUnique()
                .AreNullsDistinct(false)
                .HasDatabaseName("ux_package_calls_instance_path_step_staged_revision");

            // A runner's result finds its call by the lease, and a lease belongs to one call.
            call.HasIndex(c => c.LeaseId).IsUnique().HasDatabaseName("ux_package_calls_lease_id");
            call.HasOne<ProcessInstanceRow>()
                .WithMany()
                .HasForeignKey(c => c.ProcessInstanceId)
                .HasConstraintName("fk_package_calls_process_instances_process_instance_id")
                .OnDelete(DeleteBehavior.Restrict);
            call.HasIndex(c => c.PathId).HasDatabaseName("ix_package_calls_path_id");
            call.HasOne<ProcessPathRow>()
                .WithMany()
                .HasForeignKey(c => c.PathId)
                .HasConstraintName("fk_package_calls_process_paths_path_id")
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<ProcessCallAttemptRow>(attempt =>
        {
            attempt.ToTable("process_call_attempts");
            attempt.HasKey(a => a.Id).HasName("pk_process_call_attempts");
            attempt.Property(a => a.Id).HasColumnName("id").ValueGeneratedNever();
            attempt.Property(a => a.CallKind).HasColumnName("call_kind");
            attempt.Property(a => a.CallId).HasColumnName("call_id");
            attempt.Property(a => a.Kind).HasColumnName("kind");
            attempt.Property(a => a.Number).HasColumnName("number");
            attempt.Property(a => a.StartedAt).HasColumnName("started_at");
            attempt.Property(a => a.FinishedAt).HasColumnName("finished_at");
            attempt.Property(a => a.Outcome).HasColumnName("outcome");
            attempt.Property(a => a.HttpStatus).HasColumnName("http_status");
            attempt.Property(a => a.Error).HasColumnName("error");
            attempt.Property(a => a.Response).HasColumnName("response").HasColumnType("jsonb");
            attempt.Property(a => a.Problem).HasColumnName("problem").HasColumnType("jsonb");
            attempt.Property(a => a.TraceId).HasColumnName("trace_id");

            // The call is in one of two tables, so there is no foreign key. Each attempt and lookup has its own number.
            attempt.HasIndex(a => new { a.CallId, a.Kind, a.Number })
                .IsUnique()
                .HasDatabaseName("ux_process_call_attempts_call_id_kind_number");
        });

        modelBuilder.Entity<EventRow>(@event =>
        {
            @event.ToTable("events");
            @event.HasKey(e => e.Id).HasName("pk_events");
            @event.Property(e => e.Id).HasColumnName("id").ValueGeneratedNever();
            @event.Property(e => e.ApplicationId).HasColumnName("application_id");
            @event.Property(e => e.Event).HasColumnName("event");
            @event.Property(e => e.ReleaseId).HasColumnName("release_id");
            @event.Property(e => e.EntityId).HasColumnName("entity_id");
            @event.Property(e => e.SubjectId).HasColumnName("subject_id");
            @event.Property(e => e.Payload).HasColumnName("payload").HasColumnType("jsonb");
            @event.Property(e => e.ProcessInstanceId).HasColumnName("process_instance_id");
            @event.Property(e => e.AccountableUser).HasColumnName("accountable_user");
            @event.Property(e => e.RaisedAt).HasColumnName("raised_at").HasDefaultValueSql("now()");
            @event.HasIndex(e => e.ProcessInstanceId).HasDatabaseName("ix_events_process_instance_id");

            // A waitEvent step looks for the earliest unused occurrence about its record.
            @event.HasIndex(e => new { e.SubjectId, e.RaisedAt }).HasDatabaseName("ix_events_subject_id_raised_at");
            @event.HasOne<ProcessInstanceRow>()
                .WithMany()
                .HasForeignKey(e => e.ProcessInstanceId)
                .HasConstraintName("fk_events_process_instances_process_instance_id")
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<ProcessEventMatchRow>(match =>
        {
            match.ToTable("process_event_matches");

            // One use of an occurrence per instance.
            match.HasKey(m => new { m.ProcessInstanceId, m.EventId }).HasName("pk_process_event_matches");
            match.Property(m => m.ProcessInstanceId).HasColumnName("process_instance_id");
            match.Property(m => m.EventId).HasColumnName("event_id");
            match.Property(m => m.Step).HasColumnName("step");
            match.Property(m => m.MatchedAt).HasColumnName("matched_at").HasDefaultValueSql("now()");
            match.HasIndex(m => m.EventId).HasDatabaseName("ix_process_event_matches_event_id");
            match.HasOne<ProcessInstanceRow>()
                .WithMany()
                .HasForeignKey(m => m.ProcessInstanceId)
                .HasConstraintName("fk_process_event_matches_process_instances_process_instance_id")
                .OnDelete(DeleteBehavior.Restrict);
            match.HasOne<EventRow>()
                .WithMany()
                .HasForeignKey(m => m.EventId)
                .HasConstraintName("fk_process_event_matches_events_event_id")
                .OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<NotificationRow>(notification =>
        {
            notification.ToTable("notifications");
            notification.HasKey(n => new { n.Id, n.RecipientKind, n.Recipient }).HasName("pk_notifications");
            notification.Property(n => n.Id).HasColumnName("id").ValueGeneratedNever();
            notification.Property(n => n.ApplicationId).HasColumnName("application_id");
            notification.Property(n => n.ReleaseId).HasColumnName("release_id");
            notification.Property(n => n.RecipientKind).HasColumnName("recipient_kind");
            notification.Property(n => n.Recipient).HasColumnName("recipient");
            notification.Property(n => n.SubjectKey).HasColumnName("subject_key");
            notification.Property(n => n.BodyKey).HasColumnName("body_key");
            notification.Property(n => n.Values).HasColumnName("values").HasColumnType("jsonb");
            notification.Property(n => n.ValueTypes).HasColumnName("value_types").HasColumnType("jsonb").HasDefaultValueSql("'{}'::jsonb");
            notification.Property(n => n.OpenPage).HasColumnName("open_page");
            notification.Property(n => n.OpenParameters).HasColumnName("open_parameters").HasColumnType("jsonb");
            notification.Property(n => n.Source).HasColumnName("source").HasDefaultValue("process");
            notification.Property(n => n.Kind).HasColumnName("kind").HasDefaultValue("info");
            notification.Property(n => n.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
            notification.HasIndex(n => new { n.ApplicationId, n.RecipientKind, n.Recipient, n.CreatedAt })
                .HasDatabaseName("ix_notifications_application_id_recipient_created_at");
            notification.HasIndex(n => new { n.RecipientKind, n.Recipient, n.CreatedAt })
                .HasFilter("application_id IS NULL")
                .HasDatabaseName("ix_notifications_tenant_recipient_created_at");
        });

        // The notification's key has three columns, so a read mark has no foreign key to it.
        modelBuilder.Entity<NotificationReadRow>(read =>
        {
            read.ToTable("notification_reads");
            read.HasKey(r => new { r.NotificationId, r.UserId }).HasName("pk_notification_reads");
            read.Property(r => r.NotificationId).HasColumnName("notification_id");
            read.Property(r => r.UserId).HasColumnName("user_id");
            read.Property(r => r.ReadAt).HasColumnName("read_at").HasDefaultValueSql("now()");
            read.Property(r => r.ClearedAt).HasColumnName("cleared_at");
        });

        modelBuilder.Entity<EmailOutboxRow>(email =>
        {
            email.ToTable("email_outbox");
            email.HasKey(e => e.Id).HasName("pk_email_outbox");
            email.Property(e => e.Id).HasColumnName("id").ValueGeneratedNever();
            email.Property(e => e.ApplicationId).HasColumnName("application_id");
            email.Property(e => e.ReleaseId).HasColumnName("release_id");
            email.Property(e => e.NotificationId).HasColumnName("notification_id");
            email.Property(e => e.Step).HasColumnName("step");
            email.Property(e => e.Address).HasColumnName("address");
            email.Property(e => e.Locale).HasColumnName("locale");
            email.Property(e => e.Subject).HasColumnName("subject");
            email.Property(e => e.Body).HasColumnName("body");
            email.Property(e => e.MessageId).HasColumnName("message_id");
            email.Property(e => e.Link).HasColumnName("link");
            email.Property(e => e.ProcessInstanceId).HasColumnName("process_instance_id");
            email.Property(e => e.DigestUserId).HasColumnName("digest_user_id");
            email.Property(e => e.Values).HasColumnName("values").HasColumnType("jsonb").HasDefaultValueSql("'{}'::jsonb");
            email.Property(e => e.State).HasColumnName("state").HasDefaultValue("pending");
            email.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
            email.Property(e => e.SentAt).HasColumnName("sent_at");
            email.HasIndex(e => e.MessageId).IsUnique().HasDatabaseName("ux_email_outbox_message_id");
            email.HasIndex(e => new { e.DigestUserId, e.CreatedAt })
                .HasDatabaseName("ix_email_outbox_digest_user_id_created_at")
                .HasFilter("digest_user_id IS NOT NULL AND state = 'pending'");
        });

        modelBuilder.Entity<WebhookDeliveryRow>(delivery =>
        {
            delivery.ToTable("webhook_deliveries");
            delivery.HasKey(d => d.Id).HasName("pk_webhook_deliveries");
            delivery.Property(d => d.Id).HasColumnName("id").ValueGeneratedNever();
            delivery.Property(d => d.ApplicationId).HasColumnName("application_id");
            delivery.Property(d => d.ReleaseId).HasColumnName("release_id");
            delivery.Property(d => d.WebhookId).HasColumnName("webhook_id");
            delivery.Property(d => d.EventId).HasColumnName("event_id");
            delivery.Property(d => d.State).HasColumnName("state").HasDefaultValue("pending");
            delivery.Property(d => d.Attempts).HasColumnName("attempts").HasDefaultValue(0);
            delivery.Property(d => d.StatusCode).HasColumnName("status_code");
            delivery.Property(d => d.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
            delivery.Property(d => d.DeliveredAt).HasColumnName("delivered_at");
            delivery.HasIndex(d => new { d.EventId, d.WebhookId }).IsUnique().HasDatabaseName("ux_webhook_deliveries_event_id_webhook_id");
        });

        modelBuilder.Entity<ProcessStartReceiptRow>(receipt =>
        {
            receipt.ToTable("process_start_receipts");
            receipt.HasKey(r => new { r.ApplicationId, r.ProcessId, r.Key }).HasName("pk_process_start_receipts");
            receipt.Property(r => r.ApplicationId).HasColumnName("application_id");
            receipt.Property(r => r.ProcessId).HasColumnName("process_id");
            receipt.Property(r => r.Key).HasColumnName("key");
            receipt.Property(r => r.SubjectId).HasColumnName("subject_id");
            receipt.Property(r => r.InstanceId).HasColumnName("instance_id");
            receipt.Property(r => r.StatusCode).HasColumnName("status_code");
            receipt.Property(r => r.Body).HasColumnName("body").HasColumnType("jsonb");
            receipt.Property(r => r.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
        });

        modelBuilder.Entity<EndpointReceiptRow>(receipt =>
        {
            receipt.ToTable("endpoint_receipts");
            receipt.HasKey(r => new { r.ApplicationId, r.EndpointId, r.Caller, r.Key }).HasName("pk_endpoint_receipts");
            receipt.Property(r => r.ApplicationId).HasColumnName("application_id");
            receipt.Property(r => r.EndpointId).HasColumnName("endpoint_id");
            receipt.Property(r => r.Caller).HasColumnName("caller");
            receipt.Property(r => r.Key).HasColumnName("key");
            receipt.Property(r => r.RecordId).HasColumnName("record_id");
            receipt.Property(r => r.InstanceId).HasColumnName("instance_id");
            receipt.Property(r => r.InputHash).HasColumnName("input_hash").HasColumnType("bytea");
            receipt.Property(r => r.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
        });

        modelBuilder.Entity<TriggerStartRow>(start =>
        {
            start.ToTable("trigger_starts");

            // One start per trigger, cause and record.
            start.HasKey(s => new { s.TriggerId, s.Source, s.SubjectId }).HasName("pk_trigger_starts");
            start.Property(s => s.TriggerId).HasColumnName("trigger_id");
            start.Property(s => s.Source).HasColumnName("source");
            start.Property(s => s.SubjectId).HasColumnName("subject_id");
            start.Property(s => s.Outcome).HasColumnName("outcome");
            start.Property(s => s.ProcessInstanceId).HasColumnName("process_instance_id");
            start.Property(s => s.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
        });

        modelBuilder.Entity<DeliveryFailureRow>(failure =>
        {
            failure.ToTable("delivery_failures");
            failure.HasKey(f => new { f.Kind, f.Target }).HasName("pk_delivery_failures");
            failure.Property(f => f.Kind).HasColumnName("kind");
            failure.Property(f => f.Target).HasColumnName("target");
            failure.Property(f => f.Attempts).HasColumnName("attempts");
            failure.Property(f => f.LastError).HasColumnName("last_error");
            failure.Property(f => f.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("now()");
        });

        modelBuilder.Entity<DeadLetterRow>(letter =>
        {
            letter.ToTable("dead_letters");
            letter.HasKey(l => l.Id).HasName("pk_dead_letters");
            letter.Property(l => l.Id).HasColumnName("id").ValueGeneratedNever();
            letter.Property(l => l.Kind).HasColumnName("kind");
            letter.Property(l => l.ApplicationId).HasColumnName("application_id");
            letter.Property(l => l.ProcessId).HasColumnName("process_id");
            letter.Property(l => l.EventId).HasColumnName("event_id");
            letter.Property(l => l.TriggerId).HasColumnName("trigger_id");
            letter.Property(l => l.ProcessInstanceId).HasColumnName("process_instance_id");
            letter.Property(l => l.EmailId).HasColumnName("email_id");
            letter.Property(l => l.WebhookId).HasColumnName("webhook_id");
            letter.Property(l => l.OccurrenceAt).HasColumnName("occurrence_at");
            letter.Property(l => l.Attempts).HasColumnName("attempts");
            letter.Property(l => l.LastError).HasColumnName("last_error");
            letter.Property(l => l.State).HasColumnName("state");
            letter.Property(l => l.Reason).HasColumnName("reason");
            letter.Property(l => l.SettledBy).HasColumnName("settled_by");
            letter.Property(l => l.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("now()");
            letter.Property(l => l.SettledAt).HasColumnName("settled_at");

            // The inspector lists a process's dead letters by state.
            letter.HasIndex(l => new { l.ApplicationId, l.ProcessId, l.State })
                .HasDatabaseName("ix_dead_letters_application_id_process_id_state");
        });

        modelBuilder.Entity<TriggerScheduleRow>(schedule =>
        {
            schedule.ToTable("trigger_schedules");
            schedule.HasKey(s => s.TriggerId).HasName("pk_trigger_schedules");
            schedule.Property(s => s.TriggerId).HasColumnName("trigger_id").ValueGeneratedNever();
            schedule.Property(s => s.ApplicationId).HasColumnName("application_id");
            schedule.Property(s => s.ReleaseId).HasColumnName("release_id");
            schedule.Property(s => s.Schedule).HasColumnName("schedule");
            schedule.Property(s => s.TimeZone).HasColumnName("time_zone");
            schedule.Property(s => s.NextOccurrenceAt).HasColumnName("next_occurrence_at");
            schedule.Property(s => s.LastOccurrenceAt).HasColumnName("last_occurrence_at");
            schedule.HasIndex(s => s.ApplicationId).HasDatabaseName("ix_trigger_schedules_application_id");
        });

        modelBuilder.Entity<WorkItemRow>(item =>
        {
            item.ToTable("process_work_items");
            item.HasKey(i => i.Id).HasName("pk_process_work_items");
            item.Property(i => i.Id).HasColumnName("id").ValueGeneratedNever();
            item.Property(i => i.TenantId).HasColumnName("tenant_id");
            item.Property(i => i.Kind).HasColumnName("kind");
            item.Property(i => i.Seq).HasColumnName("seq").UseIdentityAlwaysColumn();
            item.Property(i => i.DueAt).HasColumnName("due_at");
            item.Property(i => i.LeaseExpiresAt).HasColumnName("lease_expires_at");
            item.Property(i => i.ClaimToken).HasColumnName("claim_token");
            item.Property(i => i.ProcessInstanceId).HasColumnName("process_instance_id");
            item.Property(i => i.PathId).HasColumnName("path_id");
            item.Property(i => i.ConnectorCallId).HasColumnName("connector_call_id");
            item.Property(i => i.TaskId).HasColumnName("task_id");
            item.Property(i => i.Escalation).HasColumnName("escalation");
            item.Property(i => i.PackageCallId).HasColumnName("package_call_id");
            item.Property(i => i.EventId).HasColumnName("event_id");
            item.Property(i => i.EmailId).HasColumnName("email_id");
            item.Property(i => i.WebhookDeliveryId).HasColumnName("webhook_delivery_id");
            item.Property(i => i.TriggerId).HasColumnName("trigger_id");
            item.Property(i => i.ReleaseId).HasColumnName("release_id");
            item.Property(i => i.OccurrenceAt).HasColumnName("occurrence_at");
            item.Property(i => i.Cursor).HasColumnName("cursor");
            item.Property(i => i.EntityId).HasColumnName("entity_id");
            item.Property(i => i.Revision).HasColumnName("revision");
            item.Property(i => i.TraceId).HasColumnName("trace_id");
            item.Property(i => i.SpanId).HasColumnName("span_id");
            item.HasIndex(i => i.DueAt).HasDatabaseName("ix_process_work_items_due_at");
            item.HasIndex(i => i.ProcessInstanceId).HasDatabaseName("ix_process_work_items_process_instance_id");
            item.HasIndex(i => i.ConnectorCallId).HasDatabaseName("ix_process_work_items_connector_call_id");
            item.HasIndex(i => i.PackageCallId).HasDatabaseName("ix_process_work_items_package_call_id");
            item.HasIndex(i => i.TaskId).HasDatabaseName("ix_process_work_items_task_id");
            item.HasIndex(i => i.EventId).HasDatabaseName("ix_process_work_items_event_id");

            // A schedule trigger has at most one item that waits for its next occurrence.
            item.HasIndex(i => i.TriggerId)
                .IsUnique()
                .HasFilter("kind = 'trigger.schedule'")
                .HasDatabaseName("ux_process_work_items_schedule_trigger_id");
            item.HasOne<ProcessInstanceRow>()
                .WithMany()
                .HasForeignKey(i => i.ProcessInstanceId)
                .HasConstraintName("fk_process_work_items_process_instances_process_instance_id")
                .OnDelete(DeleteBehavior.Restrict);
            item.HasIndex(i => i.PathId).HasDatabaseName("ix_process_work_items_path_id");
            item.HasOne<ProcessPathRow>()
                .WithMany()
                .HasForeignKey(i => i.PathId)
                .HasConstraintName("fk_process_work_items_process_paths_path_id")
                .OnDelete(DeleteBehavior.Restrict);
            item.HasOne<ConnectorCallRow>()
                .WithMany()
                .HasForeignKey(i => i.ConnectorCallId)
                .HasConstraintName("fk_process_work_items_connector_calls_connector_call_id")
                .OnDelete(DeleteBehavior.Restrict);
            item.HasOne<ProcessTaskRow>()
                .WithMany()
                .HasForeignKey(i => i.TaskId)
                .HasConstraintName("fk_process_work_items_process_tasks_task_id")
                .OnDelete(DeleteBehavior.Restrict);
            item.HasOne<PackageCallRow>()
                .WithMany()
                .HasForeignKey(i => i.PackageCallId)
                .HasConstraintName("fk_process_work_items_package_calls_package_call_id")
                .OnDelete(DeleteBehavior.Restrict);
            item.HasOne<EventRow>()
                .WithMany()
                .HasForeignKey(i => i.EventId)
                .HasConstraintName("fk_process_work_items_events_event_id")
                .OnDelete(DeleteBehavior.Restrict);
        });
    }
}
