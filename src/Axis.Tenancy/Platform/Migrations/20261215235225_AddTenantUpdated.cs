using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Axis.Tenancy.Platform.Migrations
{
    /// <inheritdoc />
    public partial class AddTenantUpdated : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "updated_at",
                schema: "platform",
                table: "tenants",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "updated_by",
                schema: "platform",
                table: "tenants",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "actor_kind",
                schema: "platform",
                table: "tenant_host_requests",
                type: "text",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_tenants_updated_by",
                schema: "platform",
                table: "tenants",
                sql: "updated_by IN ('operator', 'tenant-administrator', 'system')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_tenant_host_requests_actor_kind",
                schema: "platform",
                table: "tenant_host_requests",
                sql: "actor_kind IN ('operator', 'tenant-administrator')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_tenants_updated_by",
                schema: "platform",
                table: "tenants");

            migrationBuilder.DropCheckConstraint(
                name: "ck_tenant_host_requests_actor_kind",
                schema: "platform",
                table: "tenant_host_requests");

            migrationBuilder.DropColumn(
                name: "updated_at",
                schema: "platform",
                table: "tenants");

            migrationBuilder.DropColumn(
                name: "updated_by",
                schema: "platform",
                table: "tenants");

            migrationBuilder.DropColumn(
                name: "actor_kind",
                schema: "platform",
                table: "tenant_host_requests");
        }
    }
}
