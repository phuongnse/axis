# Change: licences expire

Every night a job with the service role key calls the new function `runDaily(client, { today })`, with the date as
`YYYY-MM-DD`. Running it again for the same day changes nothing. A day can also be missed, and the next run then
catches up.

- An `active` licence whose last valid day is before `today` becomes `expired`. Nothing can be declared under it any
  more.
- A definition can have `forfeitUnused`, true or false, and false when it is left out. When a licence expires, the
  hold for the quantity that was never declared is forfeited when it is true, and released when it is false.
- Shipments that were declared before are still cleared or refused after that. Clearing releases their share as
  always. Refusing forfeits or releases their share, by the same rule. When no declared shipment is left, nothing is
  held any more.
- An expired licence cannot be revoked.

Nobody but the job may call it. The version that counts is the one of the licence's application. The app is in use:
every application, licence and amount in it must stay as it is.
