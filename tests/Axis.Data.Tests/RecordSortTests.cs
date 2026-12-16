using Axis.Configuration.Model;
using Axis.Data.Records;
using static Axis.Data.Tests.Models;

namespace Axis.Data.Tests;

public sealed class RecordSortTests
{
    private static readonly EntityModel _entity = Entity(
        Guid.Parse("4b6f0c1e-6a0e-4c47-9a53-0f5f8f8b1a01"),
        "Order",
        "entities/order.json",
        Field("name", FieldType.Text),
        Field("count", FieldType.Integer),
        Field("lines", FieldType.ChildCollection, target: Entity(Guid.Parse("4b6f0c1e-6a0e-4c47-9a53-0f5f8f8b1a02"), "Line", "entities/line.json")));

    [Theory]
    [InlineData("name", false)]
    [InlineData("-name", true)]
    public void Declared_name_parses_to_its_field_and_a_leading_minus_to_descending(string text, bool descending)
    {
        Assert.True(RecordSort.TryParse(text, _entity, out var sort));

        Assert.Same(_entity.Fields[0], sort.Field);
        Assert.Equal(descending, sort.Descending);
    }

    [Theory]
    [InlineData("Name")]
    [InlineData("")]
    [InlineData("-")]
    [InlineData("--name")]
    [InlineData("missing")]
    [InlineData("lines")]
    public void Other_text_does_not_parse(string text)
    {
        Assert.False(RecordSort.TryParse(text, _entity, out var sort));

        Assert.Null(sort);
    }

    [Theory]
    [InlineData("secret", false)]
    [InlineData("-secret", true)]
    public void Sensitive_field_does_not_parse_and_the_same_field_that_is_not_sensitive_does(string text, bool descending)
    {
        var plain = Entity(
            Guid.Parse("4b6f0c1e-6a0e-4c47-9a53-0f5f8f8b1a03"), "Order", "entities/order.json", Field("secret", FieldType.Text));
        var sensitive = plain with { Fields = [plain.Fields[0] with { Sensitive = true }] };

        Assert.False(RecordSort.TryParse(text, sensitive, out var refused));
        Assert.Null(refused);
        Assert.True(RecordSort.TryParse(text, plain, out var accepted));
        Assert.Equal(descending, accepted.Descending);
    }

    [Theory]
    [InlineData("createdAt", false)]
    [InlineData("-createdAt", true)]
    [InlineData("updatedAt", false)]
    [InlineData("-updatedBy", true)]
    public void A_system_field_is_no_sort_unless_the_caller_opts_in(string text, bool descending)
    {
        Assert.False(RecordSort.TryParse(text, _entity, out var refused));
        Assert.Null(refused);
        Assert.False(RecordSort.TryParse(text, _entity, systemFields: false, out refused));
        Assert.Null(refused);

        Assert.True(RecordSort.TryParse(text, _entity, systemFields: true, out var accepted));
        Assert.Equal(descending, accepted.Descending);
        Assert.True(SystemFields.IsSystemField(accepted.Field));
        Assert.Equal(text.TrimStart('-'), accepted.Field.Name);
    }

    [Fact]
    public void An_opted_in_sort_gives_the_fixed_instance_of_the_system_field()
    {
        Assert.True(RecordSort.TryParse("updatedAt", _entity, systemFields: true, out var sort));

        Assert.Same(SystemFields.UpdatedAtField, sort.Field);
        Assert.Equal("updated_at", RecordQueries.ColumnName(sort.Field));
    }

    [Theory]
    [InlineData("UpdatedAt")]
    [InlineData("updated_at")]
    public void A_system_field_is_matched_exactly_even_when_the_caller_opts_in(string text)
    {
        Assert.False(RecordSort.TryParse(text, _entity, systemFields: true, out var sort));

        Assert.Null(sort);
    }

    [Fact]
    public void A_field_of_the_entity_with_the_name_of_a_system_field_wins_and_keeps_its_own_column()
    {
        var old = Entity(Guid.Parse("4b6f0c1e-6a0e-4c47-9a53-0f5f8f8b1a04"), "Order", "entities/order.json", Field("createdBy", FieldType.Text));

        Assert.True(RecordSort.TryParse("createdBy", old, systemFields: true, out var sort));

        Assert.Same(old.Fields[0], sort.Field);
        Assert.False(SystemFields.IsSystemField(sort.Field));
        Assert.Equal(Axis.Data.Naming.EntityNaming.Column("createdBy"), RecordQueries.ColumnName(sort.Field));
    }

    [Fact]
    public void List_statement_orders_by_the_system_column_and_then_by_id()
    {
        Assert.True(RecordSort.TryParse("-createdAt", _entity, systemFields: true, out var sort));

        var statement = RecordQueries.ListStatement(_entity, sort, null, null, null);

        Assert.Contains("ORDER BY \"r\".\"created_at\" DESC, \"r\".\"id\" ASC", statement.PageSql, StringComparison.Ordinal);
    }
}
