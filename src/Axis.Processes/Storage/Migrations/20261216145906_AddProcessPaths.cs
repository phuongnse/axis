using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Axis.Processes.Storage.Migrations
{
    /// <inheritdoc />
    public partial class AddProcessPaths : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ux_package_calls_process_instance_id_step_staged_revision",
                schema: "axis",
                table: "package_calls");

            migrationBuilder.DropIndex(
                name: "ux_connector_calls_process_instance_id_step_staged_revision",
                schema: "axis",
                table: "connector_calls");

            migrationBuilder.AddColumn<Guid>(
                name: "path_id",
                schema: "axis",
                table: "process_work_items",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "pass",
                schema: "axis",
                table: "process_tasks",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "path_id",
                schema: "axis",
                table: "process_tasks",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "pass",
                schema: "axis",
                table: "process_step_history",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "path_id",
                schema: "axis",
                table: "process_step_history",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "pass",
                schema: "axis",
                table: "package_calls",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "path_id",
                schema: "axis",
                table: "package_calls",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "pass",
                schema: "axis",
                table: "connector_calls",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "path_id",
                schema: "axis",
                table: "connector_calls",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "process_paths",
                schema: "axis",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    process_instance_id = table.Column<Guid>(type: "uuid", nullable: false),
                    parent_path_id = table.Column<Guid>(type: "uuid", nullable: true),
                    block = table.Column<string>(type: "text", nullable: false),
                    branch = table.Column<string>(type: "text", nullable: true),
                    pass = table.Column<int>(type: "integer", nullable: true),
                    item = table.Column<string>(type: "jsonb", nullable: true),
                    state = table.Column<string>(type: "text", nullable: false),
                    step = table.Column<string>(type: "text", nullable: true),
                    revision = table.Column<long>(type: "bigint", nullable: false),
                    gathered = table.Column<string>(type: "jsonb", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false, defaultValueSql: "now()"),
                    ended_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_process_paths", x => x.id);
                    table.CheckConstraint("ck_process_paths_state", "state IN ('running','waiting','completed','failed','cancelled')");
                    table.ForeignKey(
                        name: "fk_process_paths_process_instances_process_instance_id",
                        column: x => x.process_instance_id,
                        principalSchema: "axis",
                        principalTable: "process_instances",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_process_paths_process_paths_parent_path_id",
                        column: x => x.parent_path_id,
                        principalSchema: "axis",
                        principalTable: "process_paths",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_process_work_items_path_id",
                schema: "axis",
                table: "process_work_items",
                column: "path_id");

            migrationBuilder.CreateIndex(
                name: "ix_process_tasks_path_id",
                schema: "axis",
                table: "process_tasks",
                column: "path_id");

            migrationBuilder.CreateIndex(
                name: "ix_process_step_history_path_id",
                schema: "axis",
                table: "process_step_history",
                column: "path_id");

            migrationBuilder.CreateIndex(
                name: "ix_package_calls_path_id",
                schema: "axis",
                table: "package_calls",
                column: "path_id");

            migrationBuilder.CreateIndex(
                name: "ux_package_calls_instance_path_step_staged_revision",
                schema: "axis",
                table: "package_calls",
                columns: new[] { "process_instance_id", "path_id", "step", "staged_revision" },
                unique: true)
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.CreateIndex(
                name: "ix_connector_calls_path_id",
                schema: "axis",
                table: "connector_calls",
                column: "path_id");

            migrationBuilder.CreateIndex(
                name: "ux_connector_calls_instance_path_step_staged_revision",
                schema: "axis",
                table: "connector_calls",
                columns: new[] { "process_instance_id", "path_id", "step", "staged_revision" },
                unique: true)
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.CreateIndex(
                name: "ix_process_paths_parent_path_id",
                schema: "axis",
                table: "process_paths",
                column: "parent_path_id");

            migrationBuilder.CreateIndex(
                name: "ix_process_paths_process_instance_id_state",
                schema: "axis",
                table: "process_paths",
                columns: new[] { "process_instance_id", "state" });

            migrationBuilder.AddForeignKey(
                name: "fk_connector_calls_process_paths_path_id",
                schema: "axis",
                table: "connector_calls",
                column: "path_id",
                principalSchema: "axis",
                principalTable: "process_paths",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "fk_package_calls_process_paths_path_id",
                schema: "axis",
                table: "package_calls",
                column: "path_id",
                principalSchema: "axis",
                principalTable: "process_paths",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "fk_process_step_history_process_paths_path_id",
                schema: "axis",
                table: "process_step_history",
                column: "path_id",
                principalSchema: "axis",
                principalTable: "process_paths",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "fk_process_tasks_process_paths_path_id",
                schema: "axis",
                table: "process_tasks",
                column: "path_id",
                principalSchema: "axis",
                principalTable: "process_paths",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "fk_process_work_items_process_paths_path_id",
                schema: "axis",
                table: "process_work_items",
                column: "path_id",
                principalSchema: "axis",
                principalTable: "process_paths",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_connector_calls_process_paths_path_id",
                schema: "axis",
                table: "connector_calls");

            migrationBuilder.DropForeignKey(
                name: "fk_package_calls_process_paths_path_id",
                schema: "axis",
                table: "package_calls");

            migrationBuilder.DropForeignKey(
                name: "fk_process_step_history_process_paths_path_id",
                schema: "axis",
                table: "process_step_history");

            migrationBuilder.DropForeignKey(
                name: "fk_process_tasks_process_paths_path_id",
                schema: "axis",
                table: "process_tasks");

            migrationBuilder.DropForeignKey(
                name: "fk_process_work_items_process_paths_path_id",
                schema: "axis",
                table: "process_work_items");

            migrationBuilder.DropTable(
                name: "process_paths",
                schema: "axis");

            migrationBuilder.DropIndex(
                name: "ix_process_work_items_path_id",
                schema: "axis",
                table: "process_work_items");

            migrationBuilder.DropIndex(
                name: "ix_process_tasks_path_id",
                schema: "axis",
                table: "process_tasks");

            migrationBuilder.DropIndex(
                name: "ix_process_step_history_path_id",
                schema: "axis",
                table: "process_step_history");

            migrationBuilder.DropIndex(
                name: "ix_package_calls_path_id",
                schema: "axis",
                table: "package_calls");

            migrationBuilder.DropIndex(
                name: "ux_package_calls_instance_path_step_staged_revision",
                schema: "axis",
                table: "package_calls");

            migrationBuilder.DropIndex(
                name: "ix_connector_calls_path_id",
                schema: "axis",
                table: "connector_calls");

            migrationBuilder.DropIndex(
                name: "ux_connector_calls_instance_path_step_staged_revision",
                schema: "axis",
                table: "connector_calls");

            migrationBuilder.DropColumn(
                name: "path_id",
                schema: "axis",
                table: "process_work_items");

            migrationBuilder.DropColumn(
                name: "pass",
                schema: "axis",
                table: "process_tasks");

            migrationBuilder.DropColumn(
                name: "path_id",
                schema: "axis",
                table: "process_tasks");

            migrationBuilder.DropColumn(
                name: "pass",
                schema: "axis",
                table: "process_step_history");

            migrationBuilder.DropColumn(
                name: "path_id",
                schema: "axis",
                table: "process_step_history");

            migrationBuilder.DropColumn(
                name: "pass",
                schema: "axis",
                table: "package_calls");

            migrationBuilder.DropColumn(
                name: "path_id",
                schema: "axis",
                table: "package_calls");

            migrationBuilder.DropColumn(
                name: "pass",
                schema: "axis",
                table: "connector_calls");

            migrationBuilder.DropColumn(
                name: "path_id",
                schema: "axis",
                table: "connector_calls");

            migrationBuilder.CreateIndex(
                name: "ux_package_calls_process_instance_id_step_staged_revision",
                schema: "axis",
                table: "package_calls",
                columns: new[] { "process_instance_id", "step", "staged_revision" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_connector_calls_process_instance_id_step_staged_revision",
                schema: "axis",
                table: "connector_calls",
                columns: new[] { "process_instance_id", "step", "staged_revision" },
                unique: true);
        }
    }
}
