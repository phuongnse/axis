using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Axis.ControlPlane.Storage.Migrations
{
    /// <inheritdoc />
    public partial class AddTermsAcceptanceCellId : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "cell_acceptance_id",
                schema: "control_plane",
                table: "terms_acceptances",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ux_terms_acceptances_cell_acceptance_id",
                schema: "control_plane",
                table: "terms_acceptances",
                column: "cell_acceptance_id",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ux_terms_acceptances_cell_acceptance_id",
                schema: "control_plane",
                table: "terms_acceptances");

            migrationBuilder.DropColumn(
                name: "cell_acceptance_id",
                schema: "control_plane",
                table: "terms_acceptances");
        }
    }
}
