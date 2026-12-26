# Change: moving an application to the newest version

Sometimes the law changes while an application is under review, and the application must follow the new rules. An
officer can move an application that is `in_review` to the newest version of its type, with the new function
`moveToNewest(client, { applicationId })`.

- The application becomes `returned`, and the new version stays with it from then on. The decisions made so far no longer
  count, so the same people can decide again.
- The company completes the answers and the papers that the new version asks for, and submits again. The fee is worked out
  by the new version. Payments made before still count, by the same rules as for any returned application.
- An answer to a field that the new version no longer has is dropped when the application is moved.
- It is refused when the application is on the newest version already.

Everything after that, such as the guarantee rate, the days and the rule for unused quantity, comes from the new version.
Other applications stay on their own version. The app is in use: every application, licence and amount in it must stay as
it is.
