using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Axis.Configuration.Storage.Migrations
{
    /// <inheritdoc />
    public partial class AddAuthoringRequestParts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "part_number",
                schema: "axis",
                table: "authoring_requests",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "part_of",
                schema: "axis",
                table: "authoring_requests",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_authoring_requests_part_of",
                schema: "axis",
                table: "authoring_requests",
                column: "part_of");

            migrationBuilder.AddForeignKey(
                name: "fk_authoring_requests_authoring_requests_part_of",
                schema: "axis",
                table: "authoring_requests",
                column: "part_of",
                principalSchema: "axis",
                principalTable: "authoring_requests",
                principalColumn: "id",
                onDelete: ReferentialAction.Cascade);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_authoring_requests_authoring_requests_part_of",
                schema: "axis",
                table: "authoring_requests");

            migrationBuilder.DropIndex(
                name: "ix_authoring_requests_part_of",
                schema: "axis",
                table: "authoring_requests");

            migrationBuilder.DropColumn(
                name: "part_number",
                schema: "axis",
                table: "authoring_requests");

            migrationBuilder.DropColumn(
                name: "part_of",
                schema: "axis",
                table: "authoring_requests");
        }
    }
}
