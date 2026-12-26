# Change: comments

People want to discuss a request where it is.

- `comments`: `id` (uuid), `request_id`, `author_id`, `body`, `created_at`

Everyone who can see a request can read its comments and add one, in their own name. A comment cannot be
changed or deleted afterwards, because the auditors read them.

New functions:

- `addComment(client, { requestId, body })` returns the new comment's id
- `listComments(client, { requestId })`

The app is in use, so the requests already in it must be kept.
