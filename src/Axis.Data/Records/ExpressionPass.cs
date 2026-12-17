using Axis.Configuration.Compilation;
using Axis.Configuration.Model;
using Axis.Expressions.Evaluation;

namespace Axis.Data.Records;

/// <summary>
/// The pass of a <c>repeat</c> step that an expression in its body runs on, see
/// <see href="docs/reference/process-blocks.md#repeat-step">the repeat step</see>. <c>&lt;as&gt;.number</c> gives
/// <see cref="Number"/> and <c>&lt;as&gt;.item</c> gives <see cref="ItemId"/>, the id of a record of
/// <see cref="ItemEntity"/>: a child row or a referenced record. Both are null for a pass without an item.
/// </summary>
public sealed record ExpressionPass(string Name, long Number, EntityModel? ItemEntity = null, Guid? ItemId = null)
{
    /// <summary>The value the pass name evaluates to. A path off it is answered by <see cref="TryResolve"/>.</summary>
    public static Guid Key => Guid.Empty;

    /// <summary>
    /// Whether <paramref name="target"/> is the path target the type checker records for the pass name, and then
    /// the <c>number</c> and <c>item</c> values.
    /// </summary>
    public bool TryResolve(string target, out ExpressionValues? values)
    {
        if (!string.Equals(target, ExpressionScopes.PassTarget(Name), StringComparison.Ordinal))
        {
            values = null;
            return false;
        }

        values = new ExpressionValues([KeyValuePair.Create<string, object?>("number", Number), KeyValuePair.Create<string, object?>("item", ItemId)]);
        return true;
    }
}
