using Axis.Core.Telemetry;
using Axis.Integration.Tests;
using Microsoft.Extensions.DependencyInjection;
using Xunit.Sdk;

namespace Axis.Worker.Tests;

/// <summary>The round wait of <see cref="WorkerPolls"/> returns once two polls of its own host ran, see docs/testing.md#rules-for-tests.</summary>
public sealed class WorkerPollsTests
{
    [Fact]
    public async Task The_round_wait_returns_a_rise_of_two_after_two_polls()
    {
        using var services = new ServiceCollection().AddMetrics().AddSingleton<WorkerPollMetrics>().BuildServiceProvider();
        var metrics = services.GetRequiredService<WorkerPollMetrics>();
        using var polls = new WorkerPolls(services);

        var round = polls.WaitForRoundAsync();
        metrics.RecordPoll(found: false);
        metrics.RecordPoll(found: true);

        Assert.Equal(2, await round);
    }

    [Fact]
    public async Task The_round_wait_fails_with_the_rise_it_saw_after_one_poll()
    {
        using var services = new ServiceCollection().AddMetrics().AddSingleton<WorkerPollMetrics>().BuildServiceProvider();
        var metrics = services.GetRequiredService<WorkerPollMetrics>();
        using var polls = new WorkerPolls(services);

        var round = polls.WaitForRoundAsync(TimeSpan.FromMilliseconds(500));
        metrics.RecordPoll(found: true);

        var exception = await Assert.ThrowsAnyAsync<XunitException>(() => round);
        Assert.Equal("The worker's poll count did not rise by 2 after the step. Last value: 1", exception.Message);
    }

    [Fact]
    public async Task Polls_of_another_host_do_not_count()
    {
        using var services = new ServiceCollection().AddMetrics().AddSingleton<WorkerPollMetrics>().BuildServiceProvider();
        using var otherServices = new ServiceCollection().AddMetrics().AddSingleton<WorkerPollMetrics>().BuildServiceProvider();
        var otherMetrics = otherServices.GetRequiredService<WorkerPollMetrics>();
        using var polls = new WorkerPolls(services);

        var round = polls.WaitForRoundAsync(TimeSpan.FromMilliseconds(500));
        otherMetrics.RecordPoll(found: true);
        otherMetrics.RecordPoll(found: false);

        var exception = await Assert.ThrowsAnyAsync<XunitException>(() => round);
        Assert.Equal("The worker's poll count did not rise by 2 after the step. Last value: 0", exception.Message);
    }

    [Fact]
    public async Task The_round_wait_of_two_tenants_returns_after_four_polls()
    {
        using var services = new ServiceCollection().AddMetrics().AddSingleton<WorkerPollMetrics>().BuildServiceProvider();
        var metrics = services.GetRequiredService<WorkerPollMetrics>();
        using var polls = new WorkerPolls(services, tenants: 2);

        var round = polls.WaitForRoundAsync();
        for (var i = 0; i < 4; i++)
        {
            metrics.RecordPoll(found: true);
        }

        Assert.Equal(4, await round);
    }

    [Fact]
    public async Task The_round_wait_of_two_tenants_fails_with_the_rise_it_saw_after_three_polls()
    {
        using var services = new ServiceCollection().AddMetrics().AddSingleton<WorkerPollMetrics>().BuildServiceProvider();
        var metrics = services.GetRequiredService<WorkerPollMetrics>();
        using var polls = new WorkerPolls(services, tenants: 2);

        var round = polls.WaitForRoundAsync(TimeSpan.FromMilliseconds(500));
        for (var i = 0; i < 3; i++)
        {
            metrics.RecordPoll(found: true);
        }

        var exception = await Assert.ThrowsAnyAsync<XunitException>(() => round);
        Assert.Equal("The worker's poll count did not rise by 4 after the step. Last value: 3", exception.Message);
    }
}
