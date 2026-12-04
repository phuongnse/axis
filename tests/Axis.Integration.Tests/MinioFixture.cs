using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Axis.Server.Tests;
using DotNet.Testcontainers.Builders;
using DotNet.Testcontainers.Containers;

namespace Axis.Integration.Tests;

/// <summary>
/// One real MinIO container, an S3-compatible object store, for the tests of a class. It supports object-locked buckets, as the
/// backup storage of a cell is, and server-side encryption. The fixture starts the container before the class's first test and removes it after the last.
/// Each test makes a bucket of its own, so no test sees another's objects. A test reaches the store only through the helpers of this class,
/// which retry a dropped connection, and never makes an S3 client of its own, see docs/testing.md#rules-for-tests.
/// </summary>
public sealed class MinioFixture : IAsyncLifetime
{
    // MinIO no longer publishes its images on Docker Hub, so this is the last Bitnami build, which keeps its tag.
    public const string Image = "bitnamilegacy/minio:2025.7.23";

    private const int ApiContainerPort = 9000;

    // The image logs this line once, after its setup server has stopped and just before it starts the final server. Any answer
    // after the line comes from the final server. If a later image drops the line, count MinIO's own banner line, such as 'API: http', until it appears twice.
    private const string FinalStartLine = "** Starting MinIO **";

    private static readonly TimeSpan[] _waits = [TimeSpan.FromMilliseconds(500), TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(4)];

    private readonly IContainer _container;

    private AmazonS3Client? _client;

    public MinioFixture()
    {
        AccessKey = $"axis{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(6))}";
        SecretKey = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        _container = new ContainerBuilder(Image)
            .WithEnvironment("MINIO_ROOT_USER", AccessKey)
            .WithEnvironment("MINIO_ROOT_PASSWORD", SecretKey)

            // MinIO accepts server-side encryption only when it has a key, and the tenant export stores its ZIP encrypted.
            .WithEnvironment("MINIO_KMS_SECRET_KEY", "axis-test:" + Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)))
            .WithPortBinding(ApiContainerPort, assignRandomHostPort: true)
            .WithWaitStrategy(Wait.ForUnixContainer().UntilHttpRequestIsSucceeded(request => request.ForPort(ApiContainerPort).ForPath("/minio/health/ready")))
            .Build();
    }

    /// <summary>The address of the service, with the published port.</summary>
    public string ServiceUrl => $"http://{_container.Hostname}:{_container.GetMappedPublicPort(ApiContainerPort)}";

    public string AccessKey { get; }

    public string SecretKey { get; }

    private AmazonS3Client Client => _client ?? throw new InvalidOperationException("The fixture has not started.");

    public async ValueTask InitializeAsync()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        await _container.StartAsync(cancellationToken);
        _client = NewClient();

        // The image starts the server once to set it up, stops it, then starts the final server, so the health check and one answer
        // can come from the setup server. The wait is for the final-start line, then for the final server to answer.
        await WaitUntilReadyAsync(
            async token =>
            {
                var (stdout, stderr) = await _container.GetLogsAsync(ct: token);
                return stdout + stderr;
            },
            token => _client.ListBucketsAsync(token),
            cancellationToken);
    }

    public async ValueTask DisposeAsync()
    {
        _client?.Dispose();
        await _container.DisposeAsync();
    }

    /// <summary>
    /// Returns when the image's final server answers. Until the log holds the final-start line, the server that answers is the setup server, so
    /// <paramref name="answer"/> is not called. After the line, a refused or dropped connection is tried again, as the wait reads the state every
    /// 50 ms. The wait fails, naming the line and the last state, when <paramref name="timeout"/> ends first, 60 seconds by default.
    /// </summary>
    internal static Task WaitUntilReadyAsync(Func<CancellationToken, Task<string>> readLog, Func<CancellationToken, Task> answer, CancellationToken cancellationToken, TimeSpan? timeout = null) =>
        Polling.WaitForAsync(
            async () =>
            {
                if (!(await readLog(cancellationToken)).Contains(FinalStartLine, StringComparison.Ordinal))
                {
                    return "no final-start line";
                }

                try
                {
                    await answer(cancellationToken);
                    return "ready";
                }
                catch (Exception exception) when ((exception is AmazonServiceException or HttpRequestException) || IsDroppedConnection(exception))
                {
                    return $"not answering: {exception.Message}";
                }
            },
            state => state == "ready",
            $"MinIO did not log '{FinalStartLine}' and answer within the wait.",
            timeout ?? TimeSpan.FromSeconds(60));

    /// <summary>The whole object. When MinIO drops a connection, answers that the client disconnected or ends a response early, the read starts again from the start, up to five tries.</summary>
    public Task<byte[]> ReadObjectAsync(string bucket, string key, CancellationToken cancellationToken) =>
        ReadWholeAsync(token => Client.GetObjectAsync(bucket, key, token), cancellationToken);

    internal static async Task<byte[]> ReadWholeAsync(Func<CancellationToken, Task<GetObjectResponse>> get, CancellationToken cancellationToken, Func<TimeSpan, CancellationToken, Task>? wait = null)
    {
        byte[] bytes = [];
        await RetryDroppedAsync(
            async token =>
            {
                using var response = await get(token);
                using var memory = new MemoryStream();
                await response.ResponseStream.CopyToAsync(memory, token);
                bytes = memory.ToArray();
            },
            wait,
            cancellationToken);
        return bytes;
    }

    /// <summary>Stores the whole object. When MinIO drops a connection or answers that the client disconnected during the upload, the upload starts again from the first byte, up to five tries.</summary>
    public Task UploadObjectAsync(string bucket, string key, byte[] bytes, CancellationToken cancellationToken) =>
        UploadWholeAsync((request, token) => Client.PutObjectAsync(request, token), bucket, key, bytes, cancellationToken);

    internal static Task UploadWholeAsync(Func<PutObjectRequest, CancellationToken, Task> put, string bucket, string key, byte[] bytes, CancellationToken cancellationToken, Func<TimeSpan, CancellationToken, Task>? wait = null) =>
        RetryDroppedAsync(
            async token =>
            {
                using var content = new MemoryStream(bytes);
                await put(new PutObjectRequest { BucketName = bucket, Key = key, InputStream = content }, token);
            },
            wait,
            cancellationToken);

    /// <summary>Creates the bucket. With <c>retentionDays</c> it has object lock and a compliance default retention of that many days. When MinIO drops a connection or answers that the client disconnected, the create starts again, up to five tries; a create that finds the bucket already owned counts as created, because the SDK may already have sent it once.</summary>
    public async Task CreateBucketAsync(string bucket, CancellationToken cancellationToken, int? retentionDays = null)
    {
        await CreateBucketAsync((request, token) => Client.PutBucketAsync(request, token), bucket, cancellationToken, retentionDays is not null);
        if (retentionDays is not null)
        {
            // The same request again sets the same default, so a try after a lost answer is safe.
            await RetryDroppedAsync(
                token => Client.PutObjectLockConfigurationAsync(
                    new PutObjectLockConfigurationRequest
                    {
                        BucketName = bucket,
                        ObjectLockConfiguration = new ObjectLockConfiguration
                        {
                            ObjectLockEnabled = ObjectLockEnabled.Enabled,
                            Rule = new ObjectLockRule { DefaultRetention = new DefaultRetention { Mode = ObjectLockRetentionMode.Compliance, Days = retentionDays.Value } },
                        },
                    },
                    token),
                null,
                cancellationToken);
        }
    }

    internal static Task CreateBucketAsync(Func<PutBucketRequest, CancellationToken, Task> put, string bucket, CancellationToken cancellationToken, bool objectLock = false, Func<TimeSpan, CancellationToken, Task>? wait = null) =>
        RetryDroppedAsync(
            async token =>
            {
                try
                {
                    await put(new PutBucketRequest { BucketName = bucket, ObjectLockEnabledForBucket = objectLock }, token);
                }
                catch (AmazonS3Exception exception) when (exception.ErrorCode == "BucketAlreadyOwnedByYou")
                {
                    // The SDK or an earlier try may already have created the bucket, and only the answer was lost.
                    // Every caller uses a fresh random name, so a bucket owned by this key is the one the test asked for.
                }
            },
            wait,
            cancellationToken);

    /// <summary>The keys of the bucket, sorted ordinally. When MinIO drops a connection or answers that the client disconnected, the list is sent again, up to five tries.</summary>
    public Task<List<string>> ListKeysAsync(string bucket, CancellationToken cancellationToken) =>
        ListKeysAsync((request, token) => Client.ListObjectsV2Async(request, token), bucket, cancellationToken);

    /// <summary>How the object is encrypted at rest. When MinIO drops a connection or answers that the client disconnected, the read is sent again, up to five tries.</summary>
    public async Task<ServerSideEncryptionMethod> EncryptionAsync(string bucket, string key, CancellationToken cancellationToken)
    {
        ServerSideEncryptionMethod? method = null;
        await RetryDroppedAsync(
            async token => method = (await Client.GetObjectMetadataAsync(bucket, key, token)).ServerSideEncryptionMethod,
            null,
            cancellationToken);
        return method!;
    }

    internal static async Task<List<string>> ListKeysAsync(Func<ListObjectsV2Request, CancellationToken, Task<ListObjectsV2Response>> list, string bucket, CancellationToken cancellationToken, Func<TimeSpan, CancellationToken, Task>? wait = null)
    {
        List<string> keys = [];
        await RetryDroppedAsync(
            async token =>
            {
                var response = await list(new ListObjectsV2Request { BucketName = bucket }, token);
                keys = [.. (response.S3Objects ?? []).Select(item => item.Key).Order(StringComparer.Ordinal)];
            },
            wait,
            cancellationToken);
        return keys;
    }

    private static async Task RetryDroppedAsync(Func<CancellationToken, Task> attempt, Func<TimeSpan, CancellationToken, Task>? wait, CancellationToken cancellationToken)
    {
        wait ??= Task.Delay;
        for (var tries = 0; ; tries++)
        {
            try
            {
                await attempt(cancellationToken);
                return;
            }
            catch (Exception exception) when (tries < _waits.Length && IsDroppedConnection(exception))
            {
                await wait(_waits[tries], cancellationToken);
            }
        }
    }

    internal static bool IsDroppedConnection(Exception exception)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            if (current is IOException or HttpRequestException or SocketException or AmazonS3Exception { ErrorCode: "ClientDisconnected" } or AmazonS3Exception { StatusCode: (HttpStatusCode)499 })
            {
                return true;
            }

            // The SDK may keep neither the code nor the status when the body of MinIO's answer is cut, and only the words stay.
            if (current is AmazonS3Exception && current.Message.StartsWith("Client disconnected", StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>The fixture's one client of the service, with path-style addressing. Only the fixture makes a client.</summary>
    private AmazonS3Client NewClient() =>
        new AmazonS3Client(
            new BasicAWSCredentials(AccessKey, SecretKey),
            new AmazonS3Config { ServiceURL = ServiceUrl, ForcePathStyle = true, AuthenticationRegion = "us-east-1" });
}
