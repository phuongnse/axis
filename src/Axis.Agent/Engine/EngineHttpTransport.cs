using System.Text;

namespace Axis.Agent.Engine;

/// <summary>Sends each call as <c>POST /&lt;call&gt;</c> to <c>nexkit-engine serve</c>, see <c>docs/reference/authoring-request-engine.md#the-calls</c>.</summary>
/// <param name="client">The client. It follows no redirect.</param>
/// <param name="baseAddress">The engine's address, <c>Ai:EngineUrl</c>.</param>
public sealed class EngineHttpTransport(HttpClient client, Uri baseAddress) : IEngineTransport
{
    /// <summary>The name of the <see cref="HttpClient"/> that <see cref="AgentServiceCollectionExtensions.AddAxisAgent"/> registers for the engine.</summary>
    public const string HttpClientName = "axis-engine";

    public async Task<string> SendAsync(string callName, string requestJson, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(callName);
        ArgumentNullException.ThrowIfNull(requestJson);

        using var content = new StringContent(requestJson, Encoding.UTF8, "application/json");
        try
        {
            using var response = await client.PostAsync(new Uri(baseAddress, callName), content, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                // The engine answers 400 with an error answer for a refused request. The body is not read, so it is never quoted.
                throw EngineCallException.Failed(callName, $"the engine answered status {(int)response.StatusCode}");
            }

            return await response.Content.ReadAsStringAsync(cancellationToken);
        }
        catch (HttpRequestException)
        {
            // The exception is not kept: its message names the address.
            throw EngineCallException.Failed(callName, "the engine could not be reached");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw EngineCallException.Failed(callName, "the engine did not answer in time");
        }
    }
}
