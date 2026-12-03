namespace Axis.Server.Tests;

/// <summary>The secret key that test hosts and tests of the worker use. It is a test key only.</summary>
internal static partial class TestPlatform
{
    /// <summary>32 zero bytes in base64. It is a test key only.</summary>
    public const string SecretKey = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
}
