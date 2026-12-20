# Shell and home page

The shell is the frame the SPA draws around every page of every site, the platform site and
application sites alike: a header, the site's navigation and the page's header. The platform
home page is the first page a person sees, and a person with no session goes to sign-in from it. This
page holds the rules of both. The routes, the site endpoints and the widgets are in
[frontend](frontend.md), and sign-in and the session in [security](security.md#sign-in-and-the-session).

## Layout

The shell's parts keep the same places on every site, so a person finds the navigation, the page and
their own controls where they expect them.

- **Header.** One row of the `bar` height, on `surface` with a `borderSubtle` rule below it. From the
  left it holds the button that collapses the sidebar, the site's mark and the site's title. On the
  right it holds the notification bell, on an application site and on the platform site for every signed-in person,
  then the app switcher, the language and theme menu and the account button. The
  header's items are centred by its flex row, never by its line height. The header has `spacing-md`
  padding at its sides, and the items on its right are `spacing-sm` apart.
  On the cell console's host the header has no app switcher and no bell, and a signed-in operator has the same
  account button as everyone else, see [the operator's account button](#account-button) and
  [the console's views](cell-console.md#views).
- **The bell's audience**. Every signed-in person on the platform site has the bell, see [the bell](notifications.md#the-bell).
- **Read-only banner.** While the tenant is [read-only](subscriptions.md#the-read-only-tenant), a
  warning banner with the alert role sits at the top of the content, under the header and beside the
  sidebar, on every page of every site. It says that the workspace is read-only and why. An
  administrator in a cell also gets a link to the billing page, the `billingUrl` of
  `GET /api/me`, see [the current user](security.md#roles-and-the-current-user). The cell console's host has no tenant, so it shows no banner.
  The same banner also warns a tenant administrator of a past-due tenant, with a message that says payment is overdue
  and the date the tenant becomes read-only, the `pastDueUntil` of `GET /api/me`, see
  [the past-due banner](subscriptions.md#states). A read-only tenant shows only the read-only message.
- **The operator's new terms**. While a new version of the operator's terms waits for a
  tenant administrator's acceptance, the shell shows that administrator the acceptance page in place of every other
  page, see [the operator's new terms](#the-operators-new-terms).
- **Mark and title.** The mark is the first letter of the site's title on a `primary` tile with
  `radius-base` corners, and the mark and the title are one link to the site's first navigation page.
  The platform site's title and mark name Axis, because the tenant has no name yet, as the
  [sign-in card](#the-sign-in-card) does.
- **Home page for each role** _(planned for M42)_. The mark and the title link to the person's home page, not the first
  navigation page. See [sites and pages](resource-files.md#sites-and-pages) and [D159](../decisions/d159-pages-show-related-lists-boards-and-calendars-forms-take-context-and-drafts-and-each-site-has-its-brand.md).
- **Logo and colour** _(planned for M42)_. A site with a `logo` shows it in place of the mark. Its main colour takes the
  place of `primary` in its shell and pages, see [design tokens](frontend.md#design-tokens-and-previews).
- **Account button.** The account button is the person's avatar, the initials of their name on a
  `primary` circle, then their name and a caret. A circle is a person, as a rounded square is an
  application or a site. What it does is in [account button](#account-button).
- **Header buttons.** The collapse button, the app switcher and the language and theme button are
  icon-only buttons, so each shows its name as a tooltip on hover and on keyboard focus, see
  [buttons](actions-and-controls.md#buttons).
- **Sidebar.** The site's navigation entries, in configuration order, in a sidebar on `surface` with a
  `borderSubtle` rule on its right. An open entry shows its label alone, and a collapsed entry its icon
  alone, see [navigation icons](#navigation-icons). No entry shows a count. The entry of the current
  page is drawn in `primaryText` on a `primary` tint and marked `aria-current`.
- **Where a page is opened from**. The entry whose path is the page's path or a parent of it is marked. A page that
  matches no entry, such as a form at `/<site>/request/new` opened from a table, marks the entry of the address it was
  opened from, its `from`, which a table or a record link passes in history state. A page opened with no `from`, such as
  in a new tab, marks no entry.
- **Parent entries**. A `ShellNavigation` entry that holds entries is a parent entry, drawn as Ant Design's inline
  submenu. It opens and folds in place with a caret, and its entries sit one step indented under it. It opens by itself
  while it holds the marked entry. A person's open or fold of it holds until another entry is marked or the parents
  that hold the marked entry change. A collapsed sidebar shows it as its icon, with its entries in a menu beside it.
- **Menu groups** _(planned for M42)_. A site's navigation entry with `entries` is a menu group, as
  [sites and pages](resource-files.md#sites-and-pages) sets out. It stays open while it holds the current page, and it
  shows in the narrow-width menu too. A parent left with no entry by policies is left out, see
  [D159](../decisions/d159-pages-show-related-lists-boards-and-calendars-forms-take-context-and-drafts-and-each-site-has-its-brand.md).
- **A page's own sidebar.** A page with its own navigation, such as Studio, claims the sidebar by
  rendering `ShellSidebar`, and draws its navigation there in place of the site's. Such a page is a
  workspace, with `spacing-md` round its content, compact sidebar entries and a compact band, see
  [Studio workspace](studio-workspace.md#workspace). The sidebar and its collapse button show even on a
  one-page site.
- **One side panel frame.** Every page draws its side panel in `SidePanel`, in a column on the right
  from under the header. One shows at a time, so opening one, such as the problems panel or the Ask AI
  request panel, closes the other. It holds details or tools for what is chosen, while the page stays in use. A part of
  what the page edits opens in the panel, and a short task that stands alone is a dialog, as
  [opening things](actions-and-controls.md#opening-things) says. Its handle is the one [handle on a rule](#layout). It takes the
  arrow keys, Home and End, sets its width from `sidePanel` to half the shell, and the browser keeps that width, so
  every side panel opens at the width last chosen. The handle is there above narrow width only, see [narrow width](frontend.md#narrow-width). Its title can carry a `status`, such as a `StatusTag`, and a line under it. The panel
  scrolls from its top with its head held at the top, as the rule on a side panel's scroll below says, and it keeps
  room for its scrollbar, so its content keeps its width when a scrollbar comes. A panel with no close button, such as the process designer's step panel, gives way while a panel
  the person opened is open, and comes back when that one closes.
- **A side panel's scroll.** The panel is as tall as the column under the header and scrolls from its top,
  with its scrollbar at its edge. Its head, the name and the close button, stays at the top of that scroll on
  `surface`, as the band stays at the top of the page's frame. A `borderSubtle` rule runs under the head, from the
  panel's start edge to its scrollbar, so the body that scrolls under it is parted from it. At narrow width the panel
  is as tall as its content and has no scroll of its own, so the page's frame scrolls it, see [narrow width](frontend.md#narrow-width).
- **A side panel's head names what it shows**. The head names what the panel shows, such as the field's
  name or New field, though the field's Name box repeats it. Once the body scrolls, the head tells which item is open,
  and the panel's name is its accessible name.
- **A side panel's actions**. `SidePanel` takes `actions`, drawn in an `ActionBar` at the panel's foot that
  stays in place under the body. The actions are outlined, with the main action last on the right, so Cancel stands
  before the main action. Its actions end where the body's content ends, past the room the body keeps for its scrollbar. At narrow width the panel has no scroll of its own, so the bar sits at the panel's end.
- **A part of the page in the side panel.** A part of what the page edits, such as an entity's field while
  the other fields show, is edited in the side panel rather than a dialog. The panel keeps what is typed until Done, or
  the main action of a new part, and Cancel stands beside that action in its bar. Cancel and Close drop what is typed, and the panel asks first when
  that would drop text.
- **A side panel's parts**. A side panel's parts are sections, each with its heading and a line under it. A
  `borderSubtle` rule runs between them from the panel's edge to its scrollbar.
- **One look for a page's and a side panel's parts**. A side panel's parts are `SectionPart`s, as a page's are. An `AxisFieldGroup` only groups fields inside a part, such as a label's boxes or Length, with no heading or fold of its own.
- **Collapsed sidebar.** The header's button collapses the sidebar to a narrow strip of the entries'
  icons, each centred and named by a tooltip, and opens it again. Collapsed, a group's title gives way
  to a thin rule. The button names what it does, "Collapse navigation" or "Expand navigation", and has
  `aria-expanded`. The sidebar stays open or collapsed while the person moves between pages.
- **One-page sites.** A site with one navigation entry, such as the platform site, has no sidebar and
  no button to collapse it, unless a page claims the sidebar, and the page takes the whole width.
- **Narrow width.** At narrow width the sidebar gives way to a panel under the header. The header
  keeps the site title, the account button, the app switcher and a Menu button
  (`shell.navigation.menu`) with `aria-expanded`, which opens and closes the panel. The panel holds the
  navigation and the language and theme menu. Escape or following a link closes it, and Escape returns
  focus to the button. The breakpoint is in [narrow width](frontend.md#narrow-width). The right column stacks under the
  page, and a side panel takes the window's width and is as tall as its content, so the page's frame scrolls it.
- **Window.** The shell fills the browser window: the page has no margin round it, and the document
  behind it is `canvas` in both modes, so no white shows at its edges or when the page scrolls past its
  end. Text that draws no colour of its own takes `text` of the mode, as the controls' text does.
- **Each region scrolls on its own.** The window does not scroll, and the shell is as tall as the window. The header
  stays at the top. Under it each region scrolls in a frame of its own, with its scrollbar at its own edge: the
  sidebar's menu, the page's frame and the side panel. So a scrollbar always stands beside what it scrolls, as in a
  workspace such as VS Code or Gmail. The menu fills the height under the header and scrolls on its own. A regular
  band scrolls with the page. The page declares its colour scheme, so every scrollbar follows the mode. Each region
  stops at its end, see [scroll areas](actions-and-controls.md#scroll-areas). The page's frame is the page's column,
  `[data-shell-scroll]`. At narrow width it is the row that stacks the page and the side panel, so the panel scrolls
  with the page there, see [narrow width](frontend.md#narrow-width). Following a link opens the page at the top of its
  frame, and Back and Forward bring the frame back to where the person left it, see [routing](frontend.md#routing).
- **What stays at the top of the page.** What stays at the top of the page, such as Studio's compact
  band, stays at the top of the page's frame.
- **Flush page area.** Pages draw on `surface`, flush with the frame, with `spacing-lg` padding. A wide table
  scrolls inside its widget, so the page never scrolls sideways.
- **Flush page area for sites.** An application site's pages draw on the same flush page area, with no
  `canvas` under or between the header, the sidebar and the page. A list page's table sits straight under the heading.
  A small block that stands for one thing, such as a home page tile or a dashboard's KPI or chart, keeps its own
  `borderSubtle` border and `radius-base` corners.
- **Parts a rule apart.** A page's parts sit a `borderSubtle` rule apart, and each part's heading is drawn at `sectionHeading`, as an `h2` on a page. Each part draws the rule above itself, so a part that shows nothing leaves no rule. On a page the
  rule reaches past the page's padding to the page area's edges. In a drawer, a dialog, the sidebar, a
  tile or a column of a grid it stays inside. A runtime page's widget list, a record's detail and a record form also
  keep it inside.
- **Every arrangement follows a written rule** _(planned, #6131)_. A rule between two blocks comes only from a
  rule of the layout, such as parts a rule apart, and a part after the first always has a heading, so a rule never parts
  two blocks that have no name.
- **Rules, not boxes**. One `borderSubtle` rule parts a block from the one beside it, and no border, box
  or rounded corner goes round a region. It follows dividers over containers, as Material's containment has it, and a
  code editor's split panes, and keeps clear of boxes inside boxes.
- **Where a rule goes**. A rule goes under a block's title row, as under Files, Input, Output and Log, and
  where one block ends and the next begins, such as between a run's Output and its Log. Inside a block's content no
  rule is drawn at will: the parts of one task sit together under one title, set apart by spacing. Where a rule is
  needed is judged on the whole page, not by applying a rule everywhere.
- **A rule runs the whole way**. It runs the length of what it parts, from one rule to the next or to the
  edge, as the rules under the header and beside the sidebar do.
- **What fills a region fills it to its rules** _(planned, #5128)_. A log, a code editor or a table reaches the region's
  rules, with no box of its own.
- **One inset per region**. A region's title row, its content and its action bar start and end at the same
  inset, `spacing-md` in a pane of a workspace and `spacing-lg` on a page. An action bar at the foot of a pane takes the
  pane's inset and keeps its actions' outlines, as it holds the pane's main action, and its look never depends on
  which buttons a person's rights show.
- **Fields as wide as each other**. Every field of a region is as wide as the others, and no button stands
  loose beside an input. An action of the whole region, such as Reset or Import, sits in its title row, and an action
  of one control goes with the control.
- **A table's actions sit on its toolbar or on its heading row.** A growing table's actions sit on its own toolbar. A
  small table's actions sit on the right of the title row of the part or field group that holds it, through
  `TitleRowActions`, or through `HeadingAction` from a nested widget, see [tables](tables.md#tables).
- **A title row's tools are light**. Tools such as the explorer's New and Refresh are subtle buttons, or
  icon-only ones with their names as tooltips, at the usual button size. A region's main action there keeps its border,
  as [buttons](actions-and-controls.md#buttons) says.
- **A title row's actions keep their roles.** `TitleRowActions` draws the actions of a part's and a field group's title
  row, each in its own role: a section's Add keeps its border, see [buttons](actions-and-controls.md#buttons), and a tool is subtle. With three
  actions in all, and two or more `fold` actions, those fold into one More actions menu, see
  [menus](actions-and-controls.md#menus).
- **A view switch sits above what it switches**. A switch between two views of one content, such as Form
  and JSON, is a row of line tabs right above that content, in the one look every tab row of the workspace has, see
  [tab bars](actions-and-controls.md#tab-bars). A switch between the widths a page is drawn at, such as Desktop and Phone
  on the page canvas, stays a [segmented control](actions-and-controls.md#tab-bars), as it changes what shows at once.
- **The layout follows the work**. A region puts what to act on first, then the input, the action and the
  result. An action sits after what it acts on, at the foot of its region when the input can be long, and the result
  comes after it.
- **A handle on a rule**. Every size handle, the side panel's included, is one handle: a grip of two bars
  in `border` at the middle of its rule, lying over the rule, and the rule and the grip turn `primary` under the
  pointer or a drag. `ResizeHandle` draws it.
- **Action bar** _(planned for M42)_. A page's action bar sits at the foot of the page area.
- **The page's frame holds the save bar.** The save bar and a Studio request's guide draw in the shell's bar slot,
  `ShellBarSlot`, the last child of the page's frame. The slot sticks to the frame's foot while the page scrolls, so a
  bar stays in reach, and on a short page it rests at the bottom of the window. Outside a shell, as in a widget
  preview, a bar draws in place. See the [save bar](studio-resource-form.md#save-bar).
- **No link back**. A page has no link back, because the navigation and the browser lead back. A record's
  page whose record does not exist keeps one link to its list, see [routing](frontend.md#routing).
- **No footer**. The shell has no footer, so no row of the window is kept for one, and it shows no copyright
  and no version. App shells such as Gmail, Slack or Jira show no footer, and a footer at the end of the page's scroll
  would span only the page's column. The legal links are in the [account button](#account-button) for a signed-in
  person, see the [legal line](legal.md#legal-line).
- **A part's heading row**. A `SectionPart` heading may carry tags beside its h2 at regular weight,
  outside the heading's accessible name, as `PageHeading` does. The heading block shrinks and wraps, while the action
  slot keeps its width, `spacing-lg` apart.

- **Titles and their descriptions**. From largest to smallest: the page title is `PageHeading`'s h1 at `pageHeading`; the side panel title is the `aside`'s h2, one step smaller; a part's heading is `SectionPart`'s h2 on a page and h3 in a side panel, at `sectionHeading`, in heavy weight; a field group's title and a field's label are a `legend` and a `label` at body size, in medium weight. Each description sits right under what it describes, in `textMuted`: the page's line, the panel's line, the part's line and the field's help, which is smaller. The larger gap comes after the description: `spacing-sm` before a part's body and `spacing-xs` before a field's input. A closed part keeps no gap under its heading, so its rules sit evenly. The sizes live in the code.
- **Every part has its line**. One short line says what the part holds, such as "How long the text may be." for Text settings, as every field has its help. A part whose title an application's configuration gives, such as a `section` widget, a form's or a detail's section, or a chart, has no line, because the configuration gives no description.
- **Every tab and view is made of parts**. Every tab, and every view of a platform, console, cell or Studio page, holds one or more `SectionPart`s, single-part tabs included. It never holds a bare table or form, or a title drawn by hand. A view made of parts puts no heading of its own over them.
- **A part's fold**. The chevron stands at the end of the heading row, after any action. The whole heading row opens and closes the part, as Material's expansion panel and Ant Design's `Collapse` with its icon at the end have it. The chevron points right while closed and down while open. While folded, the part shows "· <summary>" after its title in `textMuted`, such as "· Off". The summary sits outside the heading, so the region's name stays the title alone. A table's folding row keeps its fold in its first cell, see [tables](tables.md#tables), and a changed file's header keeps its fold first.
- **A side panel's title**. The panel's title is an h2, with a line under it in `textMuted` when it has one. The parts in the panel have h3 headings under that title.

## Navigation icons

A navigation entry shows an icon when its sidebar is collapsed. The icons are Axis's own, so an
application never depends on the UI library.

- A navigation entry of a `site` resource may have an `icon`: one name from a closed list that Axis
  owns, such as `home`, `dashboard`, `list`, `inbox`, `tasks`, `form`, `document`, `folder`, `chart`,
  `process`, `people`, `person`, `calendar`, `clock`, `money`, `cart`, `tag`, `device`, `tool`,
  `support`, `mail` and `settings`. The configuration check refuses a name outside the list.
- The names are Axis's, never the UI library's. The SPA maps each name to one outlined icon, so
  replacing the library changes the map and no application.
- The map gives an entry with no icon a neutral page icon. An icon is `aria-hidden`, as the label names
  the entry.
- `GET /api/sites/{path}` gives each navigation item its `icon`, or `null`. `GET /api/site` gives the
  platform site's Home entry the `home` icon.

## Page header

A page with a band starts with a header band on `surface` across the page area, with a `borderSubtle` rule
below it. It says what the page is.

- **Title alone in the band.** The band of a platform page that keeps one holds only the page title in
  `pageHeading`, as the page's level-one heading, such as "People" or "Account": the account, users, user, licences,
  console and console instance pages. It has `spacing-md` padding above and below the title, so the title sits evenly,
  and `spacing-lg` at its sides, where the title lines up with the content below. `PageLayout`'s `band` switches it on.
- **Title alone in a page's views**. On a page with views of its own, such as the users page, the band
  holds the view's title alone, never an action or a help line.
- **No breadcrumb.** No page of any site draws a breadcrumb. The header's mark leads to the site's first
  page, and the browser goes back, as **No link back** in [layout](#layout) says. The user page and the console instance
  page have no step back to their list, because the browser leads back to it. `PageLayout` takes no breadcrumb, and no
  text names one.
- **Site pages**. A page of an application site starts with its title in `pageHeading` as the page's
  level-one heading, with no breadcrumb and no band of its own. A record's page is headed by the record instead, see
  **A page that shows one thing**. The sidebar marks where the person is, and the browser
  goes back, with a table's search, sort and page kept in the address.
- **Compact band.** A workspace page, such as every page of Studio, draws its band as one row of the
  `bar` height: the page's state first, then its own actions. It has no breadcrumb, and it stays under
  the header while the page scrolls, see [band](studio-workspace.md#band).
- **Actions stay with their widget.** A widget's actions stay in its own toolbar, because a page can
  hold several widgets and an action belongs to its widget, not to the page.
- **A record's actions.** A form's actions on its record are the page's own and sit on the right of the
  page's heading, on its row, see [start process actions](form-widget.md#start-process-actions). A task page's
  Release, Claim and Reassign… and its outcomes sit there too, see [task page](task-inbox-widget.md#task-page). Other
  widgets' actions stay with them.
- **A page that shows one thing**. The heading is the thing's name. The state the platform keeps of the
  thing is a tag beside the name, such as a task's Overdue, a process instance's Running or a release's Live. The line
  under the heading, in `textMuted`, is the thing's kind alone, such as Request or Task, and nothing more. A record has
  no tag, as its status is a field the author defines and its form shows. A new record has no name yet, so it is headed
  "New {entity}" ("{entity} mới", `shell.form.newRecord`), with the entity's label keeping its capitals, and it has no
  line. This shape holds for every page of the shell that shows one thing: a saved or new record, a task, a process
  instance, a Studio resource, release or revision, the user page and a cell's tenant page. One `PageHeading` draws
  every one of them, filling `PageLayout`'s name, tags and line, see [which widget](shared-widgets.md#which-widget).
- **Facts as the first part**. What else the platform keeps of the thing, and the page does not show
  elsewhere, is the page's first part. It is a list of facts through `TermList`, see
  [facts](actions-and-controls.md#facts), above a `borderSubtle` rule. It never sits on the heading's line.
- **Platform pages.** The platform home page has no band and no breadcrumb, and has its own headings,
  see the [platform home page](#platform-home-page).

## App switcher and preferences

Two header menus let a person move between their sites and tools, and choose the language and the
theme.

- **App switcher.** An icon button named "Switch to" opens a menu of the person's sites, by title,
  under the heading "Sites", then the tools of their roles under the heading "Tools": Studio for an
  author, the operator console for an operator and the administrator's tool for an administrator, which links to the
  users page at `/users`, see [the administrator role](user-administration.md#the-administrator-role).
  An administrator in a cell also sees Billing after the administrator's tool, a link to `billingUrl`, the billing page,
  that opens in the same tab, see [the current user](security.md#roles-and-the-current-user). Outside a cell there is no such entry.
  The entry of the current page, a site or a tool, is drawn selected, as the language and theme menu
  draws its current choices, and marked `aria-current="page"`. With nobody signed in the app switcher
  is not shown. On a site's own host it lists only that site and no tools.
- **Administration**. The administrator's tool reads Administration / Quản trị and links to `/users`,
  and Billing follows it.
- **Inset as Ant Design draws it.** Menu items keep the inset that Ant Design draws, with no spacing
  of Axis's own round them.
- **Language and theme.** An icon button with a settings gear, named "Language and theme", opens one
  menu with the site's languages and the themes, for signed-in people and for nobody signed in alike. The current
  language and theme are drawn selected, [as a marked choice](actions-and-controls.md#menus) is, not only marked for
  assistive technology. At narrow width the button sits in the Menu panel, see [layout](#layout).
- **No divider between the groups.** No divider separates the languages from the themes.
- **Themes.** The themes are System, Light and Dark. System is the default when the browser holds no
  choice, and follows the operating system's light or dark setting, changing at once when it changes.
  Light and Dark keep their mode. The choice is kept in `localStorage` under `axis.themeMode`, as
  `system`, `light` or `dark`, see [browser storage](frontend.md#locale).

## Favourites and recent items

_(planned for M42)_

Each person keeps favourites and recent items on the server, for each application site, as [D159](../decisions/d159-pages-show-related-lists-boards-and-calendars-forms-take-context-and-drafts-and-each-site-has-its-brand.md) sets out. The routes are in [site endpoints](frontend.md#site-endpoints).

- **Favourites.** A favourite is a page of the site, with the record that the page shows, if it shows one. The page
  header's toggle adds the current page or removes it.
- **Recent items.** A recent item is a page that showed one record: a form page at `/{id}`, or a page with a `detail`
  widget. Opening one notes it, and the list keeps the latest 20.
- **The header menu.** A menu in the header lists both kinds by page title and record label.
- **Entries left out.** An entry the person can no longer open is left out of the menu.
- **Application sites only.** The platform site has no lists. On a site's own host, only that site's lists show.
- **Look.** The look is left to [design changes](../delivery.md#design-changes).

## Account button

The account button is the last of the header's controls on every site, see [layout](#layout).
Sign-in itself is in [sign-in and the session](security.md#sign-in-and-the-session).

- **Loading.** The account button loads `GET /api/me` each time a shell mounts, and shows nothing while
  it loads or when the load fails. The [app switcher](#app-switcher-and-preferences) reads `studio`,
  `console` and `users` from it.
- **Signed out.** With nobody signed in, it is a Sign in button, except on the home page `/`, which
  starts sign-in or shows a [card](#the-sign-in-card). It sends the browser to `/api/auth/sign-in` with
  the current path and query string as `returnUrl`, so the person comes back there, but to `/` from the
  card addresses.
- **Signed in.** With someone signed in, it shows their display name, with their avatar before it and a
  caret after it. Sign out in its menu ends the session. The server ends
  the identity provider's session itself and the browser goes to `/?signedOut`. Only when that fails
  does the browser go to the identity provider's sign-out page.
- **Account menu.** Its menu holds Account (`shell.account.title`), which opens the
  [account page](platform-pages.md#tabs), the Legal group and Sign out, as [signed in](#account-button) says. Account is
  drawn selected, on the selected tint, and marked `aria-current="page"` while the account page is open. A divider
  parts Account from the Legal group, and another parts the group from Sign out.
- **The Legal group.** Between Account and Sign out, the menu holds a group named Legal, `shell.legal.label`. It holds
  Privacy and Terms when the site or its tenant sets them, then Licences, always, as the language and theme menu groups
  its choices. Licences is drawn selected and marked `aria-current="page"` while `/licences` is open. Its links and labels
  are the [legal line](legal.md#legal-line)'s.
- **The operator's account button and menu.** On the cell console's host a signed-in operator has the same account
  button, with their display name from the session read, without asking `GET /api/me`. The header still has no app
  switcher and no bell, and no account button when nobody is signed in. The menu has no Account, because the console
  has no account page. It holds the Legal group, which holds Licences alone there as `GET /api/site` answers
  `legal: null`, then a divider and Sign out. Sign out ends the console session and goes to `/?signedOut`, see
  [the console's views](cell-console.md#views).
- **Texts.** The platform texts are `shell.account.signIn`, `shell.account.signOut` and
  `shell.account.label`, the menu's label.

## Platform home page

The platform home page lists a signed-in person's applications and tools, and starts sign-in for a
person with no session.

### Signed in

The page has two parts, each under a `sectionHeading` title with no count beside it: "Applications", then
"Tools", as people use the applications most.

- **Applications and Tools as parts**. Each of the two is a `SectionPart` with its heading and its line.
- **An application** is one tile across the page, in title order. A site's title is in the current
  locale, or in the site's first locale when it lacks the current one. It shows its mark, the first
  letter of its title on a `primary` tile, then its title, the `label` of its `application.json` or its
  name when it has none, and its `description` in `textMuted`, what the application is for as a whole.
  Under a `divider` rule follow all its sites, even a lone one, in title order: each a link with the
  site's mark, its title in `primaryText` and, under it in `textMuted`, the site's own `description`,
  what that site does, see [descriptions](#application-and-site-descriptions). An application with many
  sites does not push the others down, because it has the whole row to itself.
- **The tools** of the person's roles follow as tiles: Studio for an author ("Build and publish
  applications."), the operator console for an operator ("See what failed and run the commands that
  fix it.") and the administrator's tile, described below. Each tile is its
  icon, white on a `primary` square, its title and its description, aligned to the top. The whole tile
  is the link.
- **The Administration tile**. The tile for an administrator reads Administration, with "People, plan,
  hosts and settings." under it. In Vietnamese it reads Quản trị, with "Người dùng, gói dịch vụ, tên miền và cài đặt."
  under it.
- **A tile** is a panel on `surface` with a `borderSubtle` border, `radius-base` corners and
  `spacing-md` padding, its mark and its text `spacing-sm` apart. A title with no description under it
  is centred on its mark. Applications are `spacing-md` apart.
- **Every tile is a `Tile`.** The home page's applications and tools, Studio's application tiles, and a
  dashboard's KPI and chart are all drawn through one shared tile, so they keep one look.
- **A tile that is a link** shows it only by its title in `primaryText`, as every link: hover changes
  nothing, and keyboard focus draws the `focusRing` outline.
- **The home grid** holds the tools, and the sites inside an application. It takes as many columns as
  it has tiles, up to three: one tile fills the row, two share it, and three or more take a third each,
  the fourth starting the next row. The grid's own CSS sets the columns, with a `spacing-md` gap, so no
  code counts the tiles. At narrow width it is one column. Every row is as tall as the tallest, and a
  description takes at most two lines, ending in an ellipsis with the whole text in a tooltip, here and
  in Studio.

### Signed out

A person who opens Axis without a session goes straight to the sign-in page of
[Axis's identity provider](identity-provider.md#theme), and Axis draws no screen of its own in front of
it. The page starts sign-in when `GET /api/me` or `GET /api/sites` answers `401`, except at the
addresses of [the sign-in card](#the-sign-in-card).

### The sign-in card

Axis shows a card only where going straight to sign-in would loop or surprise. It has the identity
provider's frame: the organization's mark and name above one card in the middle of the page, or Axis
while the organization is not known, see [theme](identity-provider.md#theme). A tenant has no name until
`tenant create` takes one, see [realms](identity-provider.md#realms). The [card page](shared-widgets.md#which-widget)
draws the card, as wide as the `small` dialog size token. It leaves out the language menu, because
the shell's header has it, and it ends in the [legal line](#the-sign-in-card). The card is on `surface` with a
`borderSubtle` border, `radius-base` corners and `spacing-xl` padding. The header shows no second Sign in
button there, and nothing starts sign-in until the person clicks the card's button. A signed-in person
who opens any of these addresses sees the launcher.

| Address             | When                                                                                                                                                             | The card shows                                                                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `/?signIn=failed`   | Every failed sign-in but declined terms                                                                                                                          | "Sign in", the warning "Sign-in did not finish. Try again." with no reason, and a full-width Sign in button                 |
| `/?signIn=declined` | The person declined the terms step, see [accepting the terms](legal.md#accepting-the-terms): an `access_denied` answer whose sign-in state the server could read | The same card, with the warning "You need to accept the terms to sign in. Sign in again to accept them."                    |
| `/?signedOut`       | After sign-out: the server sends the browser there itself, once it has ended the identity provider's session                                                     | "You have signed out", "You can close this page, or sign in again." in `textMuted`, and a full-width "Sign in again" button |

Starting sign-in at once after a failure would loop, as the identity provider's session is still open.
The warning is an alert that screen readers announce, with the platform text `shell.home.signInFailed` or
`shell.home.signInDeclined`. The card's button returns to `/` after sign-in, never to any of these
addresses.
- **The legal line under the card**. The card ends in the legal line, under it and as wide as it, as the
  identity provider's card does. The shell has no footer to hold the line, so a signed-out person finds Privacy, Terms and
  Licences here. Privacy and Terms are those of the site the shell shows, and there are none on the cell console's host.

### Endpoints

The page uses three endpoints.

| Route            | What it does                                                                           |
| ---------------- | -------------------------------------------------------------------------------------- |
| `GET /api/about` | The server's informational version for a signed-in person, see [endpoints](#endpoints) |

- `GET /api/sites` lists only the sites that allow the provider of the session, so a person signed in
  through a provider that one site allows sees that site only. It gives each site:
  - its `application`, `{ "name", "titles", "descriptions" }`, so the home page can group the sites:
    the application's name, and its title and description for each locale it has texts for, from the
    `label` and `description` in its `application.json`. The title is the name when it has no label,
    and the descriptions are `null` when it has no description;
  - its own `descriptions` for each available locale, or `null`;
  - its `legal`, see [legal settings](legal.md#legal-settings).
- `GET /api/me` adds two booleans: `console`, true when the person holds the role that
  `Console:OperatorRole` names, see the [operator console](operator-console.md), and `users`, true when
  the person holds the role that `Users:AdministratorRole` names and the tenant is not a preview tenant,
  see [users settings](host-settings.md#users-settings).
- `GET /api/about` answers a signed-in person with `{ "version" }`, the server's informational version,
  the one the images carry. On the cell console's host it answers an operator with the operator role instead, see
  [the console's host and route](cell-console.md#host-and-route). Without a session it answers `401`, like every other
  `/api` path that needs one.

## Application and site descriptions

The `application` manifest and each `site` may have a `description`, one line of text that the
[platform home page](#platform-home-page) shows under the title:

```json
{
  "id": "219102bc-864f-42ed-874a-c19eaee0d1ba",
  "kind": "application",
  "name": "PurchaseRequests",
  "formatVersion": 1,
  "label": { "textKey": "application.title" },
  "description": { "textKey": "application.description" }
}
```

```json
{
  "kind": "site",
  "name": "Purchasing",
  "title": { "textKey": "site.title" },
  "description": { "textKey": "site.description" }
}
```

- **What each says.** The application's `description` says what the application is for as a whole,
  such as "Runs the company's purchases, from the request to approval and ordering." A site's says what
  that site does and who it is for, such as "Request purchases and take them through approval.", as an
  application often has several sites for different people. The two should not repeat each other.
- **Optional texts.** Both are optional `{ "textKey" }` texts, checked like the application's `label`
  and the site's `title`: a key that no text resource holds is `AXC0028`, at `/description/textKey`.
  Without one, the home page shows the title alone.
- **The application's title.** The application's `label` is its title on the home page and in the app
  switcher, and its name when it has none, so a sample or template gives its application a `label` in
  every locale it has texts for.

`GET /api/sites` gives both descriptions for each locale, see [endpoints](#endpoints).

## Session ended

A `401` from an API call shows the sign-in prompt, except for the quiet calls below. The prompt is a dialog
titled "Your session has ended" that reads "Sign in again to continue.", with a Sign in button. It shows
when a signed-out person opens an application page, and over the current page when a session ends during
use, such as at the re-authentication that Axis asks for every 8 hours.

- **Only the click.** The button starts the same sign-in as the [account button](#account-button), with
  the current path and query string as `returnUrl`. Only the click starts it, so a live session at the
  identity provider never signs the person in without their action.
- **It stays.** The prompt cannot be dismissed, and once shown it stays until the browser leaves the
  page. It sits at the root of the platform, above every route, so it shows even when the site itself
  fails to load with a `401`, and then nothing shows behind it, in place of the error that the site
  could not be loaded.
- **Quiet calls.** A call whose `401` the page handles itself never shows the prompt. These calls are:
  - `GET /api/me`, which answers `401` when nobody is signed in, so the header shows the Sign in button
    and no app switcher. Studio's reconnect polls it too, and the reloads after it show the prompt, see
    [reconnect](studio.md#reconnect).
  - The home page's `GET /api/sites`. The home page then starts sign-in, see [signed out](#signed-out).
  - The notification bell's calls, see [the bell](notifications.md#the-bell).
  - Studio's expression check and expression scope, so the draft stays, see
    [the expression editor](studio.md#expression-editor).
  - Every tenant administration read through `readTenantRoute`, which counts a `401` as a failed read.
    `GET /api/tenant/connected-apps` is quiet too.
  - The table choices and saved views read, `GET /api/me/tables/{key}`.
  - `GET /api/licences` and `GET /api/about`, because the Licences page loads without a session.
  - Every call of the cell console, which has its own sign-in, see [sign-in](cell-console.md#sign-in).
- **Texts.** The platform texts are `shell.signInPrompt.title` and `shell.signInPrompt.message`. The
  button reuses `shell.account.signIn`.

## The operator's new terms

While a new version of the operator's terms waits, a tenant administrator sees this acceptance page before any
other page of the shell.

- **Who is asked.** A tenant administrator in a cell sees the page in place of every page. One acceptance covers
  the tenant for that version, and no other administrator is asked. Other people work as before. The record is as
  at sign-up, see [terms acceptance](sign-up.md#terms-acceptance).
- **The frame.** The page is one centred card, the [card page](shared-widgets.md#which-widget) of the sign-in Terms
  step, with no shell header and no navigation, since no other page opens until someone accepts. The "Language and
  theme" gear and the [legal line](legal.md#legal-line) stay. A shell with no tenant, such as the cell console's,
  never shows the page.
- **The parts, in order.** The title is "Accept the new terms". A `textMuted` paragraph says that the service's
  terms have a new version for the business, that accepting is needed to go on, and that one administrator accepts
  for the whole business, so nobody else is asked. Then comes the shared terms box, `AcceptTermsField`. Then Continue,
  a `finish` button, and Sign out, a `secondary` button, both full width, as on the sign-in Terms step.
- **The box names only what waits.** Its sentence names the Terms of service and the Data processing agreement, or
  only the one whose new version waits. The Privacy policy stays out of it, because it is told and not accepted.
  See [accepting the terms](legal.md#accepting-the-terms).
- **The Privacy policy is told above the box.** The paragraph under the title names the Privacy policy as a link. It
  never sits on a line of its own under the box.
- **Spacing.** The page's form is an `AxisForm`, so its parts are `spacing-lg` apart, with no margin of its own on
  the paragraph or the buttons.
- **A failed acceptance.** When saving the acceptance fails, the page shows an `error` alert as the form's `message`,
  which reads "Your acceptance could not be saved. Try again.", in `vi` "Chưa lưu được việc đồng ý của bạn. Hãy thử
  lại.". The box stays ticked, so Continue tries again, and a new try hides the alert.
- **No focus moves.** The page is the first page the shell draws once `GET /api/me` answers, not a swap after an
  action. The focus stays where a page load leaves it, and no field takes it, so the person reads the text before the
  box.
- **Licences stays open.** While a new version waits, the [Licences page](legal.md#open-source-licences) still opens,
  so the legal line's Licences link never leads back to this page.
- **The server refuses other calls.** While a new version waits, the server refuses the administrator's other API
  calls, so no page's calls run before the acceptance, see [the operator's new terms](security.md#the-operators-new-terms).

## Design system previews

The design system shows the shell, the sign-in screens and Studio in cards of their own, so a change
to the frame shows in every state. How previews work is in
[widget previews](widget-previews.md).

- **The Shell group** is the seventh group of cards, after Shared states, with three previews:

  | Preview          | States                                                                                                                                                                                                                                                                                                                                                                                        |
  | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `shell`          | Application site, Navigation collapsed, Form page, Default record page, Saved record, Saved record with a change, Saved record save failed, Record not found, Task, Task not found, Dashboard, Process instance, Process instance parallel, Process instance repeat, Console instance parallel block, Console instance repeat history, Platform site, App switcher, Language and theme, Account menu, Cell console, Cell console operator menu, Cell console tenant, Account page, Account notifications, Account secrets none, Account secrets, Account secrets add, Account secrets name taken, Account secrets change, Account secrets remove, Account AI none, Account AI, Account AI add, Account AI edit, Account AI remove, Users page, User page, Usage, Usage active, Usage payment overdue, Usage read-only, Usage cancelled, Usage without a plan, Usage custom range, Usage empty, Package runners, Package runners empty, Add package runner, Package runner created, Revoke package runner, AI authoring, AI authoring off, New terms, New data processing agreement, and Accepting the new terms failed |
  | `signIn`         | Sign-in refused, Signed out and Session ended, with the organization's heading over the cards                                                                                                                                                                                                                                                                                                 |
  | `identitySignIn` | The sign-in page of [Axis's identity provider](identity-provider.md#theme) in Sign in, Wrong password, Fields left empty, Organization sign-in only, Two-step verification, Wrong code, Forgot password, Set password, Add an authenticator, Choose how to sign in, Update your profile, Terms and privacy, Terms not accepted, Sign out, Notice, Error, and Language and theme with the gear's menu open |

- **The identity provider's pages are the theme's own.** `identitySignIn` is built from fixtures
  through the shared sign-in components in `web/src/identitySignIn/`. Its states from Two-step
  verification to Error are the same components that the theme draws.
- **A frame is a screen.** A shell preview draws the shell in a frame that fills the window down to the canvas's
  padding and is never shorter than the state's height. The shell's page frame scrolls inside it, as it does in
  a window, so a dialog opens in the middle of what shows.
- **The State control.** `shell`, `signIn` and `identitySignIn` show one state at a time under a State
  control, as `studio` does, and `&state=<slug>` opens one.
- **Account states.** The `shell` preview gains Account page, the platform's `/account` on its
  Security tab, and Account notifications, the same page on its Notifications tab. Both use fixtures of
  `GET /api/me/authenticators`, `GET /api/me/sessions` and `GET /api/me/notification-preferences`, and `PUT`
  answers `204`. Six more states open the same page on its Secrets tab, at `/account?tab=secrets`: Account secrets none,
  Account secrets, and Account secrets add, change and remove, which open their dialog. Account secrets name taken types
  a name and a value into the Add dialog and sends it, and its `POST` answers `409`, so the dialog shows the refusal
  under Name. They use fixtures of `GET /api/me/secrets` and `GET /api/agent-host/key`, whose fixed key the browser's
  check accepts, so the value is sealed as in the app. Five more open the AI tab, at `/account?tab=ai`: Account AI none,
  Account AI, which has one connection whose secret is not in the Secrets fixture, so its row shows the Missing tag,
  Account AI add and Account AI remove, which open their dialog, and Account AI edit, which opens Edit through
  `connection=<id>` of the first connection in the address. They use fixtures of `GET /api/me/ai-connections` and
  `GET /api/me/secrets`, and its `POST` answers `201`.
- **Account menu and cell console states.** The `shell` preview gains Account menu, the platform site
  with its account menu open and its Legal group holding Privacy, Terms and Licences, and Cell console and Cell console
  operator menu. The last two show the cell console's host,
  over fixtures of `GET /api/cell/session`, `GET /api/cell` and `POST /api/cell/auth/sign-out`, which follow the answers
  in `src/Axis.Server/Cell/CellEndpoints.cs`.
- **Cell console tenant state**. The `shell` preview gains Cell console tenant, the cell
  console's `/tenants/acme`, over fixtures of `GET /api/cell/tenants/{id}`, `GET /api/cell/tenants/{id}/usage-days`
  and `GET /api/cell/jobs`, which follow the answers in `src/Axis.Server/Cell/CellEndpoints.cs`. It shows the
  Tenant view's Quotas and daily usage tables, whose columns are all fixed.
- **Users states**. The `shell` preview gains Users page, the platform's `/users`, and User page,
  `/users/{id}` of the first person listed. Both use fixtures of `GET /api/users`, `GET /api/users/{id}/roles` and
  `GET /api/me/tables/users`. Users page answers the six tenant routes its views read, `GET /api/tenant/outside-clients`,
  `usage`, `hosts`, `ai-authoring`, `application-packages` and `package-runners`, and
  `GET /api/tenant/connected-apps`, with fixtures. Its `GET /api/me` has tenant exports, so all six views and the Users
  quota strip show.
- **Usage states**. The `shell` preview gains Usage, the platform's `/users?section=usage` with its Usage section, and five more
  states of it: Usage active, Usage payment overdue, Usage read-only, Usage cancelled and Usage without a plan. Usage
  and those five answer `GET /api/tenant/usage` with a fixture of `usageState`: every quota, and 30 days from
  2026-11-01 to 2026-11-30, newest first. `usageDaysBetween` generates those days, so every Usage state uses one
  generator. One quota is under 80%, one is from 80% and one is at its limit. One has no limit and some have a use the
  server does not count, so the bars show their levels and the Storage and Activity charts have a shape. The other
  tenant sections still answer `404`.
  - **The plan.** Usage shows a trial, and the next four show `active`, `pastDue`, `readOnly` and `cancelled`, from
    `tenantUsageByState`. Each shows the heading "Plan and usage", the plan strip with its state's tag and next date,
    and Open billing page, because the state's `GET /api/me` is `usageUser`, whose `billingUrl` is set. See
    [what a tenant administrator sees](subscriptions.md#what-a-tenant-administrator-sees).
  - **Usage read-only** answers `GET /api/me` with `readOnlyUsageUser`, so its shell also shows the read-only banner,
    as a read-only tenant's does. The Usage section adds nothing to the banner.
  - **Usage without a plan** answers `tenantUsageWithoutPlan`, whose `subscription` is `null`: the heading reads
    "Usage", with no plan strip and no billing link.
  - **Usage custom range and Usage empty**. Usage custom range opens `/users?section=usage` with a Custom span in the address, from
    59 days before today to 15 days before it. Its route reads that span from the request's address with
    `tenantUsageFor`, so its days follow the span. Usage empty answers no days, so both charts give way to
    `EmptyState`. One generator of fixture days serves every Usage state.
- **Package runners states**. The `shell` preview gains five states of the platform's `/users?section=ai-and-packages`
  with its Package runners section. Each state's `GET /api/tenant/package-runners` answers `packageRunners`, two runners: one with two packages
  and a last call, and one with no packages and no call, so its cells show `—`. The other tenant sections still answer
  `404`.
  - **Package runners** shows the two runners. **Package runners empty** answers no runner, so the table shows its
    empty text under its column headers.
  - **Add package runner** and **Revoke package runner** click the toolbar's Add runner… and the first row's Revoke
    action, so the dialog shows.
  - **Package runner created** types a name into the Add dialog and clicks Create. Its `POST` answers `201` with
    `createdPackageRunner`, whose `id` is the first runner's so the list behind the dialog does not grow, so the dialog
    shows the client ID and the secret.
- **AI authoring states**. The `shell` preview gains AI authoring and AI authoring off on
  `/users?section=ai-and-packages`.
  Each state's `GET /api/tenant/ai-authoring` answers `{ "on": true }` and `{ "on": false }`, and `PUT` answers `204`,
  so the switch toggles live. The default `/api/tenant/ai-authoring` fixture answers `404`, so the AI authoring part
  is left out of Users page.
- **New terms states.** The `shell` preview gains New terms, New data processing agreement and Accepting the new
  terms failed, each at `/` for a tenant administrator whose `GET /api/me` fixture has `operatorTerms` waiting: only
  `terms`, only `dpa`, and both. The State control forgets the loaded user when it changes state, so the shell reads
  the state's `GET /api/me` again. Accepting the new terms failed also answers `POST /api/me/operator-terms` with
  `500`, ticks the box and presses Continue, so the error alert shows.
- **The preview draws the platform's own routes.** `ShellPreview` renders `PlatformRoutes`, the route table that the app
  draws, so the preview's platform pages cannot drift from the real ones.
- **Process instance.** The `shell` preview gains Process instance, which opens a waiting instance from the fixture
  site's Approvals page, on its Diagram. It uses fixtures of the instance detail and of the instance's release texts.
- **Process instance parallel.** The `shell` preview gains Process instance parallel, an instance inside a `parallel`
  block that needs 2 branches. One branch is `completed`, one is `waiting` with two active paths, and one is `cancelled`.
  The two active paths are the branches of a nested `parallel` block inside the waiting branch. The Diagram shows the
  block's frame with its progress, a lane for each branch with its state, the cancelled branch muted, and Go to the
  current step as a menu of the active steps.
- **Process instance repeat.** The `shell` preview gains Process instance repeat, an instance inside a `forEach` repeat
  of five passes. The passes cover the happy path, a call error that took its error path to Notify buyer, waiting tasks
  and an active call to the ERP. The Diagram shows the repeat's progress against its total, its pass switcher and the
  taken error transition with its label.
- **Process instance repeat's failed run.** _(planned for M38, #6115)_ The same state opens the run of Check ERP stock in
  Pass 2, which failed. The run panel shows Error, then Error path as Call error, then Came from beside Went to
  Notify buyer, with no tab bar.
- **Process instance multi-person task.** _(planned for M38, #6115)_ The `shell` preview gains Process instance
  multi-person task, a Finance approval task for four people under `majority`. Two people have completed it with
  Approve, one task is open past the group's Due, and one is cancelled. The Tasks table shows each person with their
  state and outcome, and Completion and Due show once for the group. The diagram's Legal review is a decided task of
  three people with a Closed row and no Overdue.
- **Console instance states.** The `shell` preview gains Console instance parallel block and Console instance repeat
  history, the operator console's instance at `/console/instances/{id}` over the same instances as Process instance
  parallel and Process instance repeat. They answer `GET /api/console/releases/{releaseId}/texts/en` with the texts that
  a site's `?release=` route answers, so the heading, the steps and the run panel show labels. The repeat's state opens
  on History.
- **The Studio group** is the eighth group of cards, after Shell. Its `studio` preview draws Studio
  through the shell over fixtures of the purchase request sample, in thirty-three states: Typical, Empty,
  Loading, Failed, Many rows, Long names, Access denied, Overview with errors and changes not live,
  Overview of a new application, Entity, Entity with expressions, Entity field, Policy matrix, Releases, History,
  Revision, Release page, Package file revision, Authoring request, Authoring request with failed checks, Authoring request with changes requested, Authoring request with a split plan, Authoring request split into parts, Authoring request first part, Authoring request part,
  Authoring request blocked part, AI requests, Ask AI without a connection, Ask AI, Publish page,
  Problems panel with many problems, Filter dialog and Label translations. Clicks in the
  sidebar move between Overview, Settings, the kind lists and Releases, all answered from fixtures.
  Entity opens an entity in the entity designer and Policy matrix the policy matrix, both over the
  fixtures of Typical. Entity with expressions opens an entity whose computed field and validation
  read their expressions back in words, over the fixtures of Typical. Entity field opens the Typical entity's
  `title` field in its side panel, over the fixtures of Typical. Releases opens the release list
  and History the revision list, over the same fixtures. Revision opens one revision's page, with its
  three changed files, over the fixtures of Typical. Release page opens release 2 over the fixtures of
  Typical, which carries a note of prose. Package file revision opens revision r4 of Typical, an outside change to the files of the
  `approval-rules` package. Authoring request opens a ready AI request of the signed-in author, whose
  draft changes the same files. Authoring request with failed checks opens a failed request of the signed-in author, whose checks found a failing package test and a failing scenario, and Authoring request with changes requested opens a failed request of the same author, whose review asks for changes with a blocking finding. Authoring request with a split plan opens a request of the signed-in author in `awaitingApproval` whose plan proposes three parts. Authoring request split into parts opens a split request of the signed-in author, `working`, whose parts are accepted, working and blocked. Authoring request first part, Authoring request part and Authoring request blocked part open the split's three parts, the first accepted, the second working and the third blocked, over the same fixtures. AI requests opens the AI requests table of the open application, which lists the split request, its three parts, a ready request and a failed request as ordinary rows. Ask AI without a connection opens Ask AI for an author whose AI status says `connected` is
  false, so the panel shows AI connection and External AI app in place of the request form. Ask AI opens it for a connected
  author, so the panel shows the request form and then External AI app. Publish page opens the publish page for a person who may publish.
  Problems panel with many problems opens the entity list of a folder with forty entities, with the Problems panel open over
  twenty-four problems, each with a code that [diagnostic codes](diagnostic-codes-resources.md) lists, so the panel and
  the page's frame both scroll. Filter dialog opens the filter dialog on the Entities list, over the fixtures of Typical,
  with an enum, a text, a date and an is not empty condition, and a nested group joined by or. Label translations opens the Request entity of an application in English, Vietnamese, Japanese and German, and its description's Translations dialog, so the untranslated line and the dialog's four language fields show.
  - **Result states.** The Authoring request state's checks ran three scenarios and the package's tests, and its review met
    every criterion and left one suggestion.
  - **AI requests state.** The AI requests state, `&state=ai-requests`, draws the AI requests table
    over fixtures of a split request, its three parts and two more requests, each as an ordinary row.
- **Studio's designers** are three previews that follow `studio`: `studioPageDesign`, `studioFormDesign`
  and `studioProcessDesign`. Each draws Studio through the shell with a page, a form or a process open in
  its designer. Each has one state, Typical, over the fixtures of the `studio` preview's Typical state.
