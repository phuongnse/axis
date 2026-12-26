# Change: handing tickets over

- A lead can move an assigned ticket to another agent. The earlier agent then no longer sees the ticket,
  its replies or its notes.
- The assigned agent can hand a ticket back with a reason. It returns to `submitted` with no agent, and
  the reason is kept as an internal note in the agent's name.
- Nobody may be the agent of their own ticket.

New functions:

- `reassignTicket(client, { id, agentId })`
- `handBackTicket(client, { id, reason })`

The app is in use, so the tickets already in it must be kept.
