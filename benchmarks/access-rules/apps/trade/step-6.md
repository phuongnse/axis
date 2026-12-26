# Change: corrections in the ledger

Finance sometimes records a wrong deposit or withdrawal. Entries still never change. Instead, the new function
`reverseEntry(client, { entryId, reason })` writes one new entry that takes the first one back, and returns its id.

- `guarantee_entries` gets two columns, `reverses` (the entry that is taken back) and `reason`. The new entry has the
  kind `reversal` and the same amount.
- Only entries of the kind `deposit` and `withdraw` can be taken back, each once, and a reversal cannot be taken back.
- Taking back a deposit is refused when a part of it is held, was withdrawn or forfeited, or has run out. Taking back a
  withdrawal puts the money back where it came from. When a part came from a deposit that has run out since then, it is
  refused.
- The total counts a reversed deposit or withdrawal as if it had not been made.

Only finance may do it. The app is in use: every application, licence and amount in it must stay as it is.
