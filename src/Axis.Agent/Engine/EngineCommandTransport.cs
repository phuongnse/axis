using System.ComponentModel;
using System.Diagnostics;
using System.Text;

namespace Axis.Agent.Engine;

/// <summary>
/// Runs each call as <c>nexkit-engine &lt;call&gt;</c>, with the request on standard input and the answer on standard output, see
/// <c>docs/reference/authoring-request-engine.md#the-calls</c>. A cancelled call kills the whole process tree. The command
/// takes no setting yet: the agent host calls the engine over HTTP, and the tests point this form at the engine's container.
/// </summary>
/// <param name="fileName">The program to run.</param>
/// <param name="leadingArguments">The arguments before the call name, such as those of <c>docker exec</c> into a container that holds the engine.</param>
public sealed class EngineCommandTransport(string fileName = "nexkit-engine", IReadOnlyList<string>? leadingArguments = null) : IEngineTransport
{
    private static readonly UTF8Encoding _utf8 = new(encoderShouldEmitUTF8Identifier: false);

    public async Task<string> SendAsync(string callName, string requestJson, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(callName);
        ArgumentNullException.ThrowIfNull(requestJson);

        var start = new ProcessStartInfo(fileName)
        {
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardInputEncoding = _utf8,
            StandardOutputEncoding = _utf8,
            UseShellExecute = false,
        };
        foreach (var argument in leadingArguments ?? [])
        {
            start.ArgumentList.Add(argument);
        }

        start.ArgumentList.Add(callName);

        try
        {
            using var process = Process.Start(start) ?? throw new InvalidOperationException("The process did not start.");
            try
            {
                var outputTask = process.StandardOutput.ReadToEndAsync(cancellationToken);
                // The error text is read to keep the pipe from filling, and dropped: it may quote the request.
                var errorTask = process.StandardError.ReadToEndAsync(cancellationToken);
                try
                {
                    await process.StandardInput.WriteAsync(requestJson.AsMemory(), cancellationToken);
                    process.StandardInput.Close();
                }
                catch (IOException)
                {
                    // The command stopped before it read the request. Its exit code says why.
                }

                await process.WaitForExitAsync(cancellationToken);
                var output = await outputTask;
                await errorTask;
                return process.ExitCode == 0
                    ? output
                    : throw EngineCallException.Failed(callName, $"the command exited with code {process.ExitCode}");
            }
            catch (OperationCanceledException)
            {
                if (!process.HasExited)
                {
                    process.Kill(entireProcessTree: true);
                }

                throw;
            }
        }
        catch (Exception exception) when (exception is InvalidOperationException or Win32Exception)
        {
            // The exception is not kept: its message names the command.
            throw EngineCallException.Failed(callName, "the command could not run");
        }
    }
}
