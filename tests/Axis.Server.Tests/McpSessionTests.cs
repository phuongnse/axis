using Axis.Server.Mcp;
using Microsoft.AspNetCore.DataProtection;

namespace Axis.Server.Tests;

/// <summary>A session id reads back only on the tenant that made it, with whether its client declared <c>elicitation.url</c>.</summary>
public sealed class McpSessionTests
{
    private readonly McpSession _sessions = new(new EphemeralDataProtectionProvider());

    [Fact]
    public void A_session_reads_back_on_its_own_tenant()
    {
        var id = _sessions.Create("a", new McpSessionData("person", "client", "2025-11-25"));

        Assert.Equal(new McpSessionData("person", "client", "2025-11-25"), _sessions.TryRead("a", id));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void A_session_reads_back_whether_its_client_declared_url_elicitation(bool declared)
    {
        var id = _sessions.Create("a", new McpSessionData("person", "client", "2025-11-25", declared));

        Assert.Equal(declared, _sessions.TryRead("a", id)!.UrlElicitation);
    }

    [Fact]
    public void A_session_id_made_before_the_flag_existed_reads_as_not_declared()
    {
        var protector = new EphemeralDataProtectionProvider();
        var sessions = new McpSession(protector);
        var old = protector.CreateProtector("Axis.Mcp.Session", "a").Protect("""{"sub":"person","azp":"client","v":"2025-11-25"}""");

        Assert.False(sessions.TryRead("a", old)!.UrlElicitation);
    }

    [Fact]
    public void A_session_of_one_tenant_is_not_a_session_of_another()
    {
        var id = _sessions.Create("a", new McpSessionData("person", "client", "2025-11-25"));

        Assert.Null(_sessions.TryRead("b", id));
    }

    [Theory]
    [InlineData("")]
    [InlineData("not-a-session")]
    public void Text_that_is_not_a_session_reads_as_none(string text) => Assert.Null(_sessions.TryRead("a", text));
}
