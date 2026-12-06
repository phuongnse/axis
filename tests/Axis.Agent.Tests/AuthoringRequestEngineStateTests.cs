using System.Text;
using System.Text.Json;
using Axis.Data.Storage;

namespace Axis.Agent.Tests;

/// <summary>The size rule of the engine state document, see <c>docs/reference/authoring-request-engine.md#the-state-document</c>.</summary>
public sealed class AuthoringRequestEngineStateTests
{
    // {"a":"…"} is 8 bytes around its value.
    private static string Document(string value) => $$"""{"a":"{{value}}"}""";

    [Fact]
    public void A_document_of_exactly_48000_bytes_is_accepted()
    {
        var document = Document(new string('x', AuthoringRequestStore.MaxEngineStateBytes - 8));

        var canonical = AuthoringRequestEngineCommits.Canonical(document);

        Assert.Equal(AuthoringRequestStore.MaxEngineStateBytes, Encoding.UTF8.GetByteCount(canonical));
    }

    [Fact]
    public void A_document_of_48001_bytes_is_refused_and_the_message_names_the_size_and_the_limit()
    {
        var document = Document(new string('x', AuthoringRequestStore.MaxEngineStateBytes - 7));

        var exception = Assert.Throws<ArgumentException>(() => AuthoringRequestEngineCommits.Canonical(document));

        Assert.Contains("48001", exception.Message, StringComparison.Ordinal);
        Assert.Contains("48000", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void The_size_counts_the_sorted_compact_form_so_a_longer_raw_text_is_accepted()
    {
        // The canonical form is {"a":"y","b":"x…"}, which is 16 bytes around the filler.
        var document = $$"""
            {
                "b": "{{new string('x', AuthoringRequestStore.MaxEngineStateBytes - 16)}}",
                "a": "y"
            }
            """;
        Assert.True(Encoding.UTF8.GetByteCount(document) > AuthoringRequestStore.MaxEngineStateBytes);

        var canonical = AuthoringRequestEngineCommits.Canonical(document);

        Assert.Equal(AuthoringRequestStore.MaxEngineStateBytes, Encoding.UTF8.GetByteCount(canonical));
        Assert.StartsWith("""{"a":"y","b":"x""", canonical, StringComparison.Ordinal);
    }

    [Fact]
    public void The_size_counts_utf8_bytes_and_not_characters()
    {
        // 23,996 two-byte characters are 47,992 bytes, and the 8 around them make exactly 48,000.
        var atLimit = Document(new string('é', 23_996));
        var overLimit = Document(new string('é', 23_996) + "x");

        var accepted = AuthoringRequestEngineCommits.Canonical(atLimit);

        Assert.Equal(AuthoringRequestStore.MaxEngineStateBytes, Encoding.UTF8.GetByteCount(accepted));
        Assert.True(accepted.Length < AuthoringRequestStore.MaxEngineStateBytes);
        Assert.Throws<ArgumentException>(() => AuthoringRequestEngineCommits.Canonical(overLimit));
    }

    [Theory]
    [InlineData("")]
    [InlineData("{")]
    [InlineData("""{"a":}""")]
    public void A_document_that_is_not_valid_JSON_is_refused(string document)
    {
        var exception = Assert.Throws<ArgumentException>(() => AuthoringRequestEngineCommits.Canonical(document));

        Assert.IsAssignableFrom<JsonException>(exception.InnerException);
    }
}
