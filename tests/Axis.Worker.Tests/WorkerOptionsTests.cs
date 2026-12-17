using Axis.Configuration.Packages;
using Axis.Processes.Instances;
using Axis.Processes.Work;
using Axis.Server.Tests;
using Axis.Tenancy.Platform;
using Axis.Worker;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace Axis.Worker.Tests;

/// <summary>The worker refuses a setting that cannot work, at startup and with the setting's name.</summary>
public sealed class WorkerOptionsTests
{
    [Theory]
    [InlineData("00:00:00")]
    [InlineData("-00:00:05")]
    public void A_metrics_interval_that_is_not_positive_stops_the_worker_at_startup_naming_the_setting(string interval)
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Worker:MetricsInterval"] = interval,
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Worker:MetricsInterval", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void An_idle_poll_ceiling_below_the_poll_interval_stops_the_worker_at_startup_naming_the_setting()
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Worker:PollInterval"] = "00:00:05",
            ["Worker:IdlePollCeiling"] = "00:00:02",
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Worker:IdlePollCeiling", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void An_idle_poll_ceiling_equal_to_the_poll_interval_builds_the_worker()
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Worker:PollInterval"] = "00:00:05",
            ["Worker:IdlePollCeiling"] = "00:00:05",
            ["Tenants:a:Hosts:0"] = "a.example.test",
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);
    }

    [Theory]
    [InlineData("OTEL_EXPORTER_OTLP_ENDPOINT")]
    [InlineData("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT")]
    [InlineData("OTEL_EXPORTER_OTLP_METRICS_ENDPOINT")]
    [InlineData("OTEL_EXPORTER_OTLP_LOGS_ENDPOINT")]
    public void An_http_otlp_endpoint_outside_Development_stops_the_worker_at_startup_naming_the_variable_and_not_its_value(string variable)
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            [variable] = "http://collector.example.test:4318",
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains(variable, exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("collector.example.test", exception.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Development", "http://collector.example.test:4318")]
    [InlineData("Production", "https://collector.example.test:4318")]
    public void An_http_otlp_endpoint_in_Development_and_an_https_one_elsewhere_build_the_worker(string environment, string endpoint)
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = environment, DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["OTEL_EXPORTER_OTLP_ENDPOINT"] = endpoint,
            ["Tenants:a:Hosts:0"] = "a.example.test",
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);
    }

    [Fact]
    public void A_delivery_attempts_setting_below_one_stops_the_worker_at_startup_naming_the_setting()
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Worker:DeliveryAttempts"] = "0",
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Worker:DeliveryAttempts", exception.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Worker:MaxPathsAtOnce")]
    [InlineData("Worker:MaxRepeatItems")]
    [InlineData("Worker:MaxRepeatPasses")]
    public void A_path_or_repeat_limit_setting_below_one_stops_the_worker_at_startup_naming_the_setting(string setting)
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            [setting] = "0",
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains(setting, exception.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Worker:Concurrency", "0")]
    [InlineData("Worker:Concurrency", "-5")]
    [InlineData("Worker:Concurrency", "many")]
    [InlineData("Worker:Quantum", "0")]
    [InlineData("Worker:Quantum", "-5")]
    [InlineData("Worker:Quantum", "many")]
    public void A_concurrency_or_quantum_setting_that_is_not_an_integer_of_at_least_one_stops_the_worker_at_startup_naming_the_setting(string setting, string value)
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            [setting] = value,
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains(setting, exception.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Extensions:Isolation", "sandbox")]
    [InlineData("Extensions:Isolation", "inprocess")]
    [InlineData("Extensions:Runners:Dotnet", "localhost")]
    [InlineData("Extensions:Runners:Dotnet", "localhost:0")]
    [InlineData("Extensions:Runners:Dotnet", "localhost:65536")]
    [InlineData("Extensions:Runners:Dotnet", ":5310")]
    [InlineData("Extensions:Runners:Node", "localhost")]
    [InlineData("Extensions:Runners:Node", "localhost:0")]
    [InlineData("Extensions:Runners:Node", "localhost:65536")]
    [InlineData("Extensions:Runners:Node", ":5310")]
    [InlineData("Extensions:Runners:Python", "localhost")]
    [InlineData("Extensions:Runners:Python", "localhost:0")]
    [InlineData("Extensions:Runners:Python", "localhost:65536")]
    [InlineData("Extensions:Runners:Python", ":5310")]
    [InlineData("Extensions:Runners:Application", "localhost")]
    [InlineData("Extensions:Runners:Application", "localhost:0")]
    [InlineData("Extensions:Runners:Application", "localhost:65536")]
    [InlineData("Extensions:Runners:Application", ":5310")]
    [InlineData("Extensions:ApplicationPackages", "maybe")]
    [InlineData("Extensions:ApplicationPackages", "1")]
    [InlineData("Extensions:Runners:ProxyPort", "-1")]
    [InlineData("Extensions:Runners:ProxyPort", "65536")]
    [InlineData("Extensions:Runners:ProxyPort", "1.5")]
    [InlineData("Extensions:Runners:ProxyPort", "abc")]
    public void An_isolation_or_package_host_setting_that_cannot_work_stops_the_worker_at_startup_naming_the_setting(string setting, string value)
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            [setting] = value,
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains(setting, exception.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("localhost")]
    [InlineData("localhost:0")]
    [InlineData(":5310")]
    public void Application_packages_on_stop_the_worker_at_startup_when_the_application_package_host_is_not_set_or_malformed(string? runner)
    {
        var builder = ApplicationPackagesBuilder(runner);

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Extensions:Runners:Application", exception.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("localhost:5310", "localhost", 5310)]
    [InlineData("[::1]:5310", "::1", 5310)]
    public void Application_packages_on_with_an_application_package_host_build_the_worker(string runner, string host, int port)
    {
        var builder = ApplicationPackagesBuilder(runner);

        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);
        using var built = builder.Build();

        Assert.Equal(new ApplicationPackageSettings(true, host, port), built.Services.GetRequiredService<ApplicationPackageSettings>());
    }

    [Fact]
    public void Application_packages_off_build_the_worker_without_an_application_package_host()
    {
        var builder = ApplicationPackagesBuilder(runner: null, setting: "false");

        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);
        using var built = builder.Build();

        Assert.False(built.Services.GetRequiredService<ApplicationPackageSettings>().On);
    }

    [Theory]
    [InlineData("Production")]
    [InlineData("Testing")]
    public void An_in_process_isolation_outside_development_stops_the_worker_at_startup_naming_the_setting(string environment)
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = environment, DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Extensions:Isolation"] = "inProcess",
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Extensions:Isolation", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void An_in_process_isolation_in_development_builds_the_worker()
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Development", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Extensions:Isolation"] = "inProcess",
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);
        using var host = builder.Build();

        Assert.True(host.Services.GetRequiredService<PackageIsolation>().InProcess);
    }

    [Theory]
    [InlineData("0")]
    [InlineData("-5")]
    [InlineData("many")]
    public void An_import_max_rows_setting_that_is_not_an_integer_of_at_least_one_stops_the_worker_at_startup_naming_the_setting(string value)
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Data:ImportMaxRows"] = value,
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Data:ImportMaxRows", exception.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("0")]
    [InlineData("-5")]
    [InlineData("many")]
    public void A_notification_retention_days_setting_that_is_not_an_integer_of_at_least_one_stops_the_worker_at_startup_naming_the_setting(string value)
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Notifications:RetentionDays"] = value,
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Notifications:RetentionDays", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Without_a_statement_timeout_setting_work_items_run_under_a_limit_of_one_minute()
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);

        using var services = builder.Services.BuildServiceProvider();
        Assert.Equal(TimeSpan.FromMinutes(1), services.GetRequiredService<WorkItemSettings>().StatementTimeout);
    }

    [Theory]
    [InlineData("00:00:00")]
    [InlineData("-00:00:05")]
    [InlineData("soon")]
    public void A_statement_timeout_setting_that_is_not_a_duration_of_at_least_a_millisecond_stops_the_worker_at_startup_naming_the_setting(string value)
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Worker:StatementTimeout"] = value,
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Worker:StatementTimeout", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Under_directory_without_a_secret_key_the_worker_stops_at_startup_naming_the_setting()
    {
        var builder = WorkerBuilder(source: "directory", secretKey: null);

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Platform:SecretKey", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Under_directory_a_production_worker_without_a_key_service_stops_at_startup_naming_the_kind_setting()
    {
        var builder = WorkerBuilder(source: "directory", secretKey: Convert.ToBase64String(new byte[32]));
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["KeyService:Kind"] = null,
            ["Platform:SecretKey"] = TestPlatform.SecretKey,
        });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("KeyService:Kind", exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(TestPlatform.SecretKey, exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Under_directory_a_production_worker_with_a_key_service_and_a_plain_key_stops_at_startup_naming_the_key_setting()
    {
        var builder = WorkerBuilder(source: "directory", secretKey: Convert.ToBase64String(new byte[32]));
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["Platform:SecretKey"] = TestPlatform.SecretKey });

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Platform:SecretKey", exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(TestPlatform.SecretKey, exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Under_directory_a_development_worker_is_built_with_a_plain_key_and_no_key_service()
    {
        var builder = WorkerBuilder(source: "directory", secretKey: Convert.ToBase64String(new byte[32]), environment: "Development");
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["KeyService:Kind"] = null,
            ["Platform:SecretKey"] = TestPlatform.SecretKey,
        });

        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);
    }

    [Fact]
    public void Under_directory_without_a_platform_connection_the_worker_stops_at_startup_naming_the_setting()
    {
        var builder = WorkerBuilder(source: "directory", secretKey: Convert.ToBase64String(new byte[32]), platform: null);

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("ConnectionStrings:Platform", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Under_directory_with_a_valid_secret_key_the_worker_is_built()
    {
        var builder = WorkerBuilder(source: "directory", secretKey: Convert.ToBase64String(new byte[32]));

        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);
    }

    [Fact]
    public void Under_configuration_the_worker_needs_no_secret_key()
    {
        var builder = WorkerBuilder(source: "configuration", secretKey: null);

        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);
    }

    [Fact]
    public void An_unknown_tenancy_source_stops_the_worker_at_startup_naming_the_setting()
    {
        var builder = WorkerBuilder(source: "file", secretKey: null);

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Tenancy:Source", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_mail_host_without_a_sender_stops_the_worker_at_startup_naming_the_setting()
    {
        var builder = EmailBuilder(("Email:Smtp:Host", "smtp.example.test"));

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("Email:From", exception.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Email:Smtp:Port", "0")]
    [InlineData("Email:Smtp:Port", "70000")]
    [InlineData("Email:Smtp:Port", "smtp-port-value")]
    [InlineData("Email:Smtp:UseTls", "maybe")]
    public void A_bad_mail_value_stops_the_worker_at_startup_naming_the_setting_and_never_quoting_the_value(string key, string value)
    {
        var builder = EmailBuilder(("Email:Smtp:Host", "smtp.example.test"), ("Email:From", "axis@example.test"), (key, value));

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains(key, exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(value, exception.Message.Replace(key, "", StringComparison.Ordinal), StringComparison.Ordinal);
    }

    [Fact]
    public void A_valid_mail_section_builds_the_worker_with_those_settings()
    {
        var builder = EmailBuilder(
            ("Email:Smtp:Host", "smtp.example.test"),
            ("Email:Smtp:Port", "2525"),
            ("Email:Smtp:UseTls", "false"),
            ("Email:From", "axis@example.test"));

        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);

        using var provider = builder.Services.BuildServiceProvider();
        var settings = provider.GetRequiredService<EmailDefaults>().Settings;
        Assert.NotNull(settings);
        Assert.Equal(("smtp.example.test", 2525, false, "axis@example.test"), (settings.Host, settings.Port, settings.UseTls, settings.From));
    }

    [Theory]
    [InlineData("Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=hunter2;SSL Mode=Prefer")]
    [InlineData("Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=hunter2")]
    public void Under_directory_a_production_worker_stops_at_startup_naming_the_platform_connection_without_full_certificate_checks(string platform)
    {
        var builder = WorkerBuilder(source: "directory", secretKey: Convert.ToBase64String(new byte[32]), platform: platform);

        var exception = Assert.Throws<InvalidOperationException>(() => builder.Services.AddAxisWorker(builder.Configuration, builder.Environment));

        Assert.Contains("ConnectionStrings:Platform", exception.Message, StringComparison.Ordinal);
        Assert.Contains("VerifyFull", exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("hunter2", exception.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Development")]
    [InlineData("Testing")]
    public void Under_directory_a_development_or_testing_worker_is_built_without_full_certificate_checks(string environment)
    {
        var builder = WorkerBuilder(
            source: "directory",
            secretKey: Convert.ToBase64String(new byte[32]),
            platform: "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
            environment: environment);

        builder.Services.AddAxisWorker(builder.Configuration, builder.Environment);
    }

    private static HostApplicationBuilder ApplicationPackagesBuilder(string? runner, string setting = "true")
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Extensions:ApplicationPackages"] = setting,
            ["Extensions:Runners:Application"] = runner,
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });
        return builder;
    }

    private static HostApplicationBuilder EmailBuilder(params (string Key, string? Value)[] settings)
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = "Production", DisableDefaults = true });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });
        builder.Configuration.AddInMemoryCollection(settings.ToDictionary(setting => setting.Key, setting => setting.Value));
        return builder;
    }

    private static HostApplicationBuilder WorkerBuilder(
        string source,
        string? secretKey,
        string? platform = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis;SSL Mode=VerifyFull",
        string environment = "Production")
    {
        var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = environment, DisableDefaults = true });

        // A production worker refuses a plain key and no key service, so the key is wrapped by a file key service. The tests of those
        // refusals set the settings themselves.
        var keyService = TestKeyService.WrappedKeySettings(secretKey ?? TestPlatform.SecretKey);
        keyService[TenantSecretCipher.KeySetting] = secretKey is null ? null : keyService[TenantSecretCipher.KeySetting];
        builder.Configuration.AddInMemoryCollection(keyService);
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Tenancy:Source"] = source,
            ["ConnectionStrings:Platform"] = platform,
            ["Tenants:a:Hosts:0"] = "a.example.test",

            // No database is opened: the worker is built, never started.
            ["Tenants:a:ConnectionString"] = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis",
        });
        return builder;
    }
}
