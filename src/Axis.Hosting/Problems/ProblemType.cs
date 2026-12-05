namespace Axis.Hosting.Problems;

/// <summary>
/// A kind of problem that a client acts on. The reference page <c>docs/reference/problem-types.md</c> lists every type. A type
/// has one status wherever it is answered.
/// </summary>
/// <param name="Name">The kebab-case name, which is the end of the type URI.</param>
/// <param name="Status">The one HTTP status of this type.</param>
/// <param name="Meaning">A sentence that says what the type means.</param>
public sealed record ProblemType(string Name, int Status, string Meaning)
{
    /// <summary>The type URI, which links to the type's row on its reference page. It never changes.</summary>
    public string TypeUri => ProblemTypes.Base + "#" + Name;
}
