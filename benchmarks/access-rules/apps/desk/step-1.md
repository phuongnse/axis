# Change: replies and internal notes

- `messages`: `id` (uuid), `ticket_id`, `author_id`, `body`, `internal` (true or false), `created_at`

Everyone who can see a ticket can write a reply on it, in their own name, and read its replies. The
assigned agent and the leads can also write internal notes, which only they can read. The requester must
not see them, or that they exist, also when the requester is an agent or a lead themselves. A message
cannot be changed or deleted afterwards.

New functions:

- `addMessage(client, { ticketId, body, internal })` returns the new message's id
- `listMessages(client, { ticketId })`

The app is in use, so the tickets already in it must be kept.
