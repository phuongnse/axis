using System.Globalization;
using Axis.Data.Engine;
using Axis.Tenancy.Platform;

namespace Axis.Agent;

/// <summary>The model bindings of the <c>Ai</c> settings, and the names of the default and review bindings.</summary>
public sealed class AiSettings
{
    private const string BindingsSection = "Ai:Bindings";
    private const string DefaultBindingSetting = "Ai:DefaultBinding";
    private const string ReviewBindingSetting = "Ai:ReviewBinding";

    /// <summary>The setting that names a file of scripted answers, see <c>docs/reference/model-bindings.md#bindings</c>.</summary>
    internal const string ScriptedAnswersFileSetting = "Ai:ScriptedAnswersFile";

    /// <summary>The setting that names the agent host's key file, see <c>docs/reference/model-bindings.md#bindings</c>.</summary>
    internal const string HostKeyFileSetting = "Ai:HostKeyFile";

    /// <summary>The fix rounds of a request when <c>Ai:FixRounds</c> is not set.</summary>
    public const int DefaultFixRounds = EngineSettings.DefaultFixRounds;

    /// <summary>The token budget of a request when <c>Ai:RequestTokenBudget</c> is not set.</summary>
    public const long DefaultRequestTokenBudget = EngineSettings.DefaultRequestTokenBudget;

    /// <summary>The time limit of a request when <c>Ai:RequestTimeout</c> is not set.</summary>
    public static TimeSpan DefaultRequestTimeout => EngineSettings.DefaultRequestTimeout;

    /// <summary>The address of NexKit's engine when <c>Ai:EngineUrl</c> is not set: the <c>engine</c> service of the Compose files, see <c>docs/reference/model-bindings.md#bindings</c>.</summary>
    public static Uri DefaultEngineUrl => EngineSettings.DefaultEngineUrl;

    /// <summary>The settings this class reads, as the model-bindings page names them.</summary>
    public static IReadOnlyList<string> SettingNames { get; } =
    [
        $"{BindingsSection}:<name>:Kind",
        $"{BindingsSection}:<name>:Endpoint",
        $"{BindingsSection}:<name>:Model",
        $"{BindingsSection}:<name>:KeyFile",
        $"{BindingsSection}:<name>:MaxOutputTokens",
        DefaultBindingSetting,
        ReviewBindingSetting,
        EngineSettings.FixRoundsSetting,
        EngineSettings.RequestTokenBudgetSetting,
        EngineSettings.RequestTimeoutSetting,
        EngineSettings.EngineUrlSetting,
        ScriptedAnswersFileSetting,
        HostKeyFileSetting,
    ];

    /// <summary>The bindings by name.</summary>
    public required IReadOnlyDictionary<string, ModelBinding> Bindings { get; init; }

    /// <summary>The binding that requests use, or <see langword="null"/> when AI authoring is off.</summary>
    public string? DefaultBinding { get; init; }

    /// <summary>The binding of the review session, or <see langword="null"/> to use the request's binding, or else the default binding.</summary>
    public string? ReviewBinding { get; init; }

    /// <summary>The most fix rounds one request gets, see <c>docs/reference/authoring-requests.md#budgets</c>.</summary>
    public int FixRounds { get; init; } = DefaultFixRounds;
    /// <summary>The tokens one request may use, see <c>docs/reference/authoring-requests.md#budgets</c>.</summary>
    public long RequestTokenBudget { get; init; } = DefaultRequestTokenBudget;

    /// <summary>How long a request may run after its plan is approved, see <c>docs/reference/authoring-requests.md#budgets</c>.</summary>
    public TimeSpan RequestTimeout { get; init; } = DefaultRequestTimeout;

    /// <summary>The address of NexKit's engine, which <c>nexkit-engine serve</c> listens on, see <c>docs/reference/authoring-request-engine.md#the-calls</c>.</summary>
    public Uri EngineUrl { get; init; } = DefaultEngineUrl;

    /// <summary>The four settings of the engine calls, as <see cref="EngineSettings"/> holds them.</summary>
    public EngineSettings Engine => new(EngineUrl, FixRounds, RequestTokenBudget, RequestTimeout);

    /// <summary>The file of recorded answers that every binding replays, or <see langword="null"/> to call the providers. Only Development and Testing accept it.</summary>
    public string? ScriptedAnswersFile { get; init; }

    /// <summary>The file of the agent host's key pair, or <see langword="null"/> when none is set or AI authoring is off, see <see cref="AgentHostKey"/>. Only <see cref="AgentHostKey.Load"/> reads the file.</summary>
    public string? HostKeyFile { get; init; }

    /// <summary>The output limit of the binding. A name that is not configured, which only the scripted adapter of the tests answers for, gets the default.</summary>
    public int MaxOutputTokensOf(string binding) =>
        Bindings.TryGetValue(binding, out var found) ? found.MaxOutputTokens : ModelBinding.DefaultMaxOutputTokens;

    /// <summary>
    /// Reads every value by hand and never binds, because a conversion error of the binder quotes the value.
    /// Each error names its setting and never a value, a path or a key.
    /// </summary>
    /// <exception cref="InvalidOperationException">
    /// A binding has an unknown kind, no model, a key file that cannot be read or a <c>MaxOutputTokens</c> that is not a whole number of at least 1,
    /// the default or review binding names no binding, <c>Ai:FixRounds</c> is not a whole number of at least 0,
    /// <c>Ai:RequestTokenBudget</c> is not a whole number of at least 1, <c>Ai:RequestTimeout</c> is not a positive time span,
    /// or <c>Ai:EngineUrl</c> is not an absolute http or https URL.
    /// </exception>
    public static AiSettings Load(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);

        var bindings = new Dictionary<string, ModelBinding>(StringComparer.OrdinalIgnoreCase);
        foreach (var section in configuration.GetSection(BindingsSection).GetChildren())
        {
            bindings[section.Key] = LoadBinding(configuration, section.Key);
        }

        var defaultBinding = NamedBinding(configuration, DefaultBindingSetting, bindings);
        var reviewBinding = NamedBinding(configuration, ReviewBindingSetting, bindings);
        var engine = EngineSettings.Load(configuration);
        return new AiSettings
        {
            Bindings = bindings,
            DefaultBinding = defaultBinding,
            HostKeyFile = defaultBinding is null ? null : Text(configuration[HostKeyFileSetting]),
            ReviewBinding = reviewBinding,
            FixRounds = engine.FixRounds,
            RequestTokenBudget = engine.RequestTokenBudget,
            RequestTimeout = engine.RequestTimeout,
            EngineUrl = engine.EngineUrl,
            ScriptedAnswersFile = Text(configuration[ScriptedAnswersFileSetting]),
        };
    }

    private static ModelBinding LoadBinding(IConfiguration configuration, string name)
    {
        var prefix = $"{BindingsSection}:{name}";

        var kind = configuration[$"{prefix}:Kind"] switch
        {
            AiProviders.Anthropic => ModelBindingKind.Anthropic,
            AiProviders.OpenAiCompatible => ModelBindingKind.OpenAiCompatible,
            _ => throw new InvalidOperationException($"'{prefix}:Kind' must be 'anthropic' or 'openai-compatible'."),
        };

        if (string.IsNullOrWhiteSpace(configuration[$"{prefix}:Model"]))
        {
            throw new InvalidOperationException($"'{prefix}:Model' must not be empty.");
        }

        return new ModelBinding
        {
            Name = name,
            Kind = kind,
            Endpoint = Text(configuration[$"{prefix}:Endpoint"]),
            Model = configuration[$"{prefix}:Model"]!.Trim(),
            Key = ReadKey(configuration[$"{prefix}:KeyFile"], $"{prefix}:KeyFile"),
            MaxOutputTokens = MaxOutputTokens(configuration[$"{prefix}:MaxOutputTokens"], $"{prefix}:MaxOutputTokens"),
        };
    }

    private static string? ReadKey(string? file, string setting)
    {
        if (string.IsNullOrWhiteSpace(file))
        {
            return null;
        }

        try
        {
            return File.ReadAllText(file).Trim();
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            // The exception is not kept: its message holds the path.
            throw new InvalidOperationException($"'{setting}' names a file that cannot be read.");
        }
    }

    private static int MaxOutputTokens(string? text, string setting)
    {
        if (string.IsNullOrEmpty(text))
        {
            return ModelBinding.DefaultMaxOutputTokens;
        }

        return int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var tokens) && tokens >= 1
            ? tokens
            : throw new InvalidOperationException($"'{setting}' must be a whole number of at least 1.");
    }

    private static string? NamedBinding(IConfiguration configuration, string setting, Dictionary<string, ModelBinding> bindings)
    {
        var name = Text(configuration[setting]);
        return name is null || bindings.ContainsKey(name)
            ? name
            : throw new InvalidOperationException($"'{setting}' names no binding under '{BindingsSection}'.");
    }

    private static string? Text(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
