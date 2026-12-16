using Axis.Configuration.Diagnostics;
using Axis.Configuration.Model;
using Axis.Configuration.Resources;
using Axis.Data.Naming;
using Axis.Data.Schema;
using Axis.Expressions.Sql;
using Axis.Expressions.Typing;
using static Axis.Data.Tests.Models;

namespace Axis.Data.Tests;

public sealed class SchemaPlannerTests
{
    private const string CustomerTable = "e_22222222222242228222222222222222";
    private const string OrderTable = "e_11111111111141118111111111111111";
    private const string LineTable = "e_44444444444444448444444444444444";

    private static readonly Guid _customerId = Guid.Parse("22222222-2222-4222-8222-222222222222");
    private static readonly Guid _orderId = Guid.Parse("11111111-1111-4111-8111-111111111111");
    private static readonly Guid _supplierId = Guid.Parse("33333333-3333-4333-8333-333333333333");
    private static readonly Guid _lineId = Guid.Parse("44444444-4444-4444-8444-444444444444");

    // The entity and field of each destructive change, in order.
    private static List<(Guid EntityId, string? Field)> DestructiveTargets(SchemaPlan plan) =>
        [.. plan.DestructiveChanges.Select(change => (change.EntityId, change.Field))];

    [Fact]
    public void Empty_catalog_creates_every_table_before_any_foreign_key_and_records_entities_and_enum_values()
    {
        // Customer and Order reference each other, and Order references itself.
        var customerShell = Entity(_customerId, "Customer", "customer.json");
        var orderShell = Entity(_orderId, "Order", "order.json");
        var customer = customerShell with
        {
            Fields =
            [
                Field("name", FieldType.Text, required: true, maxLength: 200),
                Field("lastOrder", FieldType.Reference, target: orderShell),
            ],
        };
        var order = orderShell with
        {
            Fields =
            [
                Field("code", FieldType.Text, required: true, unique: true, maxLength: 20),
                Field("customer", FieldType.Reference, required: true, target: customerShell),
                Field("parent", FieldType.Reference, target: orderShell),
                Field("total", FieldType.Decimal, precision: 18, scale: 2),
                Field("quantity", FieldType.Integer),
                Field("paid", FieldType.Boolean),
                Field("due", FieldType.Date),
                Field("placedAt", FieldType.DateTime),
                Field("notes", FieldType.Text),
                Field("status", FieldType.Enum, required: true, values: ["draft", "submitted", "approved"]),
            ],
        };

        var plan = SchemaPlanner.Plan(Application(customer, order), CatalogSnapshot.Empty, ProvisioningRecords.Empty);

        Assert.Empty(plan.Diagnostics);
        Assert.False(plan.HasErrors);
        Assert.Equal(
            [
                $"""CREATE TABLE "entities"."{CustomerTable}" ("id" uuid NOT NULL, "version" bigint NOT NULL DEFAULT 1, "computed_release_id" uuid, "created_at" timestamp with time zone NOT NULL DEFAULT now(), "created_by" text NOT NULL DEFAULT 'system', "updated_at" timestamp with time zone NOT NULL DEFAULT now(), "updated_by" text NOT NULL DEFAULT 'system', "f_name" character varying(200) NOT NULL, "f_lastorder" uuid, CONSTRAINT "pk_{CustomerTable}" PRIMARY KEY ("id"))""",
                $"""CREATE TABLE "entities"."{OrderTable}" ("id" uuid NOT NULL, "version" bigint NOT NULL DEFAULT 1, "computed_release_id" uuid, "created_at" timestamp with time zone NOT NULL DEFAULT now(), "created_by" text NOT NULL DEFAULT 'system', "updated_at" timestamp with time zone NOT NULL DEFAULT now(), "updated_by" text NOT NULL DEFAULT 'system', "f_code" character varying(20) NOT NULL, "f_customer" uuid NOT NULL, "f_parent" uuid, "f_total" numeric(18,2), "f_quantity" bigint, "f_paid" boolean, "f_due" date, "f_placedat" timestamp with time zone, "f_notes" text, "f_status" text NOT NULL, CONSTRAINT "pk_{OrderTable}" PRIMARY KEY ("id"), CONSTRAINT "{EntityNaming.Unique(OrderTable, "f_code")}" UNIQUE ("f_code"))""",
                CreateIndex(CustomerTable, "f_lastorder"),
                CreateIndex(OrderTable, "f_customer"),
                CreateIndex(OrderTable, "f_parent"),
                ForeignKey(CustomerTable, "f_lastorder", OrderTable),
                ForeignKey(OrderTable, "f_customer", CustomerTable),
                ForeignKey(OrderTable, "f_parent", OrderTable),
            ],
            plan.Statements);
        Assert.Equal(
            [new ProvisionedEntity(_customerId, Models.ApplicationId, CustomerTable), new ProvisionedEntity(_orderId, Models.ApplicationId, OrderTable)],
            plan.NewEntities);
        Assert.Equal(
            [
                new ProvisionedEnumValue(_orderId, "status", "draft"),
                new ProvisionedEnumValue(_orderId, "status", "submitted"),
                new ProvisionedEnumValue(_orderId, "status", "approved"),
            ],
            plan.NewEnumValues);
    }

    [Fact]
    public void Added_optional_field_on_a_table_with_rows_adds_one_column()
    {
        var model = BaseModel();
        var changed = ChangeOrder(model, fields => [.. fields, Field("priority", FieldType.Integer)]);

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([$"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "f_priority" bigint"""], plan.Statements);
        Assert.Empty(plan.NewEntities);
        Assert.Empty(plan.NewEnumValues);
    }

    [Fact]
    public void New_sensitive_column_and_sensitive_column_of_a_new_table_are_bytea()
    {
        var model = BaseModel();
        var secret = Field("secret", FieldType.Text) with { Sensitive = true };
        var changed = ChangeOrder(model, fields => [.. fields, secret]);

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([$"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "f_secret" bytea"""], plan.Statements);

        var created = SchemaPlanner.Plan(
            Application(Entity(_orderId, "Order", "order.json", Field("salary", FieldType.Decimal, precision: 18, scale: 2) with { Sensitive = true })),
            CatalogSnapshot.Empty,
            ProvisioningRecords.Empty);

        Assert.Empty(created.Diagnostics);
        var statement = Assert.Single(created.Statements, text => text.StartsWith("CREATE TABLE", StringComparison.Ordinal));
        Assert.Contains("\"f_salary\" bytea", statement, StringComparison.Ordinal);
    }

    [Fact]
    public void New_exact_lookup_field_and_exact_lookup_field_of_a_new_table_get_a_lookup_column_and_index()
    {
        var model = BaseModel();
        var secret = Field("secret", FieldType.Text) with { Sensitive = true, ExactLookup = true };
        var changed = ChangeOrder(model, fields => [.. fields, secret]);

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: false), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal(
            [
                $"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "f_secret" bytea""",
                $"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "f_secret_lookup" bytea""",
                CreateIndex(OrderTable, "f_secret_lookup"),
            ],
            plan.Statements);

        var created = SchemaPlanner.Plan(
            Application(Entity(_orderId, "Order", "order.json", Field("nationalId", FieldType.Text) with { Sensitive = true, ExactLookup = true })),
            CatalogSnapshot.Empty,
            ProvisioningRecords.Empty);

        Assert.Empty(created.Diagnostics);
        var statement = Assert.Single(created.Statements, text => text.StartsWith("CREATE TABLE", StringComparison.Ordinal));
        Assert.Contains("\"f_nationalid\" bytea, \"f_nationalid_lookup\" bytea", statement, StringComparison.Ordinal);
        Assert.Contains(CreateIndex(OrderTable, "f_nationalid_lookup"), created.Statements);
    }

    [Fact]
    public void Catalog_that_holds_the_lookup_column_and_its_index_plans_nothing()
    {
        var stored = ChangeOrder(BaseModel(), fields => [.. fields, Field("secret", FieldType.Text) with { Sensitive = true, ExactLookup = true }]);

        var plan = SchemaPlanner.Plan(stored, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Empty(plan.Statements);
    }

    [Fact]
    public void Existing_column_gains_a_lookup_column_a_hash_fill_and_an_index_and_loses_it_with_one_drop_column()
    {
        var plain = ChangeOrder(BaseModel(), fields => [.. fields, Field("secret", FieldType.Text) with { Sensitive = true }]);
        var withLookup = ChangeOrderField(plain, 6, secret => secret with { ExactLookup = true });

        var gained = SchemaPlanner.Plan(withLookup, Catalog(plain, hasRows: true), Models.Records(plain));
        var lost = SchemaPlanner.Plan(plain, Catalog(withLookup, hasRows: true), Models.Records(withLookup));

        Assert.Empty(gained.Diagnostics);
        var table = EntityNaming.QualifiedTable(OrderTable);
        Assert.Equal(
            [
                $"ALTER TABLE {table} ADD COLUMN {Quote("f_secret_lookup")} bytea",
                $"UPDATE {table} AS t SET {Quote("f_secret_lookup")} = v.value FROM unnest(@ids, @values) AS v(id, value) WHERE t.\"id\" = v.id",
                CreateIndex(OrderTable, "f_secret_lookup"),
            ],
            gained.Statements);
        var rewrite = Assert.IsType<SensitiveRewrite>(gained.Commands[1].Rewrite);
        Assert.Equal(SensitiveRewriteKind.Hash, rewrite.Kind);
        Assert.Equal((_orderId, OrderTable, "f_secret", "f_secret_lookup", "secret"), (rewrite.EntityId, rewrite.Table, rewrite.Source, rewrite.Target, rewrite.FieldName));
        Assert.Null(rewrite.Field);
        Assert.Empty(lost.Diagnostics);
        Assert.Equal([$"ALTER TABLE {table} DROP COLUMN {Quote("f_secret_lookup")}"], lost.Statements);
    }

    [Fact]
    public void Missing_version_column_on_a_table_with_rows_is_added_before_the_field_changes()
    {
        var model = BaseModel();
        var changed = ChangeOrder(model, fields => [.. fields, Field("priority", FieldType.Integer)]);
        var catalog = ChangeOrderColumns(Catalog(model, hasRows: true), columns => columns.Where(column => column.Name != EntityNaming.VersionColumn));

        var plan = SchemaPlanner.Plan(changed, catalog, Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal(
            [
                $"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "version" bigint NOT NULL DEFAULT 1""",
                $"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "f_priority" bigint""",
            ],
            plan.Statements);
    }

    [Fact]
    public void Missing_computed_release_column_on_a_table_with_rows_is_added_without_a_default()
    {
        var model = BaseModel();
        var catalog = ChangeOrderColumns(Catalog(model, hasRows: true), columns => columns.Where(column => column.Name != EntityNaming.ComputedReleaseColumn));

        var plan = SchemaPlanner.Plan(model, catalog, Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([$"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "computed_release_id" uuid"""], plan.Statements);
    }

    [Fact]
    public void Missing_stamp_columns_on_a_table_with_rows_are_added_with_defaults_and_no_diagnostic()
    {
        var model = BaseModel();
        var stamps = new[] { EntityNaming.CreatedAtColumn, EntityNaming.CreatedByColumn, EntityNaming.UpdatedAtColumn, EntityNaming.UpdatedByColumn };
        var catalog = ChangeOrderColumns(Catalog(model, hasRows: true), columns => columns.Where(column => !stamps.Contains(column.Name)));

        var plan = SchemaPlanner.Plan(model, catalog, Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal(
            [
                $"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "created_at" timestamp with time zone NOT NULL DEFAULT now()""",
                $"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "created_by" text NOT NULL DEFAULT 'system'""",
                $"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "updated_at" timestamp with time zone NOT NULL DEFAULT now()""",
                $"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "updated_by" text NOT NULL DEFAULT 'system'""",
            ],
            plan.Statements);
    }

    [Theory]
    [InlineData("bigint", true)]
    [InlineData("integer", true)]
    [InlineData("bigint", false)]
    public void Existing_version_column_is_never_compared_or_reported(string type, bool notNull)
    {
        var model = BaseModel();
        var catalog = ChangeOrderColumns(
            Catalog(model, hasRows: true),
            columns => columns.Select(column => column.Name == EntityNaming.VersionColumn ? column with { Type = type, NotNull = notNull } : column));

        var plan = SchemaPlanner.Plan(model, catalog, Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void Added_required_unique_reference_on_a_table_without_rows_adds_the_column_and_its_constraints()
    {
        var model = BaseModel();
        var changed = ChangeOrder(model, fields => [.. fields, Field("billTo", FieldType.Reference, required: true, unique: true, target: Customer())]);

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: false), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal(
            [
                $"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "f_billto" uuid NOT NULL""",
                $"""ALTER TABLE "entities"."{OrderTable}" ADD CONSTRAINT "{EntityNaming.Unique(OrderTable, "f_billto")}" UNIQUE ("f_billto")""",
                CreateIndex(OrderTable, "f_billto"),
                ForeignKey(OrderTable, "f_billto", CustomerTable),
            ],
            plan.Statements);
    }

    [Fact]
    public void Existing_table_gains_the_reference_index_it_lacks()
    {
        var model = BaseModel();
        var catalog = ChangeOrderIndexes(Catalog(model, hasRows: true), _ => []);

        var plan = SchemaPlanner.Plan(model, catalog, Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([CreateIndex(OrderTable, "f_customer")], plan.Statements);
    }

    [Fact]
    public void Existing_table_drops_and_creates_again_an_expected_index_that_is_not_valid()
    {
        var model = BaseModel();
        var catalog = ChangeOrderIndexes(Catalog(model, hasRows: true), indexes => [.. indexes.Select(index => index with { Valid = false })]);

        var plan = SchemaPlanner.Plan(model, catalog, Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([DropIndex(OrderTable, "f_customer"), CreateIndex(OrderTable, "f_customer")], plan.Statements);
    }

    [Fact]
    public void Index_create_on_a_table_with_rows_is_deferrable_and_on_an_empty_table_is_not()
    {
        var stored = BaseModel();
        var changed = DeclareOrderIndexes(stored, new EntityIndexModel(["title"], false));

        var withRows = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));
        var empty = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: false), Models.Records(stored));
        var unique = SchemaPlanner.Plan(
            DeclareOrderIndexes(stored, new EntityIndexModel(["title"], true)),
            Catalog(stored, hasRows: false),
            Models.Records(stored));

        Assert.Equal([OrderTable], withRows.Commands.Select(command => command.DeferrableOn));
        Assert.Equal([null], empty.Commands.Select(command => command.DeferrableOn));
        Assert.Equal([null], unique.Commands.Select(command => command.DeferrableOn));
    }

    [Fact]
    public void Existing_table_drops_an_ix_index_the_release_does_not_declare()
    {
        var model = BaseModel();
        var stale = new CatalogIndex(EntityNaming.Index(OrderTable, ["f_note"]), ["f_note"], Unique: false);
        var catalog = ChangeOrderIndexes(Catalog(model, hasRows: true), indexes => [.. indexes, stale]);

        var plan = SchemaPlanner.Plan(model, catalog, Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([DropIndex(OrderTable, "f_note")], plan.Statements);
    }

    [Fact]
    public void Declared_index_is_created_on_a_table_with_rows_and_in_column_order()
    {
        var stored = BaseModel();
        var changed = DeclareOrderIndexes(stored, new EntityIndexModel(["title", "code"], false));

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([CreateIndex(OrderTable, "f_title", "f_code")], plan.Statements);
    }

    [Fact]
    public void Declared_index_over_one_reference_merges_with_the_automatic_index()
    {
        var model = DeclareOrderIndexes(BaseModel(), new EntityIndexModel(["customer"], true));

        var plan = SchemaPlanner.Plan(model, CatalogSnapshot.Empty, ProvisioningRecords.Empty);

        Assert.Empty(plan.Diagnostics);
        Assert.Single(plan.Statements, statement => statement.StartsWith("CREATE", StringComparison.Ordinal) && statement.Contains("INDEX", StringComparison.Ordinal));
        Assert.Contains(CreateUniqueIndex(OrderTable, "f_customer"), plan.Statements);
    }

    [Fact]
    public void Declared_index_changed_to_unique_on_an_empty_table_is_dropped_and_created_again()
    {
        var stored = DeclareOrderIndexes(BaseModel(), new EntityIndexModel(["title"], false));
        var changed = DeclareOrderIndexes(stored, new EntityIndexModel(["title"], true));

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: false), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([DropIndex(OrderTable, "f_title"), CreateUniqueIndex(OrderTable, "f_title")], plan.Statements);
    }

    [Fact]
    public void Declared_index_changed_to_non_unique_is_dropped_and_created_again_even_with_rows()
    {
        var stored = DeclareOrderIndexes(BaseModel(), new EntityIndexModel(["title"], true));
        var changed = DeclareOrderIndexes(stored, new EntityIndexModel(["title"], false));

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([DropIndex(OrderTable, "f_title"), CreateIndex(OrderTable, "f_title")], plan.Statements);
    }

    [Fact]
    public void Declared_index_changed_to_unique_on_a_table_with_rows_is_incompatible()
    {
        var stored = DeclareOrderIndexes(BaseModel(), new EntityIndexModel(["title"], false));
        var changed = DeclareOrderIndexes(stored, new EntityIndexModel(["title"], true));

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Equal(
            [(DiagnosticCodes.IncompatibleFieldChange, "entities/order.json", "/indexes/0/unique")],
            plan.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.File, diagnostic.Path)));
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void New_unique_index_is_created_on_an_empty_table_and_incompatible_on_a_table_with_rows()
    {
        var stored = BaseModel();
        var changed = DeclareOrderIndexes(stored, new EntityIndexModel(["amount"], false), new EntityIndexModel(["note", "amount"], true));

        var empty = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: false), Models.Records(stored));
        var withRows = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(empty.Diagnostics);
        Assert.Equal([CreateIndex(OrderTable, "f_amount"), CreateUniqueIndex(OrderTable, "f_note", "f_amount")], empty.Statements);
        Assert.Equal(
            [(DiagnosticCodes.IncompatibleFieldChange, "/indexes/1/unique")],
            withRows.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.Path)));
    }

    [Fact]
    public void Declared_index_with_another_field_list_is_replaced()
    {
        var stored = DeclareOrderIndexes(BaseModel(), new EntityIndexModel(["title", "code"], false));
        var changed = DeclareOrderIndexes(stored, new EntityIndexModel(["title", "note"], false));

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([DropIndex(OrderTable, "f_title", "f_code"), CreateIndex(OrderTable, "f_title", "f_note")], plan.Statements);
    }

    [Fact]
    public void Pending_rename_renames_the_indexes_over_the_column_instead_of_creating_them_again()
    {
        var stored = DeclareOrderIndexes(BaseModel(), new EntityIndexModel(["title", "code"], true));
        var renamed = ChangeOrder(stored, fields => [.. fields.Select(field => field.Name == "code" ? field with { Name = "number" } : field)]);
        renamed = DeclareOrderIndexes(renamed, new EntityIndexModel(["title", "number"], true));
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.RenameField, null, "code", "number", null));

        var plan = SchemaPlanner.Plan(renamed, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var alter = $"ALTER TABLE {EntityNaming.QualifiedTable(OrderTable)}";
        Assert.Equal(
            [
                $"{alter} RENAME COLUMN {Quote("f_code")} TO {Quote("f_number")}",
                $"{alter} RENAME CONSTRAINT {Quote(EntityNaming.Unique(OrderTable, "f_code"))} TO {Quote(EntityNaming.Unique(OrderTable, "f_number"))}",
                $"ALTER INDEX \"entities\".{Quote(EntityNaming.Index(OrderTable, ["f_title", "f_code"]))} RENAME TO {Quote(EntityNaming.Index(OrderTable, ["f_title", "f_number"]))}",
            ],
            plan.Statements);
    }

    [Fact]
    public void Pending_rename_of_a_bytea_column_encrypts_each_value_again_under_the_new_field_name_and_a_plain_one_does_not()
    {
        var stored = ChangeOrderField(BaseModel(), 5, note => note with { Sensitive = true });
        var renamed = ChangeOrderField(stored, 5, note => note with { Name = "memo" });
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.RenameField, null, "note", "memo", null));
        var plain = ChangeOrderField(BaseModel(), 5, note => note with { Name = "memo" });

        var plan = SchemaPlanner.Plan(renamed, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));
        var plainPlan = SchemaPlanner.Plan(plain, Catalog(BaseModel(), hasRows: true), Models.Records(BaseModel()), [migration], StoredIds(BaseModel()));

        Assert.Empty(plan.Diagnostics);
        var table = EntityNaming.QualifiedTable(OrderTable);
        Assert.Equal(
            [
                $"ALTER TABLE {table} RENAME COLUMN {Quote("f_note")} TO {Quote("f_memo")}",
                $"UPDATE {table} AS t SET {Quote("f_memo")} = v.value FROM unnest(@ids, @values) AS v(id, value) WHERE t.\"id\" = v.id",
            ],
            plan.Statements);
        var rewrite = Assert.IsType<SensitiveRewrite>(plan.Commands[1].Rewrite);
        Assert.Equal(SensitiveRewriteKind.Rename, rewrite.Kind);
        Assert.Equal((_orderId, OrderTable, "f_memo", "f_memo", "memo", "note"), (rewrite.EntityId, rewrite.Table, rewrite.Source, rewrite.Target, rewrite.FieldName, rewrite.FromFieldName));
        Assert.Null(rewrite.Field);
        Assert.Empty(plainPlan.Diagnostics);
        Assert.All(plainPlan.Commands, command => Assert.Null(command.Rewrite));
    }

    [Fact]
    public void Pending_rename_of_an_exact_lookup_field_renames_its_lookup_column_and_index_and_hashes_each_value_again()
    {
        var stored = ChangeOrderField(BaseModel(), 5, note => note with { Sensitive = true, ExactLookup = true });
        var renamed = ChangeOrderField(stored, 5, note => note with { Name = "memo" });
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.RenameField, null, "note", "memo", null));

        var plan = SchemaPlanner.Plan(renamed, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var table = EntityNaming.QualifiedTable(OrderTable);
        Assert.Equal(
            [
                $"ALTER TABLE {table} RENAME COLUMN {Quote("f_note")} TO {Quote("f_memo")}",
                $"ALTER TABLE {table} RENAME COLUMN {Quote("f_note_lookup")} TO {Quote("f_memo_lookup")}",
                $"UPDATE {table} AS t SET {Quote("f_memo")} = v.value FROM unnest(@ids, @values) AS v(id, value) WHERE t.\"id\" = v.id",
                $"UPDATE {table} AS t SET {Quote("f_memo_lookup")} = v.value FROM unnest(@ids, @values) AS v(id, value) WHERE t.\"id\" = v.id",
                $"ALTER INDEX \"entities\".{Quote(EntityNaming.Index(OrderTable, ["f_note_lookup"]))} RENAME TO {Quote(EntityNaming.Index(OrderTable, ["f_memo_lookup"]))}",
            ],
            plan.Statements);
        var hash = Assert.IsType<SensitiveRewrite>(plan.Commands[3].Rewrite);
        Assert.Equal(SensitiveRewriteKind.Hash, hash.Kind);
        Assert.Equal((_orderId, OrderTable, "f_memo", "f_memo_lookup", "memo"), (hash.EntityId, hash.Table, hash.Source, hash.Target, hash.FieldName));
    }

    [Fact]
    public void Pending_drop_field_of_an_exact_lookup_field_drops_its_lookup_column_and_index_with_it()
    {
        var stored = ChangeOrderField(BaseModel(), 5, note => note with { Sensitive = true, ExactLookup = true });
        var dropped = ChangeOrder(stored, fields => [.. fields.Where(field => field.Name != "note")]);
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.DropField, "note", null, null, null));

        var plan = SchemaPlanner.Plan(dropped, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var table = EntityNaming.QualifiedTable(OrderTable);
        Assert.Equal(
            [
                $"ALTER TABLE {table} DROP COLUMN {Quote("f_note")}",
                $"ALTER TABLE {table} DROP COLUMN {Quote("f_note_lookup")}",
            ],
            plan.Statements);
    }

    [Fact]
    public void Pending_drop_field_plans_no_index_drop_for_the_indexes_the_column_takes_with_it()
    {
        var stored = DeclareOrderIndexes(BaseModel(), new EntityIndexModel(["note"], false), new EntityIndexModel(["title", "note"], false));
        var dropped = ChangeOrder(stored, fields => [.. fields.Where(field => field.Name != "note")]);
        dropped = DeclareOrderIndexes(dropped);
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.DropField, "note", null, null, null));

        var plan = SchemaPlanner.Plan(dropped, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([$"ALTER TABLE {EntityNaming.QualifiedTable(OrderTable)} DROP COLUMN {Quote("f_note")}"], plan.Statements);
    }

    [Fact]
    public void New_table_creates_a_trigram_index_for_the_display_field_and_each_searchable_field_after_the_reference_index()
    {
        var customer = Customer();
        var order = Entity(
            _orderId,
            "Order",
            "entities/order.json",
            "title",
            Field("title", FieldType.Text, maxLength: 100),
            Field("note", FieldType.Text, searchable: true),
            Field("code", FieldType.Text),
            Field("customer", FieldType.Reference, target: customer));

        var plan = SchemaPlanner.Plan(Application(order), CatalogSnapshot.Empty, ProvisioningRecords.Empty);

        Assert.Empty(plan.Diagnostics);
        Assert.Equal(
            [
                CreateIndex(OrderTable, "f_customer"),
                CreateTrigramIndex(OrderTable, "f_title"),
                CreateTrigramIndex(OrderTable, "f_note"),
            ],
            plan.Statements.Where(statement => statement.StartsWith("CREATE INDEX", StringComparison.Ordinal)));
        Assert.Equal(
            $"""CREATE INDEX "{EntityNaming.TrigramIndex(OrderTable, "f_note")}" ON "entities"."{OrderTable}" USING gin (lower("f_note") public.gin_trgm_ops)""",
            CreateTrigramIndex(OrderTable, "f_note"));
    }

    [Fact]
    public void A_field_that_is_the_display_field_and_searchable_gets_one_trigram_index()
    {
        var order = Entity(_orderId, "Order", "entities/order.json", "Title", Field("title", FieldType.Text, searchable: true));

        var plan = SchemaPlanner.Plan(Application(order), CatalogSnapshot.Empty, ProvisioningRecords.Empty);

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([CreateTrigramIndex(OrderTable, "f_title")], plan.Statements.Where(statement => statement.StartsWith("CREATE INDEX", StringComparison.Ordinal)));
    }

    [Fact]
    public void Existing_table_drops_the_trigram_index_of_a_field_that_is_no_longer_searchable()
    {
        var stored = ChangeOrderField(BaseModel(), 5, field => field with { Searchable = true });
        var changed = ChangeOrderField(stored, 5, field => field with { Searchable = false });

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([$"DROP INDEX \"entities\".\"{EntityNaming.TrigramIndex(OrderTable, "f_note")}\""], plan.Statements);
    }

    [Fact]
    public void Existing_table_creates_the_trigram_index_of_a_field_that_becomes_searchable_and_defers_it_when_it_has_rows()
    {
        var stored = BaseModel();
        var changed = ChangeOrderField(stored, 5, field => field with { Searchable = true });

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([CreateTrigramIndex(OrderTable, "f_note")], plan.Statements);
        Assert.Equal([OrderTable], plan.Commands.Select(command => command.DeferrableOn));
    }

    [Fact]
    public void Pending_rename_renames_the_trigram_index_instead_of_dropping_and_creating_it()
    {
        var stored = ChangeOrderField(BaseModel(), 1, field => field with { Searchable = true });
        var renamed = ChangeOrder(stored, fields => [.. fields.Select(field => field.Name == "code" ? field with { Name = "number" } : field)]);
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.RenameField, null, "code", "number", null));

        var plan = SchemaPlanner.Plan(renamed, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var alter = $"ALTER TABLE {EntityNaming.QualifiedTable(OrderTable)}";
        Assert.Equal(
            [
                $"{alter} RENAME COLUMN {Quote("f_code")} TO {Quote("f_number")}",
                $"{alter} RENAME CONSTRAINT {Quote(EntityNaming.Unique(OrderTable, "f_code"))} TO {Quote(EntityNaming.Unique(OrderTable, "f_number"))}",
                $"ALTER INDEX \"entities\".{Quote(EntityNaming.TrigramIndex(OrderTable, "f_code"))} RENAME TO {Quote(EntityNaming.TrigramIndex(OrderTable, "f_number"))}",
            ],
            plan.Statements);
    }

    [Fact]
    public void Label_only_change_and_entity_rename_plan_nothing()
    {
        var model = BaseModel();
        var customer = Customer() with { Name = "Client", Label = new TextReference("client.label") };
        var changed = Application(
            customer,
            Order(customer) with
            {
                Label = new TextReference("order.renamed"),
                Fields = [.. Order(customer).Fields.Select(field => field with { Label = new TextReference($"order.{field.Name}") })],
            },
            Supplier());

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Empty(plan.Statements);
        Assert.Empty(plan.NewEntities);
        Assert.Empty(plan.NewEnumValues);
    }

    [Theory]
    [InlineData("widen length", """ALTER COLUMN "f_title" TYPE character varying(200)""")]
    [InlineData("widen to text", """ALTER COLUMN "f_title" TYPE text""")]
    [InlineData("drop required", """ALTER COLUMN "f_title" DROP NOT NULL""")]
    public void Compatible_column_change_is_applied_with_one_statement(string change, string statement)
    {
        var model = BaseModel();
        var changed = ChangeOrderField(model, 0, change switch
        {
            "widen length" => title => title with { MaxLength = 200 },
            "widen to text" => title => title with { MaxLength = null },
            _ => title => title with { Required = false },
        });

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([$"""ALTER TABLE "entities"."{OrderTable}" {statement}"""], plan.Statements);
    }

    [Fact]
    public void Dropping_unique_drops_the_unique_constraint()
    {
        var model = BaseModel();
        var changed = ChangeOrderField(model, 1, code => code with { Unique = false });

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([$"ALTER TABLE \"entities\".\"{OrderTable}\" DROP CONSTRAINT \"{EntityNaming.Unique(OrderTable, "f_code")}\""], plan.Statements);
    }

    [Fact]
    public void Reference_column_without_a_foreign_key_gets_one()
    {
        var model = BaseModel();
        var catalog = Catalog(model, hasRows: true);
        catalog = new CatalogSnapshot(
            [
                .. catalog.Tables.Select(table => table.Name != OrderTable
                    ? table
                    : table with { Columns = [.. table.Columns.Select(column => column.Name == "f_customer" ? column with { ReferencedTable = null } : column)] }),
            ]);

        var plan = SchemaPlanner.Plan(model, catalog, Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([ForeignKey(OrderTable, "f_customer", CustomerTable)], plan.Statements);
    }

    [Fact]
    public void File_field_is_a_uuid_column_with_a_foreign_key_to_the_files_table()
    {
        var model = BaseModel();
        var changed = ChangeOrder(model, fields => [.. fields, Field("receipt", FieldType.File)]);

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal(
            [
                $"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "f_receipt" uuid""",
                FileForeignKey(OrderTable, "f_receipt"),
            ],
            plan.Statements);
    }

    [Fact]
    public void New_table_with_a_file_field_has_a_uuid_column_and_a_foreign_key_to_the_files_table()
    {
        var model = ChangeOrder(BaseModel(), fields => [.. fields, Field("receipt", FieldType.File, required: true)]);

        var plan = SchemaPlanner.Plan(model, CatalogSnapshot.Empty, ProvisioningRecords.Empty);

        Assert.Empty(plan.Diagnostics);
        Assert.Contains(plan.Statements, statement => statement.StartsWith($"""CREATE TABLE "entities"."{OrderTable}" """, StringComparison.Ordinal)
            && statement.Contains("\"f_receipt\" uuid NOT NULL", StringComparison.Ordinal));
        Assert.Contains(FileForeignKey(OrderTable, "f_receipt"), plan.Statements);
    }

    [Fact]
    public void File_column_without_a_foreign_key_gets_one()
    {
        var model = ChangeOrder(BaseModel(), fields => [.. fields, Field("receipt", FieldType.File)]);
        var catalog = ChangeOrderColumns(Catalog(model, hasRows: true), columns => columns.Select(column => column.Name == "f_receipt" ? column with { ReferencedTable = null } : column));

        var plan = SchemaPlanner.Plan(model, catalog, Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([FileForeignKey(OrderTable, "f_receipt")], plan.Statements);
    }

    [Fact]
    public void File_column_with_its_foreign_key_plans_nothing()
    {
        var model = ChangeOrder(BaseModel(), fields => [.. fields, Field("receipt", FieldType.File)]);

        var plan = SchemaPlanner.Plan(model, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void Added_enum_value_is_recorded_without_statements()
    {
        var model = BaseModel();
        var changed = ChangeOrderField(model, 3, status => status with { Values = ["draft", "submitted", "Draft"] });

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Empty(plan.Statements);
        Assert.Empty(plan.NewEntities);
        Assert.Equal([new ProvisionedEnumValue(_orderId, "status", "Draft")], plan.NewEnumValues);
    }

    [Fact]
    public void Removed_field_is_reported_at_the_fields_naming_the_column()
    {
        var model = BaseModel();
        var changed = ChangeOrder(model, fields => [.. fields.Where(field => field.Name != "amount")]);

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.RemovedField, "entities/order.json", "/fields", _orderId),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.ResourceId));
        Assert.Contains("'f_amount'", diagnostic.Message, StringComparison.Ordinal);
        AssertNothingPlanned(plan);
    }

    [Theory]
    [InlineData("changed type", "/fields/4/type")]
    [InlineData("narrowed length", "/fields/0/maxLength")]
    [InlineData("text to limited length", "/fields/5/maxLength")]
    [InlineData("changed target", "/fields/2/target")]
    [InlineData("removed enum value", "/fields/3/values")]
    [InlineData("enum value changed case", "/fields/3/values")]
    [InlineData("required added to table with rows", "/fields/6/required")]
    [InlineData("existing field made required", "/fields/4/required")]
    [InlineData("existing field made unique", "/fields/4/unique")]
    [InlineData("enum to text", "/fields/3/type")]
    [InlineData("text to enum", "/fields/5/type")]
    [InlineData("type changed and made sensitive", "/fields/4/type")]
    [InlineData("text narrowed and made sensitive", "/fields/0/maxLength")]
    [InlineData("text to integer and made sensitive", "/fields/5/type")]
    [InlineData("sensitive and unique", "/fields/1/unique")]
    public void Incompatible_field_change_is_reported_at_the_field_property(string change, string path)
    {
        var model = BaseModel();
        var changed = change switch
        {
            "changed type" => ChangeOrderField(model, 4, amount => amount with { Type = FieldType.Decimal }),
            "narrowed length" => ChangeOrderField(model, 0, title => title with { MaxLength = 50 }),
            "text to limited length" => ChangeOrderField(model, 5, note => note with { MaxLength = 10 }),
            "changed target" => ChangeOrderField(model, 2, customer => customer with { Target = new EntityReference(_supplierId, "Supplier") }),
            "removed enum value" => ChangeOrderField(model, 3, status => status with { Values = ["draft", "approved"] }),
            "enum value changed case" => ChangeOrderField(model, 3, status => status with { Values = ["Draft", "submitted"] }),
            "required added to table with rows" => ChangeOrder(model, fields => [.. fields, Field("priority", FieldType.Integer, required: true)]),
            "existing field made required" => ChangeOrderField(model, 4, amount => amount with { Required = true }),
            "existing field made unique" => ChangeOrderField(model, 4, amount => amount with { Unique = true }),
            "enum to text" => ChangeOrderField(model, 3, status => status with { Type = FieldType.Text, Values = null }),
            "text to enum" => ChangeOrderField(model, 5, note => note with { Type = FieldType.Enum, Values = ["a"] }),
            "type changed and made sensitive" => ChangeOrderField(model, 4, amount => amount with { Type = FieldType.Decimal, Sensitive = true }),
            "text narrowed and made sensitive" => ChangeOrderField(model, 0, title => title with { MaxLength = 50, Sensitive = true }),
            "text to integer and made sensitive" => ChangeOrderField(model, 5, note => note with { Type = FieldType.Integer, Sensitive = true }),
            "sensitive and unique" => ChangeOrderField(model, 1, code => code with { Sensitive = true }),
            _ => throw new ArgumentOutOfRangeException(nameof(change)),
        };

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.IncompatibleFieldChange, "entities/order.json", path, _orderId),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.ResourceId));
        Assert.True(plan.HasErrors);
        AssertNothingPlanned(plan);
    }

    private static string AddStaging(string type) => $"""ALTER TABLE "entities"."{OrderTable}" ADD COLUMN "axis_sensitive" {type}""";

    private static string RewriteStaging(string cast = "") =>
        $"""UPDATE "entities"."{OrderTable}" AS t SET "axis_sensitive" = v.value{cast} FROM unnest(@ids, @values) AS v(id, value) WHERE t."id" = v.id""";

    private static string DropOrderColumn(string column) => $"""ALTER TABLE "entities"."{OrderTable}" DROP COLUMN {Quote(column)}""";

    private static string RenameStaging(string column) => $"""ALTER TABLE "entities"."{OrderTable}" RENAME COLUMN "axis_sensitive" TO {Quote(column)}""";

    [Fact]
    public void Field_that_becomes_sensitive_gets_a_bytea_column_that_activation_fills_before_it_replaces_the_plain_one()
    {
        var stored = BaseModel();
        var changed = ChangeOrderField(stored, 5, note => note with { Sensitive = true });

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([AddStaging("bytea"), RewriteStaging(), DropOrderColumn("f_note"), RenameStaging("f_note")], plan.Statements);
        var rewrite = Assert.IsType<SensitiveRewrite>(plan.Commands[1].Rewrite);
        Assert.Equal(SensitiveRewriteKind.Encrypt, rewrite.Kind);
        Assert.Equal((_orderId, OrderTable, "f_note", "axis_sensitive", "note"), (rewrite.EntityId, rewrite.Table, rewrite.Source, rewrite.Target, rewrite.FieldName));
        Assert.Equal(changed.Entities.First(entity => entity.Id == _orderId).Fields[5], rewrite.Field);
        Assert.Equal(1, plan.Commands.Count(command => command.Rewrite is not null));
    }

    [Fact]
    public void Index_over_a_column_that_becomes_sensitive_is_not_dropped_again()
    {
        var stored = DeclareOrderIndexes(BaseModel(), new EntityIndexModel(["note"], false));
        var changed = ChangeOrderField(DeclareOrderIndexes(stored), 5, note => note with { Sensitive = true });
        var catalog = Catalog(stored, hasRows: true);
        Assert.Contains(catalog.Tables.First(table => table.Name == OrderTable).Indexes, index => index.Columns.Contains("f_note"));

        var plan = SchemaPlanner.Plan(changed, catalog, Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([AddStaging("bytea"), RewriteStaging(), DropOrderColumn("f_note"), RenameStaging("f_note")], plan.Statements);
    }

    [Fact]
    public void Unique_constraint_of_a_column_that_becomes_sensitive_goes_with_the_column()
    {
        var stored = BaseModel();
        var changed = ChangeOrderField(stored, 1, code => code with { Sensitive = true, Unique = false });

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([AddStaging("bytea"), RewriteStaging(), DropOrderColumn("f_code"), RenameStaging("f_code")], plan.Statements);
    }

    [Fact]
    public void Text_field_that_becomes_sensitive_may_widen_at_the_same_time()
    {
        var stored = BaseModel();
        var changed = ChangeOrderField(stored, 0, title => title with { MaxLength = 200, Sensitive = true });

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal(SensitiveRewriteKind.Encrypt, plan.Commands[1].Rewrite!.Kind);
        Assert.Contains($"""ALTER TABLE "entities"."{OrderTable}" ALTER COLUMN "f_title" SET NOT NULL""", plan.Statements);
    }

    [Fact]
    public void Required_field_that_becomes_sensitive_keeps_its_not_null_and_one_that_was_not_required_cannot_become_required()
    {
        var stored = BaseModel();

        var kept = SchemaPlanner.Plan(ChangeOrderField(stored, 0, title => title with { Sensitive = true }), Catalog(stored, hasRows: true), Models.Records(stored));
        var refused = SchemaPlanner.Plan(ChangeOrderField(stored, 5, note => note with { Sensitive = true, Required = true }), Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(kept.Diagnostics);
        Assert.Equal(
            [AddStaging("bytea"), RewriteStaging(), DropOrderColumn("f_title"), RenameStaging("f_title"), $"""ALTER TABLE "entities"."{OrderTable}" ALTER COLUMN "f_title" SET NOT NULL"""],
            kept.Statements);
        var diagnostic = Assert.Single(refused.Diagnostics);
        Assert.Equal((DiagnosticCodes.IncompatibleFieldChange, "/fields/5/required"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void Field_that_stops_being_sensitive_gets_a_column_of_its_type_that_activation_fills_before_it_replaces_the_bytea_one()
    {
        var stored = ChangeOrderField(BaseModel(), 5, note => note with { Sensitive = true });
        var changed = ChangeOrderField(stored, 5, note => note with { Sensitive = false });

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([AddStaging("text"), RewriteStaging("::text"), DropOrderColumn("f_note"), RenameStaging("f_note")], plan.Statements);
        var rewrite = Assert.IsType<SensitiveRewrite>(plan.Commands[1].Rewrite);
        Assert.Equal(SensitiveRewriteKind.Decrypt, rewrite.Kind);
        Assert.Equal(("f_note", "axis_sensitive", "note"), (rewrite.Source, rewrite.Target, rewrite.FieldName));
    }

    [Theory]
    [InlineData(4, "bigint", "::bigint")]
    [InlineData(0, "character varying(100)", "::text")]
    public void Decrypted_values_are_cast_to_the_type_of_the_field_and_a_limited_text_takes_them_as_text(int index, string type, string cast)
    {
        var stored = ChangeOrderField(BaseModel(), index, field => field with { Sensitive = true });
        var changed = BaseModel();

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        Assert.Empty(plan.Diagnostics);
        var column = EntityNaming.Column(changed.Entities.First(entity => entity.Id == _orderId).Fields[index].Name);
        Assert.Equal(AddStaging(type), plan.Statements[0]);
        Assert.Equal(RewriteStaging(cast), plan.Statements[1]);
        Assert.Equal(RenameStaging(column), plan.Statements[3]);
    }

    [Fact]
    public void Field_that_stops_being_sensitive_and_becomes_unique_is_refused()
    {
        var stored = ChangeOrderField(BaseModel(), 4, amount => amount with { Sensitive = true });
        var changed = ChangeOrderField(BaseModel(), 4, amount => amount with { Unique = true });

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored));

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal((DiagnosticCodes.IncompatibleFieldChange, "/fields/4/unique"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void Pending_convert_of_a_field_that_becomes_sensitive_adds_nothing_to_the_flip()
    {
        var stored = BaseModel();
        var changed = ChangeOrderField(stored, 5, note => note with { Sensitive = true });
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Convert, "note", null, null, "note"));

        var plan = SchemaPlanner.Plan(changed, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([AddStaging("bytea"), RewriteStaging(), DropOrderColumn("f_note"), RenameStaging("f_note")], plan.Statements);
    }

    [Fact]
    public void Removed_enum_values_are_listed_in_one_diagnostic()
    {
        var model = ChangeOrderField(BaseModel(), 3, status => status with { Values = ["draft", "submitted", "approved"] });
        var changed = ChangeOrderField(model, 3, status => status with { Values = ["draft"] });

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal("/fields/3/values", diagnostic.Path);
        Assert.Contains("'submitted', 'approved'", diagnostic.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Recorded_entity_missing_from_the_model_is_reported_at_the_manifest()
    {
        var model = BaseModel();
        var changed = model with { Entities = [.. model.Entities.Where(entity => entity.Id != _supplierId)] };

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.RemovedEntity, "application.json", "", _supplierId),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.ResourceId));
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void Entities_recorded_for_another_application_are_not_reported()
    {
        var model = BaseModel();
        var otherId = Guid.Parse("44444444-4444-4444-8444-444444444444");
        var records = Models.Records(model);
        records = records with { Entities = [.. records.Entities, new ProvisionedEntity(otherId, Guid.NewGuid(), EntityNaming.Table(otherId))] };

        var plan = SchemaPlanner.Plan(model, Catalog(model, hasRows: true), records);

        Assert.Empty(plan.Diagnostics);
        Assert.Empty(plan.Statements);
    }

    [Fact]
    public void Entity_id_recorded_for_another_application_is_reported_at_the_entity_id()
    {
        var model = BaseModel();
        var records = Models.Records(model);
        records = records with
        {
            Entities = [.. records.Entities.Select(recorded => recorded.EntityId == _orderId ? recorded with { ApplicationId = Guid.NewGuid() } : recorded)],
        };

        var plan = SchemaPlanner.Plan(model, Catalog(model, hasRows: true), records);

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.EntityOwnedByOtherApplication, "entities/order.json", "/id", _orderId),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.ResourceId));
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void Several_problems_are_all_reported_in_diagnostic_order()
    {
        var model = BaseModel();
        var changed = ChangeOrder(model, fields => [fields[0] with { MaxLength = 10 }, fields[1], fields[2], fields[3], fields[4] with { Unique = true }]);

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Equal(
            [
                (DiagnosticCodes.RemovedField, "/fields"),
                (DiagnosticCodes.IncompatibleFieldChange, "/fields/0/maxLength"),
                (DiagnosticCodes.IncompatibleFieldChange, "/fields/4/unique"),
            ],
            plan.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.Path)));
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void Empty_catalog_creates_a_child_table_with_owner_and_position_and_a_cascading_foreign_key_last()
    {
        var model = ChildModel();

        var plan = SchemaPlanner.Plan(model, CatalogSnapshot.Empty, ProvisioningRecords.Empty);

        Assert.Empty(plan.Diagnostics);
        Assert.Equal(
            [
                $"""CREATE TABLE "entities"."{OrderTable}" ("id" uuid NOT NULL, "version" bigint NOT NULL DEFAULT 1, "computed_release_id" uuid, "created_at" timestamp with time zone NOT NULL DEFAULT now(), "created_by" text NOT NULL DEFAULT 'system', "updated_at" timestamp with time zone NOT NULL DEFAULT now(), "updated_by" text NOT NULL DEFAULT 'system', "f_title" character varying(100) NOT NULL, CONSTRAINT "pk_{OrderTable}" PRIMARY KEY ("id"))""",
                $"""CREATE TABLE "entities"."{LineTable}" ("id" uuid NOT NULL, "owner_id" uuid NOT NULL, "position" integer NOT NULL, "f_description" text, "f_quantity" bigint NOT NULL, CONSTRAINT "pk_{LineTable}" PRIMARY KEY ("id"))""",
                CreateIndex(LineTable, "owner_id"),
                OwnerForeignKey(LineTable, OrderTable),
            ],
            plan.Statements);
        Assert.Equal(
            [new ProvisionedEntity(_orderId, Models.ApplicationId, OrderTable), new ProvisionedEntity(_lineId, Models.ApplicationId, LineTable)],
            plan.NewEntities);
    }

    [Fact]
    public void Child_collection_added_to_a_table_with_rows_creates_only_the_child_table_and_its_foreign_key()
    {
        var model = BaseModel();
        var line = Line();
        var changed = ChangeOrder(model, fields => [.. fields, Field("lines", FieldType.ChildCollection, target: line)]);
        changed = changed with { Entities = [.. changed.Entities, line] };

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal(
            [
                $"""CREATE TABLE "entities"."{LineTable}" ("id" uuid NOT NULL, "owner_id" uuid NOT NULL, "position" integer NOT NULL, "f_description" text, "f_quantity" bigint NOT NULL, CONSTRAINT "pk_{LineTable}" PRIMARY KEY ("id"))""",
                CreateIndex(LineTable, "owner_id"),
                OwnerForeignKey(LineTable, OrderTable),
            ],
            plan.Statements);
        Assert.Equal([new ProvisionedEntity(_lineId, Models.ApplicationId, LineTable)], plan.NewEntities);
    }

    [Fact]
    public void Unchanged_child_table_plans_nothing()
    {
        var model = ChildModel();

        var plan = SchemaPlanner.Plan(model, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void Child_table_whose_owner_column_has_no_foreign_key_gets_one()
    {
        var model = ChildModel();
        var catalog = ChangeColumns(
            Catalog(model, hasRows: true),
            LineTable,
            columns => columns.Select(column => column.Name == EntityNaming.OwnerColumn ? column with { ReferencedTable = null } : column));

        var plan = SchemaPlanner.Plan(model, catalog, Models.Records(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([OwnerForeignKey(LineTable, OrderTable)], plan.Statements);
    }

    [Fact]
    public void Existing_table_that_becomes_a_child_table_is_reported_at_the_owner_target()
    {
        // Supplier already has a table, so it has no owner column.
        var model = BaseModel();
        var changed = ChangeOrder(model, fields => [.. fields, Field("suppliers", FieldType.ChildCollection, target: Supplier())]);

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: false), Models.Records(model));

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.IncompatibleFieldChange, "entities/order.json", "/fields/6/target", _orderId),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.ResourceId));
        Assert.Contains("'Supplier'", diagnostic.Message, StringComparison.Ordinal);
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void Child_table_that_changes_its_owner_is_reported_at_the_new_owner_target()
    {
        var model = ChildModel();
        var customer = Customer();
        var changed = model with
        {
            Entities =
            [
                Order(customer) with { Fields = [Field("title", FieldType.Text, required: true, maxLength: 100)] },
                customer with { Fields = [.. customer.Fields, Field("lines", FieldType.ChildCollection, target: Line())] },
                Line(),
            ],
        };
        var catalog = new CatalogSnapshot([.. Catalog(model, hasRows: true).Tables, .. Catalog(Application(customer), hasRows: true).Tables]);
        var records = new ProvisioningRecords([.. Models.Records(model).Entities, .. Models.Records(Application(customer)).Entities], []);

        var plan = SchemaPlanner.Plan(changed, catalog, records);

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.IncompatibleFieldChange, "entities/customer.json", "/fields/1/target", _customerId),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.ResourceId));
        Assert.Contains("'Customer'", diagnostic.Message, StringComparison.Ordinal);
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void Entity_that_stops_being_a_child_reports_its_owner_and_position_columns_as_removed_fields()
    {
        var model = ChildModel();
        var changed = model with
        {
            Entities = [.. model.Entities.Select(entity => entity.Id == _orderId ? entity with { Fields = [entity.Fields[1]] } : entity)],
        };

        var plan = SchemaPlanner.Plan(changed, Catalog(model, hasRows: true), Models.Records(model));

        Assert.Equal(
            [(DiagnosticCodes.RemovedField, "entities/line.json"), (DiagnosticCodes.RemovedField, "entities/line.json")],
            plan.Diagnostics.Select(diagnostic => (diagnostic.Code, diagnostic.File)));
        Assert.Contains("'owner_id'", plan.Diagnostics[0].Message + plan.Diagnostics[1].Message, StringComparison.Ordinal);
        Assert.Contains("'position'", plan.Diagnostics[0].Message + plan.Diagnostics[1].Message, StringComparison.Ordinal);
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void Pending_rename_renames_the_column_and_its_constraints_and_the_recorded_enum_values_before_the_additive_changes()
    {
        var stored = BaseModel();
        var renamed = ChangeOrder(stored, fields => [.. fields.Select(field => field.Name switch
        {
            "code" => field with { Name = "number" },
            "customer" => field with { Name = "buyer" },
            "status" => field with { Name = "state" },
            _ => field,
        }), Field("priority", FieldType.Integer)]);
        var migration = Migration(
            "Order",
            new MigrationChangeModel(MigrationChangeType.RenameField, null, "code", "number", null),
            new MigrationChangeModel(MigrationChangeType.RenameField, null, "customer", "buyer", null),
            new MigrationChangeModel(MigrationChangeType.RenameField, null, "status", "state", null));

        var plan = SchemaPlanner.Plan(renamed, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var alter = $"ALTER TABLE {EntityNaming.QualifiedTable(OrderTable)}";
        Assert.Equal(
            [
                $"{alter} RENAME COLUMN {Quote("f_code")} TO {Quote("f_number")}",
                $"{alter} RENAME CONSTRAINT {Quote(EntityNaming.Unique(OrderTable, "f_code"))} TO {Quote(EntityNaming.Unique(OrderTable, "f_number"))}",
                $"{alter} RENAME COLUMN {Quote("f_customer")} TO {Quote("f_buyer")}",
                $"{alter} RENAME CONSTRAINT {Quote(EntityNaming.ForeignKey(OrderTable, "f_customer"))} TO {Quote(EntityNaming.ForeignKey(OrderTable, "f_buyer"))}",
                $"ALTER INDEX \"entities\".{Quote(EntityNaming.Index(OrderTable, ["f_customer"]))} RENAME TO {Quote(EntityNaming.Index(OrderTable, ["f_buyer"]))}",
                $"{alter} RENAME COLUMN {Quote("f_status")} TO {Quote("f_state")}",
                $"{alter} ADD COLUMN {Quote("f_priority")} bigint",
            ],
            plan.Statements);
        Assert.Equal(
            [
                new MigrationRecordChange(MigrationChangeType.RenameField, _orderId, "code", "number"),
                new MigrationRecordChange(MigrationChangeType.RenameField, _orderId, "customer", "buyer"),
                new MigrationRecordChange(MigrationChangeType.RenameField, _orderId, "status", "state"),
            ],
            plan.RecordChanges);
        Assert.Equal([(_orderId, "code"), (_orderId, "customer"), (_orderId, "status")], DestructiveTargets(plan));
        Assert.Empty(plan.NewEnumValues);
    }

    [Fact]
    public void Pending_drop_field_drops_the_column_without_cascade_and_the_recorded_enum_values()
    {
        var stored = BaseModel();
        var dropped = ChangeOrder(stored, fields => [.. fields.Where(field => field.Name is not ("note" or "status"))]);
        var migration = Migration(
            "Order",
            new MigrationChangeModel(MigrationChangeType.DropField, "note", null, null, null),
            new MigrationChangeModel(MigrationChangeType.DropField, "status", null, null, null));

        var plan = SchemaPlanner.Plan(dropped, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal(
            [
                $"ALTER TABLE {EntityNaming.QualifiedTable(OrderTable)} DROP COLUMN {Quote("f_note")}",
                $"ALTER TABLE {EntityNaming.QualifiedTable(OrderTable)} DROP COLUMN {Quote("f_status")}",
            ],
            plan.Statements);
        Assert.Equal(
            [
                new MigrationRecordChange(MigrationChangeType.DropField, _orderId, "note", null),
                new MigrationRecordChange(MigrationChangeType.DropField, _orderId, "status", null),
            ],
            plan.RecordChanges);
        Assert.Equal([(_orderId, "note"), (_orderId, "status")], DestructiveTargets(plan));
    }

    [Fact]
    public void Pending_drop_entity_drops_the_child_table_first_without_cascade_and_records_both_entities()
    {
        var stored = ChildModel();
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.DropEntity, null, null, null, null));

        var plan = SchemaPlanner.Plan(Application(), Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        Assert.Equal([$"DROP TABLE {EntityNaming.QualifiedTable(LineTable)}", $"DROP TABLE {EntityNaming.QualifiedTable(OrderTable)}"], plan.Statements);
        Assert.Equal(
            [
                new MigrationRecordChange(MigrationChangeType.DropEntity, _lineId, null, null),
                new MigrationRecordChange(MigrationChangeType.DropEntity, _orderId, null, null),
            ],
            plan.RecordChanges);
        Assert.Equal([(_lineId, null), (_orderId, null)], DestructiveTargets(plan));
    }

    [Fact]
    public void Pending_changes_that_do_not_fit_the_stored_schema_are_skipped_and_what_is_left_is_still_reported()
    {
        var stored = BaseModel();
        var removed = ChangeOrder(stored, fields => [.. fields.Where(field => field.Name != "note")]);
        var migration = Migration(
            "Order",
            new MigrationChangeModel(MigrationChangeType.RenameField, null, "missing", "other", null),
            new MigrationChangeModel(MigrationChangeType.RenameField, null, "note", "amount", null),
            new MigrationChangeModel(MigrationChangeType.DropField, "missing", null, null, null));

        var plan = SchemaPlanner.Plan(removed, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal((DiagnosticCodes.RemovedField, "entities/order.json"), (diagnostic.Code, diagnostic.File));
        AssertNothingPlanned(plan);
        Assert.Empty(plan.RecordChanges);
        Assert.Empty(plan.DestructiveChanges);
    }

    [Fact]
    public void Pending_change_of_an_entity_without_a_stored_table_is_skipped()
    {
        var model = BaseModel();
        var migration = Migration(
            "Order",
            new MigrationChangeModel(MigrationChangeType.RenameField, null, "note", "remark", null),
            new MigrationChangeModel(MigrationChangeType.DropEntity, null, null, null, null));

        var plan = SchemaPlanner.Plan(model, CatalogSnapshot.Empty, ProvisioningRecords.Empty, [migration], StoredIds(model));

        Assert.Empty(plan.Diagnostics);
        Assert.Empty(plan.RecordChanges);
        Assert.Empty(plan.DestructiveChanges);
        Assert.Equal(model.Entities.Count, plan.Statements.Count(statement => statement.StartsWith("CREATE TABLE", StringComparison.Ordinal)));
        Assert.DoesNotContain(plan.Statements, statement => statement.Contains("RENAME", StringComparison.Ordinal) || statement.StartsWith("DROP", StringComparison.Ordinal));
    }

    [Fact]
    public void Pending_convert_of_a_changed_type_stages_the_value_casts_it_and_changes_the_column_type()
    {
        var stored = BaseModel();
        var release = ChangeOrderField(stored, 5, field => field with { Type = FieldType.Integer });
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Convert, "note", null, null, "note"));

        var plan = SchemaPlanner.Plan(release, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var table = EntityNaming.QualifiedTable(OrderTable);
        Assert.Equal(
            [
                $"ALTER TABLE {table} ADD COLUMN {Quote("axis_convert")} bigint",
                $"UPDATE {table} SET {Quote("axis_convert")} = ({Quote("f_note")})::bigint, {Quote("version")} = {Quote("version")} + 1, {Quote("computed_release_id")} = NULL",
                $"ALTER TABLE {table} ALTER COLUMN {Quote("f_note")} TYPE bigint USING {Quote("axis_convert")}",
                $"ALTER TABLE {table} DROP COLUMN {Quote("axis_convert")}",
            ],
            plan.Statements);
        Assert.All(plan.Commands, command => Assert.Equal(new ConvertTarget(migration.Id, "migrations/0001-order.json", 0, "note", false), command.Convert));
        Assert.Equal([(_orderId, "note")], DestructiveTargets(plan));
    }

    [Fact]
    public void Pending_convert_to_a_limited_text_casts_to_text_so_a_long_value_fails_instead_of_truncating()
    {
        var stored = BaseModel();
        var release = ChangeOrderField(stored, 5, field => field with { MaxLength = 5 });
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Convert, "note", null, null, "note"));

        var plan = SchemaPlanner.Plan(release, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var table = EntityNaming.QualifiedTable(OrderTable);
        Assert.Equal($"ALTER TABLE {table} ADD COLUMN {Quote("axis_convert")} character varying(5)", plan.Statements[0]);
        Assert.Contains("::text", plan.Statements[1], StringComparison.Ordinal);
        Assert.Equal($"ALTER TABLE {table} ALTER COLUMN {Quote("f_note")} TYPE character varying(5) USING {Quote("axis_convert")}", plan.Statements[2]);
    }

    [Fact]
    public void Pending_convert_of_removed_enum_values_updates_only_rows_holding_them_and_records_the_removal()
    {
        var stored = BaseModel();
        var release = ChangeOrderField(stored, 3, field => field with { Values = ["draft"] });
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Convert, "status", null, null, "'draft'"));

        var plan = SchemaPlanner.Plan(release, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var table = EntityNaming.QualifiedTable(OrderTable);
        var statement = Assert.Single(plan.Statements);
        Assert.Equal(
            $"WITH converted AS (UPDATE {table} SET {Quote("f_status")} = @f0, {Quote("version")} = {Quote("version")} + 1, {Quote("computed_release_id")} = NULL WHERE {Quote("f_status")} IN (@r0) RETURNING {Quote("f_status")}) "
            + $"SELECT count(*) FROM converted WHERE {Quote("f_status")} IS NOT NULL AND {Quote("f_status")} NOT IN (@k0)",
            statement);
        var command = plan.Commands[0];
        Assert.Equal(
            [
                new SqlValue("f0", ExpressionTypeKind.Text, "draft"),
                new SqlValue("r0", ExpressionTypeKind.Text, "submitted"),
                new SqlValue("k0", ExpressionTypeKind.Text, "draft"),
            ],
            command.Parameters);
        Assert.Equal(new ConvertTarget(migration.Id, "migrations/0001-order.json", 0, "status", true), command.Convert);
        var change = Assert.Single(plan.RecordChanges);
        Assert.Equal((MigrationChangeType.Convert, _orderId, "status"), (change.Type, change.EntityId, change.Field));
        Assert.Equal(["submitted"], change.Values);
        Assert.Empty(plan.NewEnumValues);
    }

    [Fact]
    public void Removed_enum_values_without_a_convert_are_still_reported()
    {
        var stored = BaseModel();
        var release = ChangeOrderField(stored, 3, field => field with { Values = ["draft"] });

        var plan = SchemaPlanner.Plan(release, Catalog(stored, hasRows: true), Models.Records(stored));

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal((DiagnosticCodes.IncompatibleFieldChange, "/fields/3/values"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void Pending_convert_on_a_child_entity_changes_the_owners_version_and_stamp()
    {
        var stored = ChildModel();
        var migration = Migration("Line", new MigrationChangeModel(MigrationChangeType.Convert, "description", null, null, "description"));
        var release = ChangeLineField(stored, "description", field => field with { Type = FieldType.Integer });
        var catalog = ChangeColumns(Catalog(stored, hasRows: true), LineTable, columns => columns.Select(column => column.Name == "f_description" ? column with { Type = "text" } : column));

        var plan = SchemaPlanner.Plan(release, catalog, Models.Records(stored), [migration], StoredIds(stored));

        Assert.DoesNotContain(plan.Diagnostics, diagnostic => diagnostic.Code == "AXC0175");
        var line = EntityNaming.QualifiedTable(LineTable);
        var order = EntityNaming.QualifiedTable(OrderTable);
        Assert.Contains(
            $"WITH converted AS (UPDATE {line} SET {Quote("axis_convert")} = ({Quote("f_description")})::bigint RETURNING {Quote("owner_id")}) "
            + $"UPDATE {order} SET {Quote("version")} = {Quote("version")} + 1, {Quote("computed_release_id")} = NULL WHERE {Quote("id")} IN (SELECT {Quote("owner_id")} FROM converted)",
            plan.Statements);
        Assert.Equal([_orderId], plan.RecomputedEntityIds);
    }

    [Fact]
    public void Pending_convert_of_a_field_a_computed_field_reads_is_planned_and_clears_the_stamp()
    {
        var amount = Field("amount", FieldType.Integer);
        var stored = ChangeOrder(
            BaseModel(),
            fields => [.. fields.Where(field => field.Name != "amount"), amount, Computed(Field("doubled", FieldType.Integer), "amount * 2", [amount])]);
        var release = ChangeOrder(stored, fields => [.. fields.Select(field => field.Name == "amount" ? field with { Type = FieldType.Decimal, Precision = 10, Scale = 2 } : field)]);
        var catalog = ChangeOrderColumns(Catalog(stored, hasRows: true), columns => columns.Select(column => column.Name == "f_amount" ? column with { Type = "bigint" } : column));
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Convert, "amount", null, null, "amount"));

        var plan = SchemaPlanner.Plan(release, catalog, Models.Records(stored), [migration], StoredIds(stored));

        Assert.DoesNotContain(plan.Diagnostics, diagnostic => diagnostic.Code == "AXC0175");
        Assert.Contains(
            plan.Statements,
            statement => statement.StartsWith("UPDATE", StringComparison.Ordinal)
                && statement.Contains($"{Quote("version")} = {Quote("version")} + 1, {Quote("computed_release_id")} = NULL", StringComparison.Ordinal));
        Assert.Equal([_orderId], plan.RecomputedEntityIds);
    }

    [Fact]
    public void Pending_fill_of_an_existing_nullable_column_plans_the_fill_then_not_null_when_the_field_becomes_required()
    {
        var stored = BaseModel();
        var release = ChangeOrderField(stored, 4, field => field with { Required = true });
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Fill, "amount", null, null, "0"));

        var plan = SchemaPlanner.Plan(release, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var table = EntityNaming.QualifiedTable(OrderTable);
        Assert.Equal(
            [
                $"WITH filled AS (UPDATE {table} SET {Quote("f_amount")} = @f0, {Quote("version")} = {Quote("version")} + 1, {Quote("computed_release_id")} = NULL WHERE {Quote("f_amount")} IS NULL RETURNING {Quote("f_amount")}) SELECT count(*) FROM filled WHERE {Quote("f_amount")} IS NULL",
                $"ALTER TABLE {table} ALTER COLUMN {Quote("f_amount")} SET NOT NULL",
            ],
            plan.Statements);
        var fill = plan.Commands[0];
        Assert.Equal([new SqlValue("f0", ExpressionTypeKind.Integer, 0L)], fill.Parameters);
        Assert.Equal(new FillTarget(migration.Id, "migrations/0001-order.json", 0, "amount"), fill.Fill);
        Assert.Empty(plan.DestructiveChanges);
        Assert.Null(plan.Commands[1].Fill);
    }

    [Theory]
    [InlineData("Asia/Ho_Chi_Minh")]
    [InlineData("UTC")]
    public void Pending_fill_with_today_converts_in_the_applications_time_zone(string zoneId)
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById(zoneId);
        var stored = BaseModel();
        var release = ChangeOrder(stored, fields => [.. fields, Field("due", FieldType.Date, required: true)]) with { TimeZone = zone };
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Fill, "due", null, null, "today()"));

        var plan = SchemaPlanner.Plan(release, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var fill = Assert.Single(plan.Commands, command => command.Fill is not null);
        Assert.Contains("AT TIME ZONE @f0", fill.Sql, StringComparison.Ordinal);
        Assert.Equal([new SqlValue("f0", ExpressionTypeKind.Text, zone.Id)], fill.Parameters);
    }

    [Fact]
    public void Pending_fill_of_a_missing_required_enum_column_adds_it_without_not_null_then_fills_it_then_makes_it_not_null()
    {
        var stored = BaseModel();
        var release = ChangeOrder(stored, fields => [.. fields, Field("level", FieldType.Enum, required: true, values: ["low", "high"])]);
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Fill, "level", null, null, "'low'"));

        var plan = SchemaPlanner.Plan(release, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var table = EntityNaming.QualifiedTable(OrderTable);
        Assert.Equal(
            [
                $"ALTER TABLE {table} ADD COLUMN {Quote("f_level")} text",
                $"WITH filled AS (UPDATE {table} SET {Quote("f_level")} = @f0, {Quote("version")} = {Quote("version")} + 1, {Quote("computed_release_id")} = NULL WHERE {Quote("f_level")} IS NULL RETURNING {Quote("f_level")}) SELECT count(*) FROM filled WHERE {Quote("f_level")} IS NULL",
                $"ALTER TABLE {table} ALTER COLUMN {Quote("f_level")} SET NOT NULL",
            ],
            plan.Statements);
        Assert.Equal(
            [new ProvisionedEnumValue(_orderId, "level", "low"), new ProvisionedEnumValue(_orderId, "level", "high")],
            plan.NewEnumValues);
    }

    [Fact]
    public void Pending_fill_of_a_missing_unique_column_adds_its_constraint_after_the_fill()
    {
        var stored = BaseModel();
        var release = ChangeOrder(stored, fields => [.. fields, Field("tag", FieldType.Text, unique: true, maxLength: 10)]);
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Fill, "tag", null, null, "code"));

        var plan = SchemaPlanner.Plan(release, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var table = EntityNaming.QualifiedTable(OrderTable);
        Assert.Equal(
            [
                $"ALTER TABLE {table} ADD COLUMN {Quote("f_tag")} character varying(10)",
                $"WITH filled AS (UPDATE {table} SET {Quote("f_tag")} = {Quote("f_code")}, {Quote("version")} = {Quote("version")} + 1, {Quote("computed_release_id")} = NULL WHERE {Quote("f_tag")} IS NULL RETURNING {Quote("f_tag")}) SELECT count(*) FROM filled WHERE {Quote("f_tag")} IS NULL",
                $"ALTER TABLE {table} ADD CONSTRAINT {Quote(EntityNaming.Unique(OrderTable, "f_tag"))} UNIQUE ({Quote("f_tag")})",
            ],
            plan.Statements);
    }

    [Fact]
    public void Pending_fill_value_that_names_a_field_without_a_column_gives_an_unknown_field_diagnostic_at_the_value()
    {
        var stored = BaseModel();
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Fill, "note", null, null, "missing"));

        var plan = SchemaPlanner.Plan(stored, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.UnknownMigrationField, "migrations/0001-order.json", "/changes/0/value"),
            (diagnostic.Code, diagnostic.File, diagnostic.Path));
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void Pending_fill_of_a_field_the_release_no_longer_has_and_the_table_lacks_is_skipped()
    {
        var stored = BaseModel();
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Fill, "gone", null, null, "0"));

        var plan = SchemaPlanner.Plan(stored, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        AssertNothingPlanned(plan);
    }

    [Fact]
    public void Existing_required_field_without_a_fill_still_cannot_become_required()
    {
        var stored = BaseModel();
        var release = ChangeOrderField(stored, 4, field => field with { Required = true });

        var plan = SchemaPlanner.Plan(release, Catalog(stored, hasRows: true), Models.Records(stored));

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal((DiagnosticCodes.IncompatibleFieldChange, "/fields/4/required"), (diagnostic.Code, diagnostic.Path));
    }

    [Fact]
    public void Pending_fill_on_a_child_entity_plans_the_fill_and_changes_the_owners_version_and_stamp()
    {
        var stored = ChildModel();
        var migration = Migration("Line", new MigrationChangeModel(MigrationChangeType.Fill, "description", null, null, "'x'"));

        var plan = SchemaPlanner.Plan(stored, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.DoesNotContain(plan.Diagnostics, diagnostic => diagnostic.Code == "AXC0175");
        Assert.Empty(plan.Diagnostics);
        var line = EntityNaming.QualifiedTable(LineTable);
        var order = EntityNaming.QualifiedTable(OrderTable);
        var statement = Assert.Single(plan.Statements);
        Assert.Equal(
            $"WITH filled AS (UPDATE {line} SET {Quote("f_description")} = @f0 WHERE {Quote("f_description")} IS NULL RETURNING {Quote("owner_id")}, {Quote("f_description")}), "
            + $"owners AS (UPDATE {order} SET {Quote("version")} = {Quote("version")} + 1, {Quote("computed_release_id")} = NULL WHERE {Quote("id")} IN (SELECT {Quote("owner_id")} FROM filled)) "
            + $"SELECT count(*) FROM filled WHERE {Quote("f_description")} IS NULL",
            statement);
        Assert.Equal(new FillTarget(migration.Id, "migrations/0001-order.json", 0, "description"), plan.Commands[0].Fill);
        Assert.Equal([_orderId], plan.RecomputedEntityIds);
    }

    [Fact]
    public void Pending_fill_of_a_field_a_computed_field_reads_is_planned_and_clears_the_stamp()
    {
        var amount = Field("amount", FieldType.Integer);
        var stored = ChangeOrder(
            BaseModel(),
            fields => [.. fields.Where(field => field.Name != "amount"), amount, Computed(Field("doubled", FieldType.Integer), "amount * 2", [amount])]);
        var migration = Migration("Order", new MigrationChangeModel(MigrationChangeType.Fill, "amount", null, null, "0"));

        var plan = SchemaPlanner.Plan(stored, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.Empty(plan.Diagnostics);
        var table = EntityNaming.QualifiedTable(OrderTable);
        Assert.Equal(
            $"WITH filled AS (UPDATE {table} SET {Quote("f_amount")} = @f0, {Quote("version")} = {Quote("version")} + 1, {Quote("computed_release_id")} = NULL WHERE {Quote("f_amount")} IS NULL RETURNING {Quote("f_amount")}) SELECT count(*) FROM filled WHERE {Quote("f_amount")} IS NULL",
            Assert.Single(plan.Statements));
        Assert.Equal([_orderId], plan.RecomputedEntityIds);
    }

    [Fact]
    public void Pending_fill_followed_by_a_rename_of_a_field_a_computed_field_reads_is_planned()
    {
        var stored = BaseModel();
        var gross = Field("gross", FieldType.Integer);
        var release = ChangeOrder(BaseModel(), fields => [.. fields.Where(field => field.Name != "amount"), gross, Computed(Field("doubled", FieldType.Integer), "gross * 2", [gross])]);
        var migration = Migration(
            "Order",
            new MigrationChangeModel(MigrationChangeType.Fill, "amount", null, null, "0"),
            new MigrationChangeModel(MigrationChangeType.RenameField, null, "amount", "gross", null));

        var plan = SchemaPlanner.Plan(release, Catalog(stored, hasRows: true), Models.Records(stored), [migration], StoredIds(stored));

        Assert.DoesNotContain(plan.Diagnostics, diagnostic => diagnostic.Code == "AXC0175");
        Assert.Contains(
            plan.Statements,
            statement => statement.StartsWith("WITH filled", StringComparison.Ordinal) && statement.Contains($"{Quote("computed_release_id")} = NULL", StringComparison.Ordinal));
        Assert.Equal([_orderId], plan.RecomputedEntityIds);
    }

    private static string Quote(string identifier) => EntityNaming.Quote(identifier);

    private static MigrationModel Migration(string entity, params MigrationChangeModel[] changes) =>
        new()
        {
            Id = Guid.Parse("55555555-5555-4555-8555-555555555555"),
            Name = "Change",
            File = "migrations/0001-order.json",
            Entity = entity,
            Changes = changes,
            ContentHash = new string('a', 64),
        };

    private static Dictionary<string, Guid> StoredIds(ApplicationModel model) =>
        model.Entities.ToDictionary(entity => entity.Name, entity => entity.Id, StringComparer.OrdinalIgnoreCase);

    private static EntityModel Line() =>
        Entity(
            _lineId,
            "Line",
            "entities/line.json",
            Field("description", FieldType.Text),
            Field("quantity", FieldType.Integer, required: true));

    // Order owns Line through the child collection between its two column fields.
    private static ApplicationModel ChildModel() =>
        Application(
            Entity(
                _orderId,
                "Order",
                "entities/order.json",
                Field("lines", FieldType.ChildCollection, target: Line()),
                Field("title", FieldType.Text, required: true, maxLength: 100)),
            Line());

    private static EntityModel Customer() =>
        Entity(_customerId, "Customer", "entities/customer.json", Field("name", FieldType.Text, required: true));

    private static EntityModel Supplier() =>
        Entity(_supplierId, "Supplier", "entities/supplier.json", Field("name", FieldType.Text));

    private static EntityModel Order(EntityModel customer) =>
        Entity(
            _orderId,
            "Order",
            "entities/order.json",
            Field("title", FieldType.Text, required: true, maxLength: 100),
            Field("code", FieldType.Text, unique: true, maxLength: 20),
            Field("customer", FieldType.Reference, target: customer),
            Field("status", FieldType.Enum, values: ["draft", "submitted"]),
            Field("amount", FieldType.Integer),
            Field("note", FieldType.Text));

    private static ApplicationModel BaseModel() => Application(Customer(), Order(Customer()), Supplier());

    private static ApplicationModel ChangeOrder(ApplicationModel model, Func<IReadOnlyList<FieldModel>, IReadOnlyList<FieldModel>> change) =>
        model with { Entities = [.. model.Entities.Select(entity => entity.Id == _orderId ? entity with { Fields = change(entity.Fields) } : entity)] };

    private static ApplicationModel ChangeOrderField(ApplicationModel model, int index, Func<FieldModel, FieldModel> change) =>
        ChangeOrder(model, fields => [.. fields.Select((field, i) => i == index ? change(field) : field)]);

    private static ApplicationModel ChangeLineField(ApplicationModel model, string name, Func<FieldModel, FieldModel> change) =>
        model with
        {
            Entities = [.. model.Entities.Select(entity => entity.Id == _lineId
                ? entity with { Fields = [.. entity.Fields.Select(field => field.Name == name ? change(field) : field)] }
                : entity)],
        };

    private static CatalogSnapshot ChangeOrderColumns(CatalogSnapshot catalog, Func<IEnumerable<CatalogColumn>, IEnumerable<CatalogColumn>> change) =>
        ChangeColumns(catalog, OrderTable, change);

    private static CatalogSnapshot ChangeColumns(CatalogSnapshot catalog, string tableName, Func<IEnumerable<CatalogColumn>, IEnumerable<CatalogColumn>> change) =>
        new([.. catalog.Tables.Select(table => table.Name == tableName ? table with { Columns = [.. change(table.Columns)] } : table)]);

    private static string OwnerForeignKey(string table, string ownerTable) =>
        $"""ALTER TABLE "entities"."{table}" ADD CONSTRAINT "{EntityNaming.ForeignKey(table, "owner_id")}" FOREIGN KEY ("owner_id") REFERENCES "entities"."{ownerTable}" ("id") ON DELETE CASCADE""";

    private static string CreateIndex(string table, params string[] columns) =>
        $"""CREATE INDEX "{EntityNaming.Index(table, columns)}" ON "entities"."{table}" ({string.Join(", ", columns.Select(column => $"\"{column}\""))})""";

    private static string CreateTrigramIndex(string table, string column) =>
        $"""CREATE INDEX "{EntityNaming.TrigramIndex(table, column)}" ON "entities"."{table}" USING gin (lower("{column}") public.gin_trgm_ops)""";

    private static string CreateUniqueIndex(string table, params string[] columns) =>
        CreateIndex(table, columns).Replace("CREATE INDEX", "CREATE UNIQUE INDEX", StringComparison.Ordinal);

    private static ApplicationModel DeclareOrderIndexes(ApplicationModel model, params EntityIndexModel[] indexes) =>
        model with { Entities = [.. model.Entities.Select(entity => entity.Id == _orderId ? entity with { Indexes = indexes } : entity)] };

    private static CatalogSnapshot ChangeOrderIndexes(CatalogSnapshot catalog, Func<IEnumerable<CatalogIndex>, IEnumerable<CatalogIndex>> change) =>
        new([.. catalog.Tables.Select(table => table.Name == OrderTable ? table with { Indexes = [.. change(table.Indexes)] } : table)]);

    private static string DropIndex(string table, params string[] columns) =>
        $"DROP INDEX \"entities\".\"{EntityNaming.Index(table, columns)}\"";

    [Fact]
    public void A_references_field_plans_a_junction_table_with_its_index_and_foreign_keys_after_every_entity_table()
    {
        var supplierShell = Entity(_supplierId, "Supplier", "supplier.json");
        var order = Entity(_orderId, "Order", "order.json", Field("tags", FieldType.References, target: supplierShell));
        var junction = EntityNaming.Junction(_orderId, "tags");
        var supplierTable = "e_33333333333343338333333333333333";

        var plan = SchemaPlanner.Plan(Application(supplierShell, order), CatalogSnapshot.Empty, ProvisioningRecords.Empty);

        Assert.Empty(plan.Diagnostics);
        Assert.Equal(
            [
                $"""CREATE TABLE "entities"."{supplierTable}" ("id" uuid NOT NULL, "version" bigint NOT NULL DEFAULT 1, "computed_release_id" uuid, "created_at" timestamp with time zone NOT NULL DEFAULT now(), "created_by" text NOT NULL DEFAULT 'system', "updated_at" timestamp with time zone NOT NULL DEFAULT now(), "updated_by" text NOT NULL DEFAULT 'system', CONSTRAINT "pk_{supplierTable}" PRIMARY KEY ("id"))""",
                $"""CREATE TABLE "entities"."{OrderTable}" ("id" uuid NOT NULL, "version" bigint NOT NULL DEFAULT 1, "computed_release_id" uuid, "created_at" timestamp with time zone NOT NULL DEFAULT now(), "created_by" text NOT NULL DEFAULT 'system', "updated_at" timestamp with time zone NOT NULL DEFAULT now(), "updated_by" text NOT NULL DEFAULT 'system', CONSTRAINT "pk_{OrderTable}" PRIMARY KEY ("id"))""",
                $"""CREATE TABLE "entities"."{junction}" ("owner_id" uuid NOT NULL, "target_id" uuid NOT NULL, "position" integer NOT NULL, CONSTRAINT "pk_{junction}" PRIMARY KEY ("owner_id", "target_id"))""",
                $"""CREATE INDEX "{EntityNaming.JunctionIndex(junction, "target_id")}" ON "entities"."{junction}" ("target_id")""",
                $"""ALTER TABLE "entities"."{junction}" ADD CONSTRAINT "{EntityNaming.JunctionForeignKey(junction, "owner_id")}" FOREIGN KEY ("owner_id") REFERENCES "entities"."{OrderTable}" ("id") ON DELETE CASCADE""",
                $"""ALTER TABLE "entities"."{junction}" ADD CONSTRAINT "{EntityNaming.JunctionForeignKey(junction, "target_id")}" FOREIGN KEY ("target_id") REFERENCES "entities"."{supplierTable}" ("id")""",
            ],
            plan.Statements);
    }

    [Fact]
    public void A_junction_table_without_its_references_field_is_a_removed_field()
    {
        var supplierShell = Entity(_supplierId, "Supplier", "supplier.json");
        var junction = EntityNaming.Junction(_orderId, "tags");
        var order = Entity(_orderId, "Order", "order.json");
        var catalog = new CatalogSnapshot(
        [
            .. Catalog(Application(order, supplierShell), hasRows: false).Tables,
            new CatalogTable(
                junction,
                [
                    new CatalogColumn("owner_id", "uuid", NotNull: true, Unique: false, OrderTable),
                    new CatalogColumn("target_id", "uuid", NotNull: true, Unique: false, "e_33333333333343338333333333333333"),
                ],
                HasRows: false),
        ]);

        var plan = SchemaPlanner.Plan(Application(order, supplierShell), catalog, ProvisioningRecords.Empty);

        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal((DiagnosticCodes.RemovedField, "order.json", "/fields", _orderId), (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.ResourceId));
        Assert.Empty(plan.Statements);
    }

    private static string ForeignKey(string table, string column, string targetTable) =>
        $"""ALTER TABLE "entities"."{table}" ADD CONSTRAINT "{EntityNaming.ForeignKey(table, column)}" FOREIGN KEY ("{column}") REFERENCES "entities"."{targetTable}" ("id")""";

    private static string FileForeignKey(string table, string column) =>
        $"""ALTER TABLE "entities"."{table}" ADD CONSTRAINT "{EntityNaming.ForeignKey(table, column)}" FOREIGN KEY ("{column}") REFERENCES "axis"."files" ("id")""";

    private static void AssertNothingPlanned(SchemaPlan plan)
    {
        Assert.Empty(plan.Statements);
        Assert.Empty(plan.NewEntities);
        Assert.Empty(plan.NewEnumValues);
    }
}
