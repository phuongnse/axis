# Legal links and terms

This page describes the links to an organization's privacy policy and terms of service, the legal line
that shows them, the page that lists the licences of what Axis ships, and the step where a person
accepts the terms.

## Legal settings

An organization sets the addresses of its own policies, and Axis shows them wherever its people sign
in or work.

- **The organization owns its policies.** A privacy policy and terms of service are the organization's, because it
  decides what it collects about its people and on what terms. In Axis SaaS the organization is the controller and the operator
  is the processor. Axis writes no
  policy text and ships no default one: it only links what the organization publishes.
- **Set per tenant, with a site override.** A tenant sets the `https` addresses of its privacy policy and its terms,
  and the version of its terms. A site may set its own two addresses, which replace the tenant's on that site's legal
  line only. The commands are in [legal links](tenant-setting-commands.md#legal-links). Under the `configuration`
  tenancy source, the tenant's `Legal` block holds the same values, see
  [tenancy settings](host-settings.md#tenancy-settings).
- **Where they show.** `GET /api/sites` gives each site's `legal`, written `{ "privacyUrl", "termsUrl" }`: its own
  addresses when it sets either, else its tenant's, and `null` when neither sets any. A site that sets either address
  uses only its own pair. The platform site, the home page and Studio take the tenant's: `GET /api/site` gives the
  tenant's `legal`, and `GET /api/sites/{path}` gives a site's `legal` by the same rule as the list. The realm
  sync writes the identity provider's copy on each client, see
  [keeping the realm in step](identity-provider.md#keeping-the-realm-in-step):
  `axis.privacyUrl` and `axis.termsUrl` (the site's, or else the tenant's), `axis.licencesUrl` (`/licences` on the
  tenant's first host that belongs to no site, or else its first host), and `axis.tenantPrivacyUrl` and
  `axis.tenantTermsUrl` on every client, for the terms step. A link that is not set is removed from the clients.

## Legal line

The legal line closes every page that signs a person in or up with the copyright and the legal links. The shell has no
footer, so a signed-in person finds the links in the account menu, see the [account button](shell.md#account-button).

- **Under the card**. The line ends every page that signs a person in or up, under its card: the identity
  provider's pages, the sign-up pages and the shell's [sign-in card](shell.md#the-sign-in-card).
- **The sign-up pages**. Every page of [sign-up](sign-up.md#the-page) ends in the line
  too, in the page's language. Its Privacy, Terms and Licences addresses come from the control plane, see
  [the documents](sign-up.md#the-documents).
- **Copyright at the start, links at the end.** The line starts with the copyright in `textMuted`. At its end sit the
  links, in `primaryText` as links: Privacy and Terms when the site or its tenant sets them, then Licences, always. At
  narrow width the links wrap and stay at the end. The links sit in a navigation landmark named Legal.
- **Labels.** Privacy, Terms and Licences, in Vietnamese Quyền riêng tư, Điều khoản and Giấy phép. The landmark's name is Legal, in Vietnamese Pháp lý. The page that
  Licences opens keeps its full title.
- **In the account menu.** A signed-in person finds Privacy, Terms and Licences in the account menu's
  Legal group, without the copyright, see [account button](shell.md#account-button). The cell console's operator menu
  holds the same Legal group.

## Open source licences

Axis lists the licence of everything it ships on a page that anyone can open.

| Route               | What it does                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /api/licences` | The server-side licence file, for a signed-in person, see [open source licences](#open-source-licences) |

- **`/licences` lists what Axis ships.** The page opens without signing in. It first names Axis's licence, the AGPL,
  with its text and a link to Axis's source, which the AGPL requires Axis to offer every person who uses it over a
  network. Then it lists every npm package of the SPA and every NuGet package of the server, the
  worker and `Axis.Admin`, each with its licence, in two lists, one above the other.
- **Versions only for a signed-in person.** A signed-in person also sees each package's version, and the source link
  points at the commit when the version the server runs names one (build metadata of 7 to 40 hex characters after
  `+`), else at the repository. An anonymous visitor sees neither, because a version tells an attacker which known
  weaknesses to try. A licence that is one SPDX identifier links its
  text on spdx.org, and one that is an `https` address links that address. Any other licence, such as an expression,
  a file name or `UNKNOWN`, shows as plain text.
- **On the cell console's host.** The page opens there with or without a session. A signed-in
  operator sees the package versions and the server's version, see [host and route](cell-console.md#host-and-route).
- **The version Axis runs**. A signed-in person also sees the server's version on this page, from
  [`GET /api/about`](shell.md#endpoints), beside Axis's licence and source, as the shell shows no version. An
  anonymous visitor does not see it, because a version tells an attacker which known weaknesses to try.
- **Controls of each list.** Each list has its own Search, Filter on Package, Licence and, for a
  signed-in person, Version, Columns, a sort and a pager. Search looks in the package name and the licence, never in
  the version. The sort is on Package and Licence. The pager offers a page size. The view lives in the address under
  `npm.` and `nuget.`, so a view narrows and searches only its own list.
- **Built from what ships.** The build writes the list from the packages that ship, so it never falls behind them,
  and the SPA serves it. No list is kept by hand. `scripts/build.sh` runs `scripts/write-licences.mjs`, which writes
  the public `/licences.json`, with names and licences and no versions, and a server-side `licences.json` that also
  holds versions. `GET /api/licences` gives the server-side file only to a signed-in person, on the cell console's host an operator with the
  operator role, and answers `401` without a session.
- **A reserved path.** `licences` joins the reserved site paths, so no site can take `/licences`, see
  [sites and pages](configuration.md).

## Accepting the terms

A person accepts the tenant's terms in a step of the identity provider, once and again on each new version.

- **Once, then on each new version.** After a person's first sign-in, and again when the tenant's terms change
  version, the identity provider asks them to accept the terms in a step of its own, never as a box on every sign-in.
  It is Keycloak's Terms and Conditions required action, drawn as an Axis page.
- **One link for a legal document**. `DocumentLink`, beside `AcceptTermsField`, draws every legal
  document named in a sentence: in the terms box and in the text that tells the Privacy policy. It is a link in
  `primaryText` that opens in a new tab, or the plain name while its address is not known.
- **The tenant's terms.** The step asks for the tenant's terms and privacy policy, whichever client signs the person
  in, because the identity provider asks it of the whole realm. A site's own addresses change only its legal line.
- **One required tick.** The page shows one checkbox that names the Terms of service and the Privacy policy as links,
  Continue, and Decline and sign out. The links open in a new tab, so the person keeps the step. A tenant that sets
  terms but no privacy policy gets a label that names only the Terms of service. Continue with the box unticked marks
  the box with an error and sends nothing. Continue records when the person accepted. Declining ends the sign-in at
  `/?signIn=declined`, Axis's sign-in card, which says that signing in needs the terms accepted, see
  [the shell's sign-in card](shell.md#the-sign-in-card).
- **One box, drawn once**. `AcceptTermsField` draws the box, on this step and on the
  [sign-up page](sign-up.md#the-terms-box). It is a required box that never starts ticked, names each
  document as a link that opens in a new tab and marks itself with its message when the form is finished
  unticked.
- **On only while there are terms.** The realm sync turns the step on, for new users too, while the tenant sets terms
  and off when it has none, so the page never shows without a link. When the tenant's terms version changes, the
  sync asks it again of every user of the realm, and then stores the version in the realm attribute
  `axis.termsVersion`. When the tenant has no terms the sync clears that attribute, so terms set later ask everyone.
- **The operator's terms**. In Axis SaaS, the operator's terms of service and data processing
  agreement are different from the tenant's terms. A person accepts them at sign-up. A tenant administrator accepts
  a new version in the shell, not in this identity provider step. The acceptance page uses `AcceptTermsField`, and its
  box names only the documents whose new version waits. See [the shell](shell.md#the-operators-new-terms) and
  [terms acceptance](sign-up.md#terms-acceptance).
