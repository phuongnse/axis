using Axis.Configuration.Compilation;
using Axis.Configuration.Diagnostics;

namespace Axis.Configuration.Tests;

/// <summary>
/// The warning for a field with no label, see docs/reference/resource-files.md#resource-file-shape. Only a compile that asks
/// for authoring warnings reports it, so an application that runs today keeps running.
/// </summary>
public sealed class FieldLabelWarningTests
{
    [Fact]
    public void A_field_with_no_label_is_a_warning_at_the_field_when_warnings_are_asked_for()
    {
        using var folder = Folder();

        var result = ApplicationCompiler.Compile(folder.Path, authoringWarnings: true);

        var diagnostic = Assert.Single(result.Diagnostics);
        Assert.Equal(
            (DiagnosticCodes.FieldWithoutLabel, "entities/order.json", "/fields/1", DiagnosticSeverity.Warning),
            (diagnostic.Code, diagnostic.File, diagnostic.Path, diagnostic.Severity));
        Assert.Equal("This field has no label, so people see its name.", diagnostic.Message);
        Assert.False(result.HasErrors);
        Assert.NotNull(result.Model);
    }

    [Fact]
    public void A_field_with_no_label_is_no_diagnostic_when_warnings_are_not_asked_for()
    {
        using var folder = Folder();

        var result = ApplicationCompiler.Compile(folder.Path);

        Assert.Empty(result.Diagnostics);
        Assert.NotNull(result.Model);
    }

    [Fact]
    public void A_field_with_a_label_has_no_warning()
    {
        using var folder = Folder(secondLabel: """, "label": { "textKey": "order.quantity" }""");

        var result = ApplicationCompiler.Compile(folder.Path, authoringWarnings: true);

        Assert.Empty(result.Diagnostics);
    }

    private static TemporaryFolder Folder(string secondLabel = "") =>
        new TemporaryFolder()
            .With("application.json", PresentationCompilerTests.Manifest)
            .With("texts/en.json", """
                { "id": "55555555-5555-4555-8555-555555555555", "kind": "text", "name": "TextsEn", "formatVersion": 1, "locale": "en",
                  "texts": { "order.code": "Code", "order.quantity": "Quantity" } }
                """)
            .With("entities/order.json", $$"""
                { "id": "11111111-1111-4111-8111-111111111111", "kind": "entity", "name": "Order", "formatVersion": 1,
                  "fields": [
                    { "name": "code", "type": "text", "label": { "textKey": "order.code" } },
                    { "name": "quantity", "type": "integer"{{secondLabel}} }
                  ] }
                """);
}
