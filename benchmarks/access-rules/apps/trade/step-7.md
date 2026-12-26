# Change: amendments

A company can ask to change the quantity and the value of an `active` licence.

- `requestAmendment(client, { licenceId, quantity, value })` returns the new amendment's id. The company that has the
  licence asks. A licence has at most one open amendment.
- `decideAmendment(client, { amendmentId, decision })`, where `decision` is `approve` or `reject`. An officer decides.
- The new quantity cannot be below what is cleared and declared already, and must be above zero. This holds when it is
  asked and when it is decided. The value cannot be below zero.
- When it is approved, the hold becomes the new value times the guarantee rate, times the part of the new quantity that
  is not cleared yet. The difference is held or released at once. More is held by the same rules as when a licence is
  issued, and when there is not enough, the approval is refused and the amendment stays open. The rate is the one of
  the licence's own version.
- Shares released afterwards are worked out from the new quantity and value: a shipment releases the new value times the
  guarantee rate, times its quantity divided by the new quantity.
- When the new quantity is cleared already, the licence becomes `used`.
- An open amendment lapses when the licence is no longer active or moves to another company.

The app is in use: every application, licence and amount in it must stay as it is.
