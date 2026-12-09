# Platform pages

This page describes the pages that the platform site serves beside Studio. Each is a platform route in
the shell, see [frontend](frontend.md) for the routes and [shell](shell.md) for the frame around them.
Each sits before the site route, so the first segment of its address is a reserved site path.

## Account page

The platform route `/account` is the person's account page, where they change their password, manage
their authenticators and end their sessions. It is the only self-service page: `tenant create` turns off
Keycloak's account console client and removes `manage-account` from the realm's default roles, see
[keeping the realm in step](identity-provider.md#keeping-the-realm-in-step).

### Tabs

The page is titled "Account" ("Tài khoản"), from `shell.account.title`, and the account
menu's entry that opens it reads the same. It has four tabs:

- **Security** (`shell.account.tabs.security`). Holds Change password, Authenticators and Sessions, as the
  sections below describe.
- **Notifications** (`shell.account.tabs.notifications`). Holds [Notifications](#notifications).
- **Secrets** (`shell.account.tabs.secrets`, "Secrets" and "Biến bí mật"). Holds [Secrets](#secrets).
- **AI** (`shell.account.tabs.ai`, "AI" in both locales). Holds [AI](#ai).
- **The tab in the address.** The open tab is kept in the address as `tab` through
  `useAddressTab`, with the keys `security`, `notifications`, `secrets` and `ai`, so `/account?tab=secrets` opens
  Secrets. Security, the first tab, leaves `tab` out, and an unknown `tab` opens Security. Each switch adds
  a history entry, so Back returns to the tab before.

### Password and authenticators

The page loads `GET /api/me/authenticators`. While that call is loading or has failed, the page shows
neither action, and a failure shows an error message. When `account` is `false`, the person is a user
of a brokered provider, and the page shows the sessions only.

- **Change password and Authenticators.** Above the sessions, two actions start the identity
  provider's own steps, as application-initiated actions through a sign-in with `kc_action`. Change
  password starts `UPDATE_PASSWORD`. Authenticators lists the person's authenticators with Add, which
  starts `CONFIGURE_TOTP`, and for each authenticator a Remove, see [row actions](tables.md#tables), which
  starts `delete_credential:<id>`. Their pages are
  Axis pages, see [theme](identity-provider.md#theme), and Cancel on them returns to the account page
  with nothing changed.
- **The last authenticator stays.** Remove is off on a person's only authenticator, because every
  account needs one, see [accounts](user-administration.md#accounts).
- **The table.** The Authenticators table has no view controls, no header sort and no paging, so it has no Filter. It
  keeps its rows in their natural order.

### Sessions

The page lists the person's live sessions on the tenant's own hosts from `GET /api/me/sessions`, newest
sign-in first. A signed-out visit shows the sign-in prompt, because the list call is not exempt.

- **Rows.** A row shows Signed in and Last active, in the current locale. A This session `StatusTag` in `neutral` sits in
  the row's Signed in cell and marks the session in use now. The row has no End action, because the person ends it
  with Sign out, which also ends the identity provider's session.
- **The table.** The sessions table has no view controls, no header sort and no paging, so it has no Filter. Its rows
  keep the newest sign-in first.
- **Ending sessions.** Every other row has End as a row action (`DELETE /api/me/sessions/{id}`). End all
  other sessions (`DELETE /api/me/sessions`) is disabled when no other session exists. After a `204` or
  a `403`, the page loads the list again, and any other answer shows an error message.
- **End as an icon**. A session's End is an icon button in the destructive tone, see
  [row actions](tables.md#tables).
- **The tables' actions.** Authenticators' Add is the main action, on the right of the Authenticators heading row. End
  all other sessions is a secondary action in the destructive tone, on the right of the sessions heading row, and it
  shows once the list has loaded. Both tables fill the width of the tab, see [tables](tables.md#tables).
- **Sign in again.** When `endAllowed` is `false`, both kinds of button are disabled, and a message
  with a Sign in again button shows. The button goes to
  `/api/auth/sign-in?returnUrl=%2Faccount&reauthenticate=true`, so the person signs in again and
  returns to `/account`. A `403` means the 5-minute window has just closed, so the reloaded list shows
  this state.
- **Texts.** Its texts are `shell.account.sessions.*` for the section.

### Absence

_(planned for M43)_

The Absence section shows the person's absence from `GET /api/me/absence`, with a From and an Until date
field and a Delegate user picker. The picker is the one that [reassign](task-deadlines.md#reassign) uses.
Save sends the dates and the delegate with `PUT`, and End absence sends `DELETE`. Both buttons are
`AxisButton`s, and the fields are `AxisField`s. A refused request shows its errors in place, with
`placeProblemErrors`. The dates follow [absences](user-administration.md#absences). Its texts are
`shell.account.absence.*`.

### Notifications

The Notifications tab shows the person's [notification preferences](notifications.md#notification-preferences)
from `GET /api/me/notification-preferences`, and saves each change as the person makes it.

- **Loading.** While the preferences load, the tab shows no table. When they fail to load, it shows an error
  `AxisAlert` and no table, as the Security tab does for its own loads.
- **One table.** An `AxisTable` has a row for each source: Tasks, Mentions, Process messages and AI requests,
  for `task`, `mention`, `process` and `authoringRequest`. Each row shows its name and a one-line description
  in `textMuted`.
- **In the application.** The first column is a switch, an `AxisCheckboxField`, for the source's `application`
  channel.
- **Email.** The second column is one choice of Off, Right away or In the daily digest. Off sets `email` to
  `false`. Right away sets `email` to `true` and `digest` to `false`. In the daily digest sets both `email` and
  `digest` to `true`.
- **Accessible names.** Each control is named by its row and column, such as "Mentions: In the application", through
  a label that is visually hidden, see [fields](actions-and-controls.md#fields).
- **Notices to administrators.** A last row shows while `GET /api/me` answers `users: true`. It is locked on in
  the application, with "Always on", and has no email choice. See
  [notification preferences](notifications.md#notification-preferences).
- **Saved at once.** There is no Save button, because each choice stands on its own, and a switch takes effect
  as it is set. A change sends the whole preferences with `PUT` at once.
- **Busy.** The changed control is busy while the save runs, and the other controls are disabled until it ends,
  because every save sends the whole set.
- **Saved.** A `204` is announced to assistive technology as "Saved.", through `Announcement`.
- **Refused.** Any other answer, or a failed request, puts the last value back. It shows "Your change could not
  be saved, so it was put back." in an `AxisAlert`.
- **Daily digest at.** Under the table, "Daily digest at" chooses a whole hour of the day. It is shown on the
  locale's clock, "8:00 AM" in `en` and "08:00" in `vi`, see [shown values](frontend.md#shown-values). It is saved
  at once like the rest, and shows only while at least one source is In the daily digest.
- **Time zone.** Every save sends the browser's time zone as `timeZone`. The help names it in the format of
  `timeZoneText`, such as "(UTC+07:00) Asia/Ho Chi Minh", as Settings' time zone select does, see
  [controls that know what they hold](studio-resource-form.md#controls-that-know-what-they-hold).

Its texts are `shell.account.notifications.*`.

### Secrets

The Secrets tab holds one part, drawn by `SectionParts` and `SectionPart`: the heading "Secrets", with the line
"Values used on your behalf. A setting reads each one by its name, and a saved value is never shown again." No text
on the tab names the product. A secret is a named value that is write-only: it is sealed in the browser for the agent
host, see [a person's own key](model-bindings.md#a-persons-own-key) and
[key policy](keys-and-data-protection.md#key-policy). The routes are in
[a person's secrets and AI connections](user-administration.md#a-persons-secrets-and-ai-connections).

- **One table.** An `AxisTable` fills the width of the tab. The page passes `loading` and `failure` to it, so every
  platform table loads and fails alike, and it does not unmount the table with
  `SectionPart`'s `message`. Its `emptyText` is "No secrets yet." A failed load shows "Your secrets could not be
  loaded." in place of the rows.
- **Heading.** "Add secret…" is the main action, on the right of the Secrets heading row. The table
  has no view controls, so it has no Filter and no paging, see [tables](tables.md#tables).
- **Columns.** Name is plain text and never a link, because a secret is write-only and cannot be opened to view
  its value. Last used shows `EventTime` when the secret was used, so a person can spot unused or unexpected use, and
  `EmptyDash` when it never was. It does not say by which request. Updated is formatted through `formatValue` as
  `date-time` and sits last before the row actions, see [tables](tables.md#tables). Only the signed-in person
  edits their own rows, so there is no Updated by.
- **No part of the value shows.** No column, tooltip or dialog shows any part of a saved value, not even its last
  characters.
- **Row actions.** Two icon buttons: "Change value…" with the `change` meaning, and "Remove" with `remove`, see
  [row actions](tables.md#tables).
- **Add secret and Change dialogs.** Both are a `Modal` at `size.dialog.medium` with `AxisForm`, `AxisField` and
  `DialogFooter`, rendered only while open, so closing one clears what was typed. "Add secret" has Name, a required
  `Input` that follows the pattern `/^[A-Za-z][A-Za-z0-9_]*$/` with the help "Letters, digits and underscores, starting
  with a letter. A setting finds the value by this name.", and Value, a required three-row `Input.TextArea` with the
  help "The value is kept sealed and never shown again." Its finish button is "Add". Both inputs turn off autocomplete
  and spell check. A `409` shows under Name as `refused`, "You already have a secret with this name. Change its
  value instead.", and clears when the person edits the name. "Change {name}", built with `fillText`, asks for
  Value alone and keeps the name fixed. Its finish button is "Save". Any other failure shows an error `AxisAlert`, "The secret was not saved.", first in
  the form's `message` and keeps the dialog open. A missing agent host key is such a failure, as the browser seals before
  it sends anything. A save that succeeds closes the dialog and loads the list again. An empty Name shows "Enter a
  name.", a name that breaks the pattern shows "Use letters, digits and underscores, starting with a letter.", and an
  empty Value shows "Enter a value.", each under its field. The value is never trimmed.
- **Remove confirmation.** "Remove" opens a `Modal` at `size.dialog.small`, titled "Remove {name}?" and built with
  `fillText`, with a destructive `DialogFooter`. Its body reads "The saved value is destroyed, and whatever reads this
  secret stops until you add it again. If the value is a key you no longer use, revoke it where you made it as well."
  Removing a secret is never blocked by an [AI connection](#ai) that names it. A failed remove keeps the confirmation
  open and shows an error `AxisAlert`, "The secret was not removed.", above the body. A remove that succeeds closes it
  and loads the list again.

Its texts are `shell.account.secrets.*`.

### AI

The AI tab holds one part, drawn by `SectionParts` and `SectionPart`: the heading "AI connections", with the line
"Connections used when you ask AI for changes. Each connection reads its API key from one of your secrets, and your
account with its provider pays for them." One list serves authoring requests on Axis's engine and any later feature
that talks to a person's AI, so there is one connection system. A connection names no model. The routes are in
[a person's secrets and AI connections](user-administration.md#a-persons-secrets-and-ai-connections).

- **One table.** An `AxisTable` fills the width of the tab. It takes `loading` and `failure` as the Secrets table
  does, and its `emptyText` is "No AI connections yet." A failed load shows "Your AI connections could not be loaded."
  in place of the rows.
- **Heading.** "Add connection…" is the main action, on the right of the AI connections heading
  row. The table has no view controls, so it has no Filter and no paging.
- **Columns.** Name is a real link to `/account?tab=ai&connection=<id>`, which keeps the address's other parameters. A
  plain click opens Edit in place and Ctrl+click opens a new tab, see [tables](tables.md#tables) ("Opening a row").
  Provider shows "Anthropic" or "OpenAI-compatible". Endpoint shows the base URL, or `EmptyDash` when it is empty and the
  provider's own API is used. Secret shows the name of the secret, or `EmptyDash` when the endpoint needs no key. When
  the secret no longer exists in [Secrets](#secrets), a "Missing" `StatusTag` in `attention` sits beside its name. The
  page loads the secrets with the connections, and when they fail to load, no row shows the tag.
  Last used and Updated read as they do in Secrets, with Updated last before the row actions. Nothing sets Last used yet,
  so it stays empty until the agent host uses connections.
- **Row action.** "Remove" with the `remove` meaning is the only one. There is no Edit icon, because the Name link opens
  Edit.
- **Add and Edit dialogs.** Both are a `Modal` at `size.dialog.medium` with `AxisForm`, `AxisField` and `DialogFooter`,
  rendered only while open. "Add AI connection" has the finish button "Add", and "Edit {name}", built with `fillText`,
  has "Save". Closing or saving Edit clears `connection` from the address with `replace`, and an address whose
  `connection` is not in the list opens no dialog. The fields are:
  - **Name.** Required, and an empty one shows "Enter a name." under it. Its help is "A name to tell your connections
    apart." A `409` shows under it as `refused`, "You already have a connection with this name.", and clears when the
    person edits the name.
  - **Provider.** A required `Select` of "Anthropic" and "OpenAI-compatible", with `anthropic` chosen on Add. Its help is
    "The API format this connection speaks."
  - **Endpoint.** An optional `Input` of `type="url"`, which must be `http://` or `https://` when filled. Its help is
    "Base URL of the API. Leave it empty to use the provider's own API." An address that does not start with `http://`
    or `https://` shows "Enter an address that starts with http:// or https://." under it.
  - **Secret.** An optional `Select` with `allowClear`, filled from `GET /api/me/secrets`. Its help is "The secret that
    holds your API key. Leave it empty if the endpoint needs no key." It ends with `ChoiceActions`, which offer "Manage
    secrets…" as a link to `/account?tab=secrets`. Add closes on that click, and the address change closes Edit. The list
    holds the names of the person's secrets. A connection that names a removed secret keeps that name in the select
    until the person chooses another or clears it. When the secrets fail to load, the list is empty.
  - Any other failure shows an error `AxisAlert`, "The connection was not saved.", first in the form's `message` and
    keeps the dialog open. A save that succeeds closes the dialog and loads the list again. Empty Endpoint and Secret
    are sent as `null`.
- **Remove confirmation.** "Remove" opens a `Modal` at `size.dialog.small`, titled "Remove {name}?" and built with
  `fillText`, with a destructive `DialogFooter`. Its body reads "This removes the connection only. Your saved secret stays
  in Secrets." A failed remove keeps the confirmation open and shows an error `AxisAlert`, "The connection was not
  removed.", above the body. A remove that succeeds closes it and loads the list again.

Its texts are `shell.account.ai.*`.

## Users page

The platform route `/users` is the users page, where an administrator manages the tenant's users and
their roles. Who may open it, the rules of each command, its routes and its audit records are in
[user administration](user-administration.md#the-users-page). The page shows names, never translated
labels, and never shows a field marked `sensitive` or record data. Its texts are `shell.users.*`.

- **Views**. A left sidebar lists the page's views in order, and People is open by default. Each
  view has its own address in `?section=`:
  - **People**, `/users`, icon `people`: [the list](#the-list).
  - **Plan and usage**, `?section=usage`, icon `chart`. It is titled **Usage** when there is no subscription. See
    [export data and usage](#export-data-and-usage).
  - **Hosts**, `?section=hosts`, icon `device`. See [export data and usage](#export-data-and-usage).
  - **AI and packages**, `?section=ai-and-packages`, icon `tool`: [Model key](#model-key), [AI authoring](#ai-authoring),
    [Application packages](#application-packages) and [Package runners](#package-runners), in one `SectionParts`. It
    mounts only the parts that are available.
  - **Connected apps**, `?section=connected-apps`, icon `settings`. See [connected apps](#connected-apps).
  - **Export data**, `?section=export`, icon `document`. See [export data and usage](#export-data-and-usage).
- **Sidebar only with views**. The page claims the sidebar only when more than one view is available
  and nothing is refused. An administrator who has only People sees no sidebar.
- **An unavailable view**. Once availability resolves, including `GET /api/me` for export, an
  unavailable `?section=` is replaced by `/users`, with no new history entry, and the people table shows. A `403` or
  `404` from a tenant route hides its view. A server error or a network failure keeps the view, which shows the
  section's load error. Until availability resolves, a view's band shows with no parts.
- **Only People loads the people**. The table and its loads run only in People, so no other view writes table
  settings into its address. A page opened on another view asks `GET /api/users` once itself.
- **A saved change holds across views**. Every view unmounts when the administrator leaves it. A change a section saved,
  such as a Connected apps mode, a new host or a model key, is kept by the page, so the view shows it when the
  administrator comes back, with no second read of its route.
- **Title alone in each view**. The band holds only the view's h1 title. Each part is a `SectionPart`
  with its own h2, see [page header](shell.md#page-header).
- **One read of each tenant route**. The page reads `usage`, `hosts`, `model-key`, `ai-authoring`,
  `application-packages`, `package-runners` and `outside-clients` under `/api/tenant/` once, after the first
  `GET /api/users` answers `200`, and none of them after a `403` or `404`. Later searches, pages and Refresh of the
  people do not read them again. A `403` or `404` from a route leaves its section out and logs nothing. Any other
  failure, a server error or a network failure, shows the section with its load error and logs a warning. Each section
  takes the answer from the page and does not load on mount. The one exception is Usage, which asks again when the
  address names a span other than the default. A section that changes its data reads it again after the change, and a
  failed read then keeps what is on screen.

### The list

The page lists the tenant's users from `GET /api/users`, 20 to a page. The server searches, filters,
sorts and pages them, see [the list route](user-administration.md#read-routes).

- **Users quota** _(planned, #6045)_. When the usage has a counted `users` quota, a horizontal `TermList` (`row`) sits
  directly above the table. Its Users term reads "{used} of {limit}" or "{used} (No limit)", written through
  `formatQuotaAmount`. With a subscription, its Plan term is the plan's localized name, linking to `/users?section=usage`.
  Without a subscription there is no Plan term, and the Users value itself links to `/users?section=usage`.
- **Straight under the band** _(planned, #6045)_. The table sits straight under the title-only band, as every growing
  list page does, with Invite on the table's toolbar.
- **Columns.** Each row has the display name, drawn by `PersonName`: a link to [the user's page](#a-users-roles), followed by "(you)" on the administrator's own row, the email, how the person signs in (the provider's alias
  as the [list route](user-administration.md#read-routes) sends it, or "Account"), the status as a
  `StatusTag` (`invited` is `attention`, `active` is `neutral` and `disabled` is `muted`) and the last sign-in. A header sorts by its column. Columns, in the
  toolbar, chooses which columns show.
- **Search.** The table's own Search box, in the toolbar, looks in the name and the email. A search starts
  on Enter or on the search button and goes back to page 1.
- **Filter.** Filter, in the toolbar, filters by any column: the text of the name, the email and the
  sign-in, the status (`invited`, `active` or `disabled`) and the day of the last sign-in. An account has no
  provider, so the filter "is empty" on Sign-in finds the accounts.
- **Refresh.** Refresh, in the toolbar, loads the list again.
- **Paging.** The pager says "1–20 of N" and has a page size picker.
- **The address.** The view lives in the address as `search`, `filter`, `sort`, `page`, `pageSize` and
  `columns`, so a reload or the Back button keeps it. See [tables](tables.md#tables).
- **Refusals.** A `403` shows that the page is for administrators. A `404`, which a preview tenant and
  a tenant without a users client answer, shows the not-found page. Any other failure shows an error
  message.

### Inviting and resending

- **Invite.** The "Invite" button next to the search box opens a form with the email, the display name
  and optional roles. The email and the display name are marked required. The roles sit in a "Roles" group
  with its help, in one section for each active application and one for the
  platform, as on [a user's roles](#a-users-roles). The form gets them from the
  [roles route](user-administration.md#read-routes), called with the signed-in administrator's own id,
  and uses only `applications` and `platformRoles`. When they cannot be loaded, the form says so and
  still invites without roles.
- **Confirming an invitation.** Submitting the form asks "Invite this person?" and names the email, the
  name and the roles. After the confirmation, the page calls the invite route and loads the list again,
  so the new row shows as `invited`. It shows a `403` as "Sign in again to give a platform role." and a
  `409` as "An account already uses this email." Any other failure shows "The invitation could not be
  sent." and loads the list again, because an invitation whose email failed leaves the account as
  `invited`.
- **Resend invitation.** A row that is `invited` and is an account, not a brokered user, has "Resend
  invitation" among its row actions, see [row actions](tables.md#tables). It asks for confirmation, names the person and the email, calls the resend route,
  shows "The invitation was sent again." and loads the list again, because the resend gives the person
  a new id. It shows a `403` as "This page is for administrators." and a `409` as "This person has a
  password or signs in through a provider, so they cannot get a new invitation."

### Disabling, enabling and resetting an authenticator

- **Which commands.** A row that is `active` or `invited` has "Disable", and a row that is `disabled` has "Enable"
  instead. A row for an account, not a brokered user, has "Reset authenticator". Disable also shows on the
  administrator's own row, where the server answers `409`.
- **The commands' look**. A row's commands are icon buttons, see [row actions](tables.md#tables).
- **Confirmation.** Each command asks for confirmation, names the person and the email, calls its route
  and loads the list again. The Disable and Reset confirmations add a line on the effect: the person's
  sessions end, and they cannot sign in until they are enabled, or their next sign-in asks them to add
  an authenticator again.
- **Answers.** A success shows "The person was disabled.", "The person was enabled." or "The
  authenticator was reset." The page shows a `403` on disable as "Sign in again to disable a person."
  and a `409` as "An administrator cannot disable themselves." Any other failure of the three commands,
  including a `403` or a `409` on enable and reset, shows "The change was not made." and loads the list
  again.

### A user's roles

A person's roles, from `GET /api/users/{id}/roles`, show in one section for each active application and
one for the platform, where the administrator gives and removes them. Their texts are
`shell.users.roles.*`.

- **A page of its own.** The platform route `/users/{id}` is the user's page, as
  [opening things](actions-and-controls.md#opening-things) says, and holds these sections. Its title is the
  display name, with User as its line, and its first part is the email as a fact, or "Not set" when the person has none. It loads the name, the email and
  the roles from the roles route, so a reload or a shared link shows it. A `403` shows that the page is for
  administrators, and a `404` shows the not-found page.
- **Applications.** The title of an application's section is plain text. A reader who may use Studio has an Open in
  Studio button on the section's heading, through `OpenInStudioButton`, which opens that application in Studio. The
  platform's section, and the section of an application that is not active, have no button.
- **Tags.** Each role shows the "Given" `StatusTag` in `neutral` when the person has it. A given role that is not
  declared any more has a "Not declared" `StatusTag` in `attention`, and its section lists it even when its
  application is not active.
- **Give and Remove.** A Give or Remove button asks for confirmation, names the role, the place and the
  person, then calls the give-role or remove-role route and loads the roles again. A `403` shows as
  "Sign in again to change a platform role." and a `409` as "An administrator cannot remove their own
  administrator role."
- **What shows.** The roles that an administrator gave, not the platform roles that the provider's
  sign-in mapping gives.

### Export data and usage

In a tenant of a cell, an administrator also has Export data, Usage and Hosts, which sit where [the users page](#users-page)
says:

- **Export data.** Described below.
- **Usage.** The tenant's quotas and its daily usage, see [usage](tenant-quotas.md#usage).
- **Hosts.** The hosts that the tenant asked for, and a way to add one, see
  [hosts by a tenant administrator](tenant-lifecycle.md#hosts-by-a-tenant-administrator).

The "Export data" section is a component of its own. It reads the current user's `tenantExports` through the shared
`GET /api/me` load (`useCurrentUser`) and renders nothing unless it is true, see
[the current user](security.md#roles-and-the-current-user). Its texts are `shell.users.export.*`.

- **Warning.** The section says that the file holds every value in clear, sensitive ones included, and must be kept
  safe, see [exports by a tenant administrator](tenant-lifecycle.md#exports-by-a-tenant-administrator).
- **Start**. The section is one part, headed Tenant export, with its line. The `warning` alert sits
  directly above the "Start export" button, which is the part's main action, with no ellipsis. The button sends
  `POST /api/tenant/exports` at once, with no confirmation. A failed start shows "The export could not be started."
- **Following.** While the export is `queued` or `running`, the section says so and reads the export every 2 seconds.
  It leaves the page free to close. A `failed` export shows "The export failed. Start it again." with the Start button.
- **Download.** A `succeeded` export shows when the file expires and a "Download ZIP" button. The button requests the
  export with `Accept: application/zip` and saves the file under the name of `Content-Disposition`. A failed download
  shows "The file could not be downloaded."
- **Local storage.** The section keeps the id of the last export under `axis.tenantExport` in the browser's local
  storage, so a reload shows the same export again. Local storage belongs to each host, so another host of the tenant
  does not show it. A `404` or `410` on reading forgets the id and offers Start again. A `404` or `410` on the
  download forgets it too and shows "The file was deleted after 7 days. Start a new export."

The "Usage" section is a component of its own. The page reads `GET /api/tenant/usage` and hands the answer to it, see
[the users page](#users-page). A `403` or `404` leaves it out, which keeps it hidden outside a cell and from a user who
is not an administrator. Any other failure shows the Quotas part with "The usage could not be loaded." under its
heading, and no Plan and no Daily usage, because a failed answer has no subscription and no days. Its texts are
`shell.users.usage.*`.

- **Parts**. Three `SectionParts` make the view, each with its own heading and line. **Plan** /
  **Gói dịch vụ** has its line, and **Open billing page** / **Mở trang thanh toán**, a secondary `AxisButton` with
  `href`, sits in its `action` when there is a subscription and `GET /api/me` gives a `billingUrl`. **Quotas** has its
  line. **Daily usage** has its line, with a `TimeRangePicker` in its `action`. Without a subscription the view is
  titled "Usage" / "Mức sử dụng" and has no Plan part.
- **The plan**. With a subscription, the plan strip comes first, see
  [what a tenant administrator sees](subscriptions.md#what-a-tenant-administrator-sees).
- **Quotas.** One `AxisTable` with no view lists every quota, in the order the API gives. **Quota** / **Hạn mức**
  is `fixed`. **Used** / **Đã dùng** and **Limit** / **Giới hạn** go through `numberColumn` and `formatQuotaAmount`,
  which writes a size through `formatBytes`. A quota with no limit reads "No limit" / "Không giới hạn", and a quota
  whose use the server does not count shows the em dash under Used. **Share of limit** / **Tỷ lệ so với giới hạn** is
  of kind `fill` and takes the width left, see [tables](tables.md#tables). It holds a 6 px `Progress` bar for a counted
  quota with a limit: `primary` under 80%, `warning` from 80% and `danger` at the limit. Other rows show the em dash. No
  tag marks a quota at its limit, so Used, Limit and the bar's level say it.
- **Daily usage**. Its heading is "Daily usage" / "Mức sử dụng theo ngày" (`shell.users.usage.days.title`). Its
  `TimeRangePicker` presets are 7 days, 30 days, which is the default, and 3 months, then Custom. Custom reaches back 13 months, the
  retention of [usage](tenant-quotas.md#usage), through today in UTC. The span is kept in the address as
  [routing](frontend.md#routing) says. A new span reloads the days for both charts, while the plan strip and the quotas
  table stay in place.
- **Storage and Activity charts**. In the Daily usage part, under its heading row, two shared `Chart`s, one above
  the other, `spacing-lg` apart. Each has its name muted above it. **Storage** /
  **Dung lượng** plots the database and the files in megabytes, with round axis steps and `formatBytes` on the axis and
  in the tooltip. **Activity** / **Hoạt động** plots the emails sent, the connector calls and the background jobs run as
  counts. Both share one axis of days, oldest first, each day through `formatValue` with `type: 'date'`. Each chart holds
  one unit, and the users and the applications are not charted. With no days, `EmptyState` reads "No usage recorded
  yet." / "Chưa ghi nhận mức sử dụng nào." The cell console's Tenant view keeps its day table.

The "Hosts" section is a component of its own. The page reads `GET /api/tenant/hosts` and hands the answer to it, see
[the users page](#users-page). A `403` or `404` leaves it out, which keeps it hidden outside a cell, in a preview tenant
and from a user who is not an administrator. Any other failure shows the Custom hosts heading with "The hosts could not
be loaded." under it, and no Add a host. Its texts are `shell.users.hosts.*`, and none of them names the tenant, the cell or the customer.

- **List.** A table lists each host that the tenant asked for, sorted by host, with its state: Pending with the date the
  request expires, Verified or Expired. An empty list says that no host has been added yet. The cell console's Tenant
  view draws the same table as `HostRequestTable`, see [which widget](shared-widgets.md#which-widget).
- **Custom hosts**. One part, titled Custom hosts, has a help line that never names the tenant, the
  cell or the customer. The "Add a host…" button, with role `main`, sits in the part's `action` and opens the `HostRequestDialog`
  that the cell console also uses. Its "Add" button sends `POST /api/tenant/hosts` with `{ host }`. A click with the host empty shows what to
  enter under the field and sends nothing. The dialog then shows the TXT and CNAME records to add at the DNS provider and
  when the request expires, with a "Close" button.
- **A refusal.** The dialog stays open with a message in the person's language, chosen by the status: `400` is a bad
  host name, `409` is a host in use and any other refusal, such as a read-only tenant, says that the host could not be
  added. The page never shows the server's English title. The button also shows in a read-only tenant, where the
  read-only banner explains the refusal.
- **After adding.** The section reads `GET /api/tenant/hosts` again, so the new host shows as pending.

### Model key

Where `Ai:AllowTenantKeys` is on, the "Model key" section lets an administrator set, change and remove the tenant's own
model key, see [the tenant's model key](user-administration.md#the-tenants-model-key).
The section is a component of its own. The page reads `GET /api/tenant/model-key` and hands the answer to it, see
[the users page](#users-page). A `403` or `404` leaves the section out. That keeps it hidden from a user who is not an
administrator, where `Ai:AllowTenantKeys` is off, and for a tenant with no directory row or a preview tenant. Any other
failure shows "The model key could not be loaded." under the heading. Its texts are `shell.users.modelKey.*`.

- **State.** The section says "No key is set." or shows a set key as `••••` followed by its last four characters. A key
  of four characters or fewer shows `••••` alone. The page never holds the whole key after it is saved.
- **Set and change.** The "Set key…" button, which reads "Change key…" once a key is set, opens a dialog with a password
  field. Its "Save" button is the only thing that sends the key, as `PUT /api/tenant/model-key`, and a click with the
  field blank shows what to enter under it and sends nothing. Closing the dialog clears the field. A failed save shows "The key was not saved."
- **Remove.** The "Remove key…" button opens a confirmation titled "Remove the model key?". Only the confirmation's
  "Remove" button sends `DELETE /api/tenant/model-key`. A failed remove shows "The key was not removed."
- **After a change.** The section reads `GET /api/tenant/model-key` again, so it shows what the server stored.
### AI authoring

The "AI authoring" section lets an administrator turn AI authoring on or off for the tenant, see [AI authoring](user-administration.md#ai-authoring). The section is a `SectionPart` of its own, like
Model key. Its title is "AI authoring" ("Dùng AI trong Studio"), and its line reads "Authors set up their own AI
connection in Account. Outside MCP clients keep their own setting under Connected apps." Its texts are
`shell.users.aiAuthoring.*`.

- **Loading.** The page reads `GET /api/tenant/ai-authoring`, independently of `Ai:AllowTenantKeys` and
  `GET /api/tenant/model-key`, and hands the answer to the section, see [the users page](#users-page). A `403` or `404`
  leaves the section out. That hides it from a user who is not an administrator, from a preview tenant and from a
  tenant with no directory row. Any other failure shows "The AI authoring setting could not be loaded." in the
  section.
- **The switch.** One switch, labelled "Allow in Studio", is on by default. Its help reads "Turn this off to block new AI
  requests in Studio for this tenant; requests already running finish normally." It is an `AxisCheckboxField` with
  `kind="switch"`.
- **Saved at once.** Turning the switch sends `PUT /api/tenant/ai-authoring` straight away. There is no Save button and
  no confirmation, as [fields](actions-and-controls.md#fields) allows for a setting that takes effect as it is turned on.
  While the change saves, the switch shows as busy. A `204` announces "The setting was saved."
- **A refusal.** A failed change turns the switch back to its previous value and shows an error in the section that reads "The setting was not saved."
- **A person's own AI connection.** Each person keeps their own key as a [secret](#secrets) and
  names it in an [AI connection](#ai) on the account page, not here.

### Application packages

The "Application packages" section lets an administrator turn the tenant's application packages on or off, see
[application packages](user-administration.md#application-packages). The section is a component of its own, like Model
key. The page reads `GET /api/tenant/application-packages` and hands the answer to it, see [the users page](#users-page).
A `403` or `404` leaves it out, so a user who is not an administrator and a preview tenant do not see it. Any other
failure shows the heading and its line with "The application packages setting could not be loaded." under them, and no
tag and no button. Its texts are `shell.users.applicationPackages.*`.

- **State and change**. An On (`neutral`) / Off (`muted`) `StatusTag` sits in the part's
  `heading.tags`. The part's line explains the feature and what turning it off does. "Turn off…" or "Turn on…"
  (role `secondary`) sits in the `action` and opens a small confirmation. Only the confirmation's button sends the
  `PUT`, and the section then reads `GET /api/tenant/application-packages` again, so it shows what the server stored.
- **A refusal.** A quota `403` shows the problem's title, see [refusals](tenant-quotas.md#refusals).

### Package runners

The "Package runners" section lets an administrator add a
[customer-hosted runner](package-runners.md#customer-hosted-runners), see the tenant's runners and revoke one. The
section is a `SectionPart` of its own, like Model key. Its title is "Package runners" ("Trình chạy gói mở rộng"), and
its line reads "Customer-hosted runners that run extension packages in the organization's own network." The routes and
their answers are in [package runners](user-administration.md#package-runners).

The page reads `GET /api/tenant/package-runners` without a sign-in prompt and hands the answer to the section, see
[the users page](#users-page). A `403` or `404` leaves it out, so a user who is not an administrator, a preview tenant,
or a tenant with no directory row or users client does not see it. Any other failure shows the heading and its line
with "The package runners could not be loaded." under them, and no Add runner. Its texts are
`shell.users.packageRunners.*`.

- **The list.** One small `AxisTable` with no view controls, no header sort and no paging. "Add runner…" is the
  section's main action, on its heading row.
- **Columns.** Name shows as plain text, because a runner has no page of its own. Packages shows each package's `id`,
  with its `version` muted, one package to a line. Last call shows the time through `EventTime`. An empty Packages
  cell and a `null` last call show `EmptyDash` (`—`).
- **Empty.** The column headers stay. The table then shows, through `EmptyState`, "No package runners yet. Add a runner
  to run extension packages in the organization's own network."
- **Revoke action.** Each row has one destructive icon action, `meaning: 'revoke'`, named "Revoke". See
  [row actions](tables.md#tables).
- **Add.** "Add runner…" opens a `medium` dialog titled "Add a package runner". It has one required Name field of up to
  100 characters, with the help "A name that identifies where this runner runs, up to 100 characters.", and Cancel and
  Create. Only Create, or Enter in Name once, sends `POST /api/tenant/package-runners`.
- **A refusal.** A `403` whose problem type is `recent-sign-in-required` shows "Sign in again to add a package runner.",
  with a "Sign in again" button. Any other refusal keeps the dialog open with an error in the
  form. That covers a `400`, another `403`, a `502` and a network failure. The dialog never shows the server's English
  title.
- **Back after signing in**. "Sign in again" returns to `/users?section=ai-and-packages`.
- **The secret.** On `201`, the same dialog becomes "Package runner added". An outside click cannot close it. The
  dialog shows the warning "Copy the secret now. It is not shown again.", then "Use these credentials to start the
  runner in the organization's network. Its packages appear in the list once it connects." Client ID and Client secret
  sit in a `TermList`, each shown through `CopyableValue`. A lone Close button ends the dialog, and closing clears the
  secret from the page.
- **After adding.** The section reads the list again behind the dialog. A failed reload keeps the list it had, so the
  secret dialog never closes. The secret is shown only once, so it must stay copyable.
- **Revoke.** A small confirmation titled "Revoke this runner?" says "{name} stops accepting package calls right away,
  and its credential cannot be used again. This cannot be undone.", with the name in bold. A destructive Revoke button
  sits beside Cancel. Only that Revoke sends `POST /api/tenant/package-runners/{id}/revoke`. On `204`, the dialog
  closes and the section reads the list again, so the runner drops out.
- **A failed revoke.** The dialog stays open, and the section does not read the list again. The server has already
  stored the revoke, so a reload would drop the row before the administrator can choose Revoke again to finish. A `502`
  shows "The runner was revoked, but its client could not be deleted at the identity provider. Choose Revoke again to
  finish." Any other failure shows "The package runner could not be revoked."

### Connected apps

On the users page, "Connected apps" lets an administrator choose which outside MCP clients may connect, sees the
apps that people consented to and revokes one, see [outside MCP clients](user-administration.md#outside-mcp-clients) and
[client registration](mcp-server.md#client-registration). The page reads `GET /api/tenant/outside-clients` and hands the answer to Connected apps, see
[the users page](#users-page). A `403` or `404` leaves it out, which keeps it hidden from a user who is not an
administrator, for a preview tenant and for a tenant with no directory row. Any other failure still shows it. The
"Outside MCP clients" part then shows "The outside MCP clients setting could not be loaded." in place of the mode
choice, and "Apps with consent" still loads. Its texts are `shell.users.connectedApps.*`.

- **Mode.** A choice of "All", "Allow list" or "None" shows the stored mode. Each option has its own help.
- **The parts**. An "Outside MCP clients" part has its heading and line. Its mode choice has
  `hideLabel` and no field help. Then "Apps with consent" is its own part, with its own line. The table has no view
  controls, no header sort and no paging, so it has no Filter.
- **Saved values hold**. After a save, going to another view and back shows the saved values, not
  those of the first load, as [a saved change holds across views](#users-page) says.
- **Client IDs.** Under "Allow list", an editable list of client IDs shows. A typed ID is added with Enter. The section keeps
  the list when another mode is chosen and sends it under every mode, because the server stores it under every mode.
- **Trusted domains.** Under "All", an editable list of the domains from which the identity provider may read an MCP
  client's metadata document shows. A typed domain is added with Enter. The section keeps the list when another mode is chosen
  and sends it under every mode, because the server stores it under every mode.
- **Save.** The "Save" button sends the three values with `PUT /api/tenant/outside-clients`, then reads
  `GET /api/tenant/outside-clients` again, so the section shows what the server stored, with the IDs and the domains trimmed
  and without repeats. It then says "The setting was saved." above the mode
- **A failed save.** The section says "The setting was not saved." above the mode and keeps the edited values on screen. A `502` says "The
  setting was stored, but the identity provider did not apply it. Save again to apply it.", because the server keeps the
  stored change when the identity provider fails.
- **Apps with consent.** Below the switch, a table headed "Apps with consent" lists each outside MCP client that people
  consented to, from `GET /api/tenant/connected-apps`: its "Name", its "Client ID", the "People who consented" and
  "Last used". Each person shows the display name and, when there is one, the email. A client with no name and a client
  that was never used show the em dash. With no such client, the table says "No app has consent yet. People give
  consent when they connect an MCP client." A list that does not load says "The apps with consent could not be
  loaded." in place of the rows, and the switch above still works.
- **Revoke**. Each row's Revoke is an icon button, see [row actions](tables.md#tables).
- **The consent confirmation.** Revoke opens a confirmation titled "Revoke the consent?". It names the
  client by its name, or by its client ID when it has no name: "Every person's consent to {client} is removed, and its
  tokens stop working at once. People must consent again to use it." Only the confirmation's "Revoke" button sends
  `POST /api/tenant/connected-apps/{clientId}/revoke`. On `204` the section reads `GET /api/tenant/connected-apps` again, so
  the client drops out.
- **A failed revoke.** The row stays as it was and the section says "The consent was not revoked." A `502` says "The
  identity provider did not finish the revoke. Revoke again to finish it.", because the server keeps the stored revoke
  when the identity provider fails and revoking again finishes it.

## Audit page

_(planned for M41)_

The platform route `/audit` is the tenant's audit, where an administrator searches and exports every audit
record of the tenant: data changes, sign-ins, administration, publishes and the commands of an operator.
The rules, the routes and what an item holds are in [the tenant's audit](record-audit.md#the-tenants-audit).
The page shows names and the values that the administrator may read, and never a value of a field that
person may not read. Its texts are `shell.audit.*`.

- **The table.** It lists the audit records from `GET /api/tenant/audit-records`, newest first, 20 to a page,
  in [the table](tables.md#tables) that every list uses. The server filters, sorts and pages them.
- **Columns.** Each row has the time, the person, the action, the application, the entity, the record and
  the changes. The person is the display name, else the user id, and "System" for `system`. The changes
  column lists each changed field with its old and new value, or only the field's label when the
  administrator may not read the field, as [the form's history](form-widget.md#history) does. A header
  sorts by time.
- **Filter.** Filter, in the toolbar, finds records by person, application, entity, record, action and
  time. The table has no Search box, because the route takes none.
- **Export.** Export is a secondary action of the toolbar, with CSV and Excel as in
  [the table's export](import-export.md#in-the-spa). It exports the records that the current filter finds.
  A file that stopped at the row limit says so.
- **The address.** The view lives in the address as `filter`, `sort`, `page`, `pageSize` and `columns`, so a
  reload or the Back button keeps it.
- **Empty.** A filter that finds nothing says "No audit records match."
- **Refusals.** A `403` shows that the page is for administrators. Any other failure shows an error
  message.

## Recycle bin page

_(planned for M41)_

The platform route `/recycle-bin` is the recycle bin, where a person restores the records they deleted
and an administrator purges them. Anyone who is signed in may open it, and it lists only the records that the
person may restore. The rules, the routes and the refusals are in [recycle bin](recycle-bin.md). Its texts are
`shell.recycleBin.*`.

- **The table.** It lists the records from `GET /api/tenant/recycle-bin`, oldest deletion first, 20 to a
  page, in [the table](tables.md#tables) that every list uses. A row shows the record by its
  display value, or by its id when the person may not read the display field, then its entity, its
  application, who deleted it and when, and when it will be purged. The record has no page of its own while
  it is in the bin, so its name is not a link.
- **Filter.** Filter, in the toolbar, finds records by application, entity, the time of the delete
  and who deleted them. The address holds `filter`, `sort`, `page` and `pageSize`, so a reload or the Back
  button keeps the view.
- **Restore.** Each row has Restore…, which opens a confirmation titled "Restore the record?" that names the
  record: "{record} comes back with its rows and files." A restore may start processes, which a delete cannot
  take back, so it asks first. Only the confirmation's "Restore" button sends the restore. On success the row
  leaves the table and a notice says "{record} restored." A refusal keeps the row and says why in the
  person's language: another record now has the same value in the field, or a record that this one refers to
  is in the recycle bin.
- **Purge.** Purge…, for an administrator only, opens a confirmation titled "Purge the record?" that names it:
  "{record} is removed for good. Its history stays. This cannot be undone." Only the confirmation's "Purge"
  button sends the purge, and the button is a destructive action. A refusal says that a record in the
  recycle bin refers to it.
- **The period.** An administrator sees the setting above the table: how many days a deleted record stays,
  from 1 to 365, with a Save button. It reads and writes the
  [period](recycle-bin.md#the-period). A value outside the range is refused before anything is sent.
  Another person does not see the setting.
- **Empty.** An empty bin says "The recycle bin is empty."
- **Refusals.** A failed load shows an error message.
