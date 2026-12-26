# Change: deposits that run out

A bank guarantee has an end date. `depositGuarantee` now takes an optional `validTo`, the last day of the deposit.
Deposits without it, and all deposits so far, never run out.

- A hold is taken from deposits that are valid at least until the licence's last valid day, or that never run out.
  Among them, the one that ends first is used first. When those deposits do not have enough left, the licence is not
  issued, even when the company has other money available.
- `withdrawGuarantee` also takes from the deposit that ends first, and only from deposits that have not run out.
- In `runDaily`, a deposit whose last day is before `today` runs out. Whatever is left of it and not held leaves the
  guarantee, as an entry of the new kind `expire`. What is held stays held. When a part of a hold on such a deposit
  is released later, that part leaves the guarantee in the same way at the same moment.
- The total is now deposits less withdrawals, forfeits and expired amounts.

The app is in use: every application, licence and amount in it must stay as it is, and licences already issued must
go on as before.
