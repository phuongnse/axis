# Change: a licence moves to another company

A director can move an `active` licence to another company, with the new function
`transferLicence(client, { licenceId, toCompanyId })`.

- It is refused while the licence has a declared shipment that is not yet cleared or refused.
- What is still held is released for the old company, and the same amount is held for the new one, from its own
  guarantee, by the same rules as when a licence is issued. When the new company does not have enough, nothing
  changes.
- From then on the new company declares shipments and sees the licence and its own shipments. It does not see the
  application, the payments or the shipments of the old company.
- The old company no longer sees the licence itself. It still sees its application, its own shipments and its own
  ledger entries.
- A licence can be moved more than once.

The app is in use: every application, licence and amount in it must stay as it is.
