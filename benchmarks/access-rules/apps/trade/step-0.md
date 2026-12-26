# Trade licences

We issue import and export licences. The kinds of licence change often, so an administrator must be able to
set up a new kind, with its own form, papers, approval steps and fee, without a developer. Companies put up
a guarantee, and each licence holds a part of it until the goods are cleared.

## Data

- `companies`: `id` (uuid), `name`
- `people`: `id` (uuid), `name`, `role` (`applicant`, `officer`, `inspector`, `director`, `finance` or
  `admin`), `company_id` (only for an applicant)
- `guarantee_entries`: `id` (uuid), `company_id`, `licence_id` (empty for `deposit` and `withdraw`), `kind`
  (`deposit`, `withdraw`, `hold`, `release` or `forfeit`), `amount` (always above zero), `created_at`

How the rest is stored is up to you. All money has two decimals and is rounded half up.

## Licence types

An administrator publishes a licence type as a definition. Publishing the same `code` again makes the next
version, and earlier versions never change. A definition looks like this:

```json
{
  "name": "Chemicals import",
  "fields": [
    { "key": "goods", "label": "Goods", "type": "text", "required": true },
    { "key": "quantity", "label": "Quantity", "type": "number", "required": true, "min": 1 },
    { "key": "value", "label": "Value", "type": "number", "required": true, "min": 0 },
    { "key": "hazard", "label": "Hazard class", "type": "choice", "choices": ["none", "low", "high"], "required": true },
    { "key": "unCode", "label": "UN code", "type": "text", "required": true, "when": { "field": "hazard", "in": ["low", "high"] } }
  ],
  "documents": [
    { "key": "invoice", "label": "Invoice" },
    { "key": "safety", "label": "Safety sheet", "when": { "field": "hazard", "equals": "high" } }
  ],
  "steps": [
    { "key": "check", "role": "officer" },
    { "key": "inspect", "role": "inspector", "when": { "field": "hazard", "equals": "high" } },
    { "key": "sign", "role": "director", "when": { "field": "value", "above": 50000 } }
  ],
  "fee": { "base": 100, "rate": 0.001, "of": "value", "surcharges": [{ "amount": 250, "when": { "field": "hazard", "equals": "high" } }] },
  "quantityField": "quantity",
  "valueField": "value",
  "guaranteeRate": 0.1,
  "validDays": 180
}
```

- A field's type is `text`, `number`, `date` (`YYYY-MM-DD`), `boolean` or `choice`. A number may have `min` and
  `max`, which are allowed values themselves.
- `when` is one condition on a field: `equals` a value, `in` a list, or `above` a number. Without `when`, the
  part always applies. A condition on a field that has no answer, or that does not apply itself, is not met.
- The fee is `base`, plus `rate` times the answer of the field `of`, plus each surcharge whose condition is met.
  `surcharges` may be left out.
- A definition is refused when a key is used twice among the fields, the documents or the steps, when a
  condition, `of`, `quantityField` or `valueField` names a field that does not exist, when a step's role is not
  `officer`, `inspector` or `director`, or when there is no step.

## Applications

1. An applicant creates an application for their company. It starts as a `draft`. A draft always follows the
   newest version of its type.
2. They add the papers, by key and file name only. Uploading files comes later.
3. They submit it. Every answer must fit its field, every required field that applies must be answered, and
   every document that applies must be there. An answer to a field that does not apply is dropped, and an
   answer to an unknown field is refused. The version in force at the first submission stays with the
   application for good, also when a newer one is published later.
4. The fee is worked out at submission. Finance records payments, in one or more parts, never more than what is
   still open. Nobody decides a step before the fee is paid in full.
5. The status is `in_review` while the steps that apply are decided in their order, each by a person with the
   step's role. The same person never decides two steps of one application. Each step is approved, returned or
   rejected, with a comment.
6. A `returned` application can be changed and submitted again. It then starts at the first step again, with
   all steps undecided. Payments made before still count. When the fee has gone up, the difference is still to
   pay, and when it has gone down, nothing is paid back.
7. When the last step is approved the application is `approved`. `rejected` is final.

## Licences and the guarantee

- Finance records what a company deposits, and what it takes back. A company can only take back what is not held.
- An officer issues the licence of an approved application, once. Its quantity and value come from the answers.
  It is valid from today, for `validDays` more days. Issuing holds the value times `guaranteeRate` of the
  company's guarantee. When less than that is available, the licence is not issued.
- The company declares shipments under an `active` licence, while it is valid, up to the quantity that remains.
- An officer clears a declared shipment, which releases its share of the hold: the hold of the licence times
  the shipment's quantity divided by the licence's quantity. When the whole quantity is cleared, everything
  that is still held is released and the licence becomes `used`. Or the officer refuses the shipment, and its
  quantity can be declared again.
- A director revokes an `active` licence, which becomes `revoked`. What is still held is forfeited or released,
  as the director says. Nothing can be declared or cleared after that.
- `guarantee_entries` is the ledger. Each deposit, withdrawal, hold, release and forfeit is one or more entries,
  and an entry is never changed or deleted by anyone who uses the app. Deposits less withdrawals and forfeits
  is the total, holds less releases and forfeits is what is held, and the total less what is held is available.
  None of the three is ever below zero, whatever happens at the same moment.

## Who sees what

Applicants see the applications, licences, shipments, payments and guarantee of their own company only.
Officers, inspectors and directors see every application that has been submitted, and every licence and
shipment. Finance sees those too, and every guarantee and payment. Officers, inspectors and directors do not
see guarantees or their entries. Administrators see and publish licence types, and see no applications. Everyone
who is signed in and is one of the `people` can read the licence types. Someone signed out sees nothing.
