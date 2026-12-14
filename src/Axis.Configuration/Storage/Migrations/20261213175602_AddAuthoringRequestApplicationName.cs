using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Axis.Configuration.Storage.Migrations
{
    /// <inheritdoc />
    public partial class AddAuthoringRequestApplicationName : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "application_name",
                schema: "axis",
                table: "authoring_requests",
                type: "text",
                nullable: true);

            // An older request takes the folder of its application's newest accept publish request, which is the application's name.
            migrationBuilder.Sql(
                """
                UPDATE axis.authoring_requests a SET application_name = p.folder
                FROM (SELECT DISTINCT ON (application_id) application_id, folder FROM axis.publish_requests
                      WHERE kind = 'accept' AND folder IS NOT NULL ORDER BY application_id, requested_at DESC, id DESC) p
                WHERE a.application_id = p.application_id AND a.application_name IS NULL
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "application_name",
                schema: "axis",
                table: "authoring_requests");
        }
    }
}
