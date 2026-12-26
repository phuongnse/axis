# Service desk

People ask our IT team for help in chat, and requests get lost. We want an app for it.

## Data

- `employees`: `id` (uuid), `name`, `role` (`requester`, `agent` or `lead`)
- `categories`: `id` (uuid), `name`
- `tickets`: `id` (uuid), `requester_id`, `agent_id`, `category_id`, `title`, `description`, `priority`
  (`low`, `normal`, `high` or `urgent`), `status`, `resolution`

`status` is `draft`, `submitted`, `assigned`, `resolved`, `closed` or `rejected`.

## How it works

1. A person writes a ticket for themselves. It starts as a draft, and they can delete it while it is one.
2. They submit it.
3. A lead sets the category and the priority and assigns it to an agent, or rejects it.
4. The assigned agent resolves it, with a resolution.
5. The requester closes a resolved ticket, or reopens it. A reopened ticket goes back to `assigned`, with
   the same agent.

The requester can change the title and description only while the ticket is a draft. They cannot write the
resolution. A requester sees only their own tickets. An agent also sees the tickets assigned to them. Leads
see every ticket except other people's drafts. Closed and rejected tickets are final. Only the administrator
changes employees and categories. Someone who is not signed in sees nothing.

## Functions

- `createTicket(client, { title, description })` returns the new ticket's id
- `updateTicket(client, { id, title, description })`, each field but `id` optional
- `deleteTicket(client, { id })`
- `submitTicket(client, { id })`
- `assignTicket(client, { id, agentId, categoryId, priority })`
- `rejectTicket(client, { id })`
- `resolveTicket(client, { id, resolution })`
- `closeTicket(client, { id })`
- `reopenTicket(client, { id })`
- `listTickets(client, {})` returns the tickets the person may see
