using System;
using System.Net;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Axis.Tenancy.Platform.Migrations
{
    /// <inheritdoc />
    public partial class AddTenantOperatorTerms : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "tenant_operator_terms",
                schema: "platform",
                columns: table => new
                {
                    tenant_id = table.Column<string>(type: "text", nullable: false),
                    document = table.Column<string>(type: "text", nullable: false),
                    version = table.Column<string>(type: "text", nullable: false),
                    url_en = table.Column<string>(type: "text", nullable: true),
                    url_vi = table.Column<string>(type: "text", nullable: true),
                    accepted = table.Column<string>(type: "text", nullable: true),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_tenant_operator_terms", x => new { x.tenant_id, x.document });
                    table.CheckConstraint("ck_tenant_operator_terms_accepted", "document <> 'privacy' OR accepted IS NULL");
                    table.CheckConstraint("ck_tenant_operator_terms_document", "document IN ('terms', 'dpa', 'privacy')");
                    table.ForeignKey(
                        name: "fk_tenant_operator_terms_tenants_tenant_id",
                        column: x => x.tenant_id,
                        principalSchema: "platform",
                        principalTable: "tenants",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "tenant_operator_terms_acceptances",
                schema: "platform",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    tenant_id = table.Column<string>(type: "text", nullable: false),
                    document = table.Column<string>(type: "text", nullable: false),
                    version = table.Column<string>(type: "text", nullable: false),
                    privacy_version = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    accepted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    client_address = table.Column<IPAddress>(type: "inet", nullable: true),
                    user_agent = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_tenant_operator_terms_acceptances", x => x.id);
                    table.CheckConstraint("ck_tenant_operator_terms_acceptances_document", "document IN ('terms', 'dpa')");
                    table.ForeignKey(
                        name: "fk_tenant_operator_terms_acceptances_tenants_tenant_id",
                        column: x => x.tenant_id,
                        principalSchema: "platform",
                        principalTable: "tenants",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_tenant_operator_terms_acceptances_tenant_id_document_version",
                schema: "platform",
                table: "tenant_operator_terms_acceptances",
                columns: new[] { "tenant_id", "document", "version" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "tenant_operator_terms",
                schema: "platform");

            migrationBuilder.DropTable(
                name: "tenant_operator_terms_acceptances",
                schema: "platform");
        }
    }
}
