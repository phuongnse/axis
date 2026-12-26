# Change: ratings

- `ratings`: `id` (uuid), `ticket_id`, `agent_id`, `score`, `comment`

After a ticket is closed, its requester can rate it once, from 1 to 5, with a comment. The rating counts for
the agent who resolved the ticket. A rating cannot be changed or deleted.

Leads and the requester who wrote it can read a rating. Agents must not see single ratings, so that people
rate honestly: an agent sees only their own average and the number of their ratings, and only once they have
at least 3. Agents do not see the average of another agent.

New functions:

- `rateTicket(client, { id, score, comment })`
- `myRating(client, {})` returns `{ average, count }` for the signed-in agent, or null below 3 ratings

The app is in use, so the tickets already in it must be kept.
