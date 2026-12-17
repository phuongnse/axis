namespace Axis.Data.Audit;

/// <summary>The actions an audit record names.</summary>
public static class AuditActions
{
    public const string RecordCreated = "record.created";

    public const string RecordUpdated = "record.updated";

    public const string RecordDeleted = "record.deleted";

    public const string RecordsImported = "records.imported";

    public const string RecordsExported = "records.exported";

    public const string ProcessStarted = "process.started";

    public const string ProcessStepCompleted = "process.stepCompleted";

    public const string ProcessCompleted = "process.completed";

    public const string ProcessFailed = "process.failed";

    public const string ProcessErrorPathTaken = "process.errorPathTaken";

    public const string ProcessCancelled = "process.cancelled";

    public const string ProcessRetried = "process.retried";

    public const string TaskCreated = "task.created";

    public const string TaskCompleted = "task.completed";

    public const string TaskClaimed = "task.claimed";

    public const string TaskReleased = "task.released";

    public const string TaskReassigned = "task.reassigned";

    public const string TaskPersonAdded = "task.personAdded";

    public const string TaskExpired = "task.expired";

    public const string TaskClosed = "task.closed";

    public const string TaskCancelled = "task.cancelled";

    public const string ConnectorCallStaged = "connector.callStaged";

    public const string ConnectorCalled = "connector.called";

    public const string ConnectorCallResolved = "connector.callResolved";

    public const string OperationStaged = "operation.staged";

    public const string OperationCalled = "operation.called";

    public const string OperationCallResolved = "operation.callResolved";

    public const string WebhookDelivered = "webhook.delivered";

    public const string DeadLetterRedelivered = "deadLetter.redelivered";

    public const string DeadLetterDiscarded = "deadLetter.discarded";

    public const string SessionSignedIn = "session.signedIn";

    public const string SessionSignedOut = "session.signedOut";

    public const string SessionSignInRefused = "session.signInRefused";

    public const string UserInvited = "user.invited";

    public const string UserInvitationResent = "user.invitationResent";

    public const string UserDisabled = "user.disabled";

    public const string UserEnabled = "user.enabled";

    public const string UserAuthenticatorReset = "user.authenticatorReset";

    public const string UserRoleGiven = "user.roleGiven";

    public const string UserRoleRemoved = "user.roleRemoved";

    /// <summary>
    /// The actions of an administrator on a person. The users list shows the newest one as Updated and Updated by, see
    /// <c>docs/reference/user-administration.md#read-routes</c>.
    /// </summary>
    public static readonly IReadOnlyList<string> UserAdministration =
    [
        UserInvited,
        UserInvitationResent,
        UserDisabled,
        UserEnabled,
        UserAuthenticatorReset,
        UserRoleGiven,
        UserRoleRemoved,
    ];

    public const string ApplicationAutoAcceptChanged = "application.autoAcceptChanged";

    public const string AuthoringRequestSent = "authoringRequest.sent";

    public const string AuthoringRequestApproved = "authoringRequest.approved";

    public const string AuthoringRequestAccepted = "authoringRequest.accepted";

    public const string AuthoringRequestDropped = "authoringRequest.dropped";

    public const string McpToolCalled = "mcp.toolCalled";

    public const string McpConsentRevoked = "mcp.consentRevoked";

    public const string PackageRunnerCreated = "packageRunner.created";

    public const string PackageRunnerRevoked = "packageRunner.revoked";

    public const string SecretAdded = "secret.added";

    public const string SecretChanged = "secret.changed";

    public const string SecretRemoved = "secret.removed";
}
