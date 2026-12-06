using System.Globalization;
using Microsoft.Extensions.Configuration;

namespace Axis.Data.Engine;

/// <summary>
/// The settings of the <c>Ai</c> section that a call to NexKit's engine needs: its address and the budgets that <see cref="EnginePolicies.Step"/> sends.
/// The agent host and the server read them through <see cref="Load"/>, see <c>docs/reference/model-bindings.md#bindings</c>.
/// </summary>
/// <param name="EngineUrl">The address of NexKit's engine, which <c>nexkit-engine serve</c> listens on, see <c>docs/reference/authoring-request-engine.md#the-calls</c>.</param>
/// <param name="FixRounds">The most fix rounds one request gets, see <c>docs/reference/authoring-requests.md#budgets</c>.</param>
/// <param name="RequestTokenBudget">The tokens one request may use, see <c>docs/reference/authoring-requests.md#budgets</c>.</param>
/// <param name="RequestTimeout">How long a request may run after its plan is approved, see <c>docs/reference/authoring-requests.md#budgets</c>.</param>
public sealed record EngineSettings(Uri EngineUrl, int FixRounds, long RequestTokenBudget, TimeSpan RequestTimeout)
{
    /// <summary>The setting of <see cref="FixRounds"/>.</summary>
    public const string FixRoundsSetting = "Ai:FixRounds";

    /// <summary>The setting of <see cref="RequestTokenBudget"/>.</summary>
    public const string RequestTokenBudgetSetting = "Ai:RequestTokenBudget";

    /// <summary>The setting of <see cref="RequestTimeout"/>.</summary>
    public const string RequestTimeoutSetting = "Ai:RequestTimeout";

    /// <summary>The setting of <see cref="EngineUrl"/>.</summary>
    public const string EngineUrlSetting = "Ai:EngineUrl";

    /// <summary>The fix rounds of a request when <c>Ai:FixRounds</c> is not set.</summary>
    public const int DefaultFixRounds = 3;

    /// <summary>The token budget of a request when <c>Ai:RequestTokenBudget</c> is not set.</summary>
    public const long DefaultRequestTokenBudget = 2_000_000;

    /// <summary>The time limit of a request when <c>Ai:RequestTimeout</c> is not set.</summary>
    public static readonly TimeSpan DefaultRequestTimeout = TimeSpan.FromMinutes(30);

    /// <summary>The address of NexKit's engine when <c>Ai:EngineUrl</c> is not set: the <c>engine</c> service of the Compose files, see <c>docs/reference/model-bindings.md#bindings</c>.</summary>
    public static readonly Uri DefaultEngineUrl = new("http://engine:8080");

    /// <summary>
    /// Reads the four settings by hand and never binds, because a conversion error of the binder quotes the value.
    /// Each error names its setting and never a value.
    /// </summary>
    /// <exception cref="InvalidOperationException">
    /// <c>Ai:FixRounds</c> is not a whole number of at least 0, <c>Ai:RequestTokenBudget</c> is not a whole number of at least 1,
    /// <c>Ai:RequestTimeout</c> is not a positive time span, or <c>Ai:EngineUrl</c> is not an absolute http or https URL.
    /// </exception>
    public static EngineSettings Load(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);

        // Read in this order, so that the first bad setting of several is the one the error names.
        var fixRounds = ReadFixRounds(configuration[FixRoundsSetting]);
        var budget = ParseTokenBudget(configuration[RequestTokenBudgetSetting]);
        var timeout = ParseTimeout(configuration[RequestTimeoutSetting]);
        return new EngineSettings(ParseEngineUrl(configuration[EngineUrlSetting]), fixRounds, budget, timeout);
    }

    private static int ReadFixRounds(string? text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return DefaultFixRounds;
        }

        return int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var rounds)
            ? rounds
            : throw new InvalidOperationException($"'{FixRoundsSetting}' must be a whole number of at least 0.");
    }

    private static long ParseTokenBudget(string? text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return DefaultRequestTokenBudget;
        }

        return long.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var tokens) && tokens >= 1
            ? tokens
            : throw new InvalidOperationException($"'{RequestTokenBudgetSetting}' must be a whole number of at least 1.");
    }

    private static TimeSpan ParseTimeout(string? text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return DefaultRequestTimeout;
        }

        return TimeSpan.TryParse(text, CultureInfo.InvariantCulture, out var timeout) && timeout > TimeSpan.Zero
            ? timeout
            : throw new InvalidOperationException($"'{RequestTimeoutSetting}' must be a positive time span, such as 00:30:00.");
    }

    private static Uri ParseEngineUrl(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return DefaultEngineUrl;
        }

        return Uri.TryCreate(text.Trim(), UriKind.Absolute, out var url) && url.Scheme is "http" or "https"
            ? url
            : throw new InvalidOperationException($"'{EngineUrlSetting}' must be an absolute http or https URL.");
    }
}
