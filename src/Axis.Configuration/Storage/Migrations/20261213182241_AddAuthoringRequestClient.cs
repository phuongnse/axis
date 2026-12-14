using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Axis.Configuration.Storage.Migrations
{
    /// <inheritdoc />
    public partial class AddAuthoringRequestClient : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "client",
                schema: "axis",
                table: "authoring_requests",
                type: "text",
                nullable: false,
                defaultValue: "studio");

            migrationBuilder.AddColumn<string>(
                name: "client_name",
                schema: "axis",
                table: "authoring_requests",
                type: "text",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "client",
                schema: "axis",
                table: "authoring_requests");

            migrationBuilder.DropColumn(
                name: "client_name",
                schema: "axis",
                table: "authoring_requests");
        }
    }
}
