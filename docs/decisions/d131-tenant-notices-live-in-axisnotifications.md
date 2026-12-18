# D131. Tenant notices live in axis.notifications

Status: **Agreed**

## Context

A tenant's administrators need to hear about the tenant as a whole, for example when the worker holds
emails past the [emails a day](../reference/tenant-quotas.md#emails-a-day) quota. No application sends
such a notice, while every notification of [D73](d73-in-app-and-email-notifications.md) belongs to an
application. A person may also need to hear about their own platform work, such as an AI request,
that no application sends.

## Decision

- **A tenant notice is a row of `axis.notifications`** with no application and no release, so no
  application lists it.
- **Its texts are platform texts,** not texts of a release.
- **Its recipient is a platform role kind or one person.** A role kind, such as `administrator`,
  is resolved by the server to the role that `Users:AdministratorRole` names when the notice is
  read. A notice for one person has the recipient kind `platformUser` and the person's user id as
  its recipient. Only that person sees it, and an administrator does not see another person's notice.
- **Platform routes and a bell on the platform site** list the notices and mark them read.

The detail is in [in-app notifications](../reference/notifications.md#in-app-notifications).

## Consequences

- One table, one retention and one read-mark model serve every in-app notice, with no fake
  application.
- Changing `Users:AdministratorRole` needs no rewrite of stored notices.
- A notice for one person needs no role, so a user who is not an administrator still gets it.
