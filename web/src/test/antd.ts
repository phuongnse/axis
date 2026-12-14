import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect } from 'vitest'
import { text } from './texts'

// The one place that knows Ant Design's class names. A change in Ant Design's markup should change only this file.

const openDropdownSelector = '.ant-select-dropdown:not(.ant-select-dropdown-hidden)'
const openMenuSelector = '.ant-dropdown:not(.ant-dropdown-hidden)'

/** The first dropdown that is open. */
export function shownDropdown(): HTMLElement | null {
  return document.querySelector<HTMLElement>(openDropdownSelector)
}

/** Waits for an open dropdown, with an option titled `containing` when given. */
export function openDropdown(containing?: string): Promise<HTMLElement> {
  return waitFor(() => {
    const dropdown = [...document.querySelectorAll<HTMLElement>(openDropdownSelector)].find(
      (candidate) => containing === undefined || within(candidate).queryByTitle(containing) !== null,
    )
    expect(dropdown).toBeDefined()
    return dropdown!
  })
}

/**
 * Waits for the menu named `name` that is open. A closed menu stays in the page, so the open one is the
 * one to find. The name is the menu's `aria-label`.
 */
export function shownMenu(name: string): Promise<HTMLElement> {
  return waitFor(() => {
    const menus = [...document.querySelectorAll<HTMLElement>(`${openMenuSelector} [role="menu"]`)].filter(
      (menu) => menu.getAttribute('aria-label') === name,
    )
    expect(menus).toHaveLength(1)
    return menus[0]
  })
}

/** The popup that holds `menu`, which Ant Design gives the menu's minimum width. */
export function menuPopup(menu: HTMLElement): HTMLElement {
  const popup = menu.closest<HTMLElement>('.ant-dropdown')
  if (!popup) throw new Error('The menu is not inside a dropdown')
  return popup
}

/** The items of `menu`, each one Ant Design's menu item. */
export function menuItems(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>('.ant-dropdown-menu-item')]
}

/**
 * The padding tokens of `menu` and of its first item: each `--ant-` custom property with padding in its name, with its
 * value on the menu and on the item. Ant Design's padding is a shorthand of these tokens, and jsdom drops a shorthand
 * that reads a token, so a test compares the tokens the shorthand is made of.
 */
export function menuPadding(menu: HTMLElement): Record<string, string> {
  const menuStyle = getComputedStyle(menu)
  const itemStyle = getComputedStyle(menuItems(menu)[0])
  const names = Array.from({ length: menuStyle.length }, (_, index) => menuStyle[index]).filter((name) =>
    /^--ant-.*padding/.test(name),
  )
  return Object.fromEntries(
    names.map((name) => [name, `${menuStyle.getPropertyValue(name)} ${itemStyle.getPropertyValue(name)}`]),
  )
}

/**
 * Opens the "…" menu of the one Actions button in `scope` and returns it once it is shown. Give a scope that holds one
 * such button, such as a step block's own wrapper, since a block's rows have their own menus.
 */
export async function openRowMenu(scope: HTMLElement): Promise<HTMLElement> {
  await userEvent.click(within(scope).getByRole('button', { name: text('shell.table.rowActions') }))
  return shownMenu(text('shell.table.rowActions'))
}

/**
 * Chooses the row action `name` in `scope`. A row that folds has its "…" menu, which opens and then chooses the entry. A
 * row that shows its actions has no "…" menu, so the action's own button is clicked. The menu closes once its entry is
 * chosen.
 */
export async function chooseRowAction(scope: HTMLElement, name: string): Promise<void> {
  if (within(scope).queryByRole('button', { name: text('shell.table.rowActions') }) === null) {
    await userEvent.click(within(scope).getByRole('button', { name }))
    return
  }
  const menu = await openRowMenu(scope)
  await userEvent.click(within(menu).getByRole('menuitem', { name }))
}

/** The option elements of the selects in `scope`, the whole document by default. */
export function selectOptions(scope: ParentNode = document): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>('.ant-select-item-option')]
}

/** The texts of the options in `scope`, the whole document by default. */
export function optionTexts(scope: ParentNode = document): string[] {
  return selectOptions(scope).map((option) => option.textContent ?? '')
}

/** The titles of the option groups in `scope`, the whole document by default, in order. */
export function optionGroupTitles(scope: ParentNode = document): string[] {
  return [...scope.querySelectorAll('.ant-select-item-group')].map((group) => group.textContent ?? '')
}

/**
 * Opens the picker in `field` when given, then clicks the option titled `title`. A title also marks
 * a selected value, so only an option of an open dropdown counts. The newest such option wins.
 */
export async function chooseOption(title: string, field?: HTMLElement): Promise<void> {
  if (field) await userEvent.click(within(field).getByRole('combobox'))
  const option = await waitFor(() => {
    const found = selectOptions().filter(
      (element) => element.title === title && element.closest('.ant-select-dropdown')?.matches(openDropdownSelector),
    )
    expect(found.length).toBeGreaterThan(0)
    return found[found.length - 1]
  })
  await userEvent.click(option)
}

/** The clear button of a select, or null when it shows none. */
export function clearButton(scope: ParentNode = document): HTMLElement | null {
  return scope.querySelector<HTMLElement>('.ant-select-clear')
}

/** Hovers the select in `field` and clicks its clear button. */
export async function clearSelect(field: HTMLElement): Promise<void> {
  await userEvent.hover(within(field).getByRole('combobox'))
  await userEvent.click(clearButton(field)!)
}

/** The date picker in `scope`, the whole document by default, or null when there is none. */
export function datePicker(scope: ParentNode = document): HTMLElement | null {
  return scope.querySelector<HTMLElement>('.ant-picker')
}

/** The day titled `day`, as `YYYY-MM-DD`, in the open date picker panel. Throws when the open panel shows no such day. */
function openDay(day: string): HTMLElement {
  const cell = document.querySelector<HTMLElement>(
    `.ant-picker-dropdown:not(.ant-picker-dropdown-hidden) .ant-picker-cell[title="${day}"]`,
  )
  if (!cell) throw new Error(`The open date picker shows no day ${day}`)
  return cell
}

/** Whether the day titled `day`, as `YYYY-MM-DD`, is disabled in the open date picker panel. */
export function isDisabledDay(day: string): boolean {
  return openDay(day).classList.contains('ant-picker-cell-disabled')
}

/** Clicks the day titled `day`, as `YYYY-MM-DD`, in the open date picker panel. */
export async function chooseDay(day: string): Promise<void> {
  await userEvent.click(openDay(day))
}

/** Moves the open date picker panel back a year with its double arrow, so a day of the year before is in view. */
export async function showYearBefore(): Promise<void> {
  const arrow = document.querySelector<HTMLElement>(
    '.ant-picker-dropdown:not(.ant-picker-dropdown-hidden) .ant-picker-header-super-prev-btn',
  )
  if (!arrow) throw new Error('The open date picker has no year arrow')
  await userEvent.click(arrow)
}

/** Hovers the date picker in `field` and clicks its clear button. */
export async function clearPicker(field: HTMLElement): Promise<void> {
  const picker = datePicker(field)!
  await userEvent.hover(picker)
  await userEvent.click(picker.querySelector<HTMLElement>('.ant-picker-clear')!)
}

/** Removes the tag showing `text` in `field`, or the first tag when no text is given. */
export async function removeTag(field: HTMLElement, text?: string): Promise<void> {
  const tag = text
    ? within(field).getByText(text).closest<HTMLElement>('.ant-select-selection-item')
    : field.querySelector<HTMLElement>('.ant-select-selection-item')
  await userEvent.click(tag!.querySelector('.ant-select-selection-item-remove')!)
}

/** The scroll box of the open dropdown `dropdown`, which holds its options. Throws when it has none. */
export function dropdownListHolder(dropdown: HTMLElement): HTMLElement {
  const holder = dropdown.querySelector<HTMLElement>('.ant-select-dropdown-list-holder')
  if (!holder) throw new Error('The dropdown has no list holder')
  return holder
}

/** The `.ant-select` element that holds `combobox`. */
export function selectRoot(combobox: HTMLElement): HTMLElement {
  const root = combobox.closest<HTMLElement>('.ant-select')
  if (!root) throw new Error('The combobox is not inside a select')
  return root
}

/** The form item that holds `element`. */
export function formItem(element: HTMLElement): HTMLElement {
  const item = element.closest<HTMLElement>('.ant-form-item')
  if (!item) throw new Error('The element is not inside a form item')
  return item
}

/** The box that holds the messages of the form item that holds `element`, which is where Ant Design's `help` part styles them. */
export function formMessages(element: HTMLElement): HTMLElement {
  const messages = formItem(element).querySelector<HTMLElement>('.ant-form-item-explain')
  if (!messages) throw new Error('The form item shows no message')
  return messages
}

/** Whether the form item that holds `element` draws Ant Design's extra slot, which reserves a line below the input. */
export function hasFormItemExtra(element: HTMLElement): boolean {
  return formItem(element).querySelector('.ant-form-item-extra') !== null
}

/** The flex that holds `element`, whose children are the fields of one row. */
export function flexOf(element: HTMLElement): HTMLElement {
  const flex = element.closest<HTMLElement>('.ant-flex')
  if (!flex) throw new Error('The element is not inside a flex')
  return flex
}

export function hasFieldError(element: HTMLElement): boolean {
  return formItem(element).classList.contains('ant-form-item-has-error')
}

export function hasFieldWarning(element: HTMLElement): boolean {
  return formItem(element).classList.contains('ant-form-item-has-warning')
}

/** Whether the label, or the label that holds `element`, is marked required. */
export function isRequiredLabel(element: HTMLElement): boolean {
  return element.closest('label')?.classList.contains('ant-form-item-required') ?? false
}

export function isSortableHeader(header: HTMLElement): boolean {
  return header.classList.contains('ant-table-column-has-sorters')
}

/** Whether `element` sits in a spin area that is still blurred while it loads. */
export function isBlurred(element: HTMLElement): boolean {
  return element.closest('.ant-spin-blur, .ant-spin-spinning') !== null
}

/**
 * The spinner or the busy mark that `scope` shows, or null when it shows neither: an Ant Design spin, or an element
 * marked busy.
 */
export function busyMark(scope: ParentNode = document): Element | null {
  return scope.querySelector('.ant-spin, [aria-busy="true"]')
}

/** The label of a segmented control's item with `text`. */
export function segmentLabel(text: string): HTMLElement {
  return screen.getByText(text, { selector: '.ant-segmented-item-label' })
}

/** Moves keyboard focus to `element` with Tab, as a person reaches an icon button, so its tooltip opens. */
export async function tabTo(element: HTMLElement): Promise<void> {
  for (let presses = 0; presses < 100 && document.activeElement !== element; presses++) {
    await userEvent.tab()
  }
}

/**
 * The description of an empty state that shows `text`, in `scope` when given. `EmptyState` puts the text in a span
 * inside Ant Design's description box, and Ant Design's own empty text sits in the box itself.
 */
export function emptyDescription(text: string, scope: HTMLElement = document.body): HTMLElement {
  return within(scope).getByText(text, { selector: '.ant-empty-description, .ant-empty-description span' })
}

/** The count a badge shows on `element`, or null when it shows none. */
export function badgeCount(element: HTMLElement): string | null {
  return element.closest('.ant-badge')?.querySelector('.ant-badge-count')?.textContent ?? null
}

/** The type of the alert `alert`, which Ant Design draws as a class such as `ant-alert-error`. Throws when it has none. */
export function alertType(alert: HTMLElement): 'success' | 'info' | 'warning' | 'error' {
  const type = [...alert.classList].map((name) => /^ant-alert-(success|info|warning|error)$/.exec(name)).find(Boolean)
  if (!type) throw new Error('The element is not an alert of a known type')
  return type[1] as 'success' | 'info' | 'warning' | 'error'
}

/** The description of `alert`, the text under its title, or null when it shows none. */
export function alertDescription(alert: HTMLElement): HTMLElement | null {
  return alert.querySelector<HTMLElement>('.ant-alert-description')
}

/** The tag that holds `element`, or null when it is not inside a tag. */
export function tagOf(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>('.ant-tag')
}

/** The typography box that holds `element`, such as a paragraph or a text that Ant Design lays out. Throws when there is none. */
export function typographyOf(element: HTMLElement): HTMLElement {
  const typography = element.closest<HTMLElement>('.ant-typography')
  if (!typography) throw new Error('The element is not inside a typography box')
  return typography
}

/** Whether the typography box of `element` clamps its text to several lines with an ellipsis. */
export function isMultilineEllipsis(element: HTMLElement): boolean {
  return typographyOf(element).classList.contains('ant-typography-ellipsis-multiple-line')
}

/** The avatar that holds `element`, such as the user's picture in a menu. Throws when `element` is not in one. */
export function avatarOf(element: HTMLElement): HTMLElement {
  const avatar = element.closest<HTMLElement>('.ant-avatar')
  if (!avatar) throw new Error('The element is not inside an avatar')
  return avatar
}

/** The value after `prefix` in the class of `element` that starts with it. Throws when no class does. */
function classValue(element: HTMLElement, prefix: string): string {
  const name = [...element.classList].find((className) => className.startsWith(prefix))
  if (!name) throw new Error(`The element has no class that starts with ${prefix}`)
  return name.slice(prefix.length)
}

/** The look of an Ant Design button: solid, outlined, text, dashed, filled or link. Throws when it has none. */
export function buttonVariant(button: HTMLElement): 'solid' | 'outlined' | 'text' | 'dashed' | 'filled' | 'link' {
  return classValue(button, 'ant-btn-variant-') as 'solid' | 'outlined' | 'text' | 'dashed' | 'filled' | 'link'
}

/** The colour of an Ant Design button, such as `default`, `primary` or `danger`. Throws when it has none. */
export function buttonColor(button: HTMLElement): string {
  return classValue(button, 'ant-btn-color-')
}

/** Whether the button that holds `element` fills its row, which Ant Design marks as a block button. */
export function isBlockButton(element: HTMLElement): boolean {
  return element.closest('button')?.classList.contains('ant-btn-block') ?? false
}

/** The compact group that joins the buttons around `element` into one shape. Throws when `element` is not in one. */
export function compactGroupOf(element: HTMLElement): HTMLElement {
  const group = element.closest<HTMLElement>('.ant-space-compact')
  if (!group) throw new Error('The element is not inside a compact group')
  return group
}

/** Whether a menu entry is drawn as a danger entry, in dropdown and in plain menus. */
export function isDangerItem(item: HTMLElement): boolean {
  return item.classList.contains('ant-dropdown-menu-item-danger') || item.classList.contains('ant-menu-item-danger')
}

/** Whether a menu entry is drawn as the selected entry, in dropdown and in plain menus. */
export function isSelectedItem(item: HTMLElement): boolean {
  return item.classList.contains('ant-dropdown-menu-item-selected') || item.classList.contains('ant-menu-item-selected')
}

/** Whether a flex lays its children out in a column. */
export function isVerticalFlex(element: HTMLElement): boolean {
  return element.classList.contains('ant-flex-vertical')
}

/** Whether a flex lines its children up at the start, which Ant Design marks with a class on the flex. */
export function isStartAlignedFlex(element: Element): boolean {
  return element.classList.contains('ant-flex-align-flex-start')
}

/** Whether a flex lets its children wrap onto more lines. */
export function flexWraps(element: HTMLElement): boolean {
  return element.classList.contains('ant-flex-wrap-wrap')
}

/** Every card in `scope`, the whole document by default. */
export function cards(scope: ParentNode = document): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>('.ant-card')]
}

/** The box of the dialog `dialog`, which holds the dialog's role and carries its width. */
export function dialogBox(dialog: HTMLElement): HTMLElement {
  const box = dialog.closest<HTMLElement>('.ant-modal')
  if (!box) throw new Error('The element is not inside a dialog')
  return box
}

/** The footer of the dialog `dialog`. Throws when the dialog has none. */
export function dialogFooter(dialog: HTMLElement): HTMLElement {
  const footer = dialogBox(dialog).querySelector<HTMLElement>('.ant-modal-footer')
  if (!footer) throw new Error('The dialog has no footer')
  return footer
}

const errorStatus = /^ant-[a-z-]+-status-error$/

/** Whether `input`, or the affix or number wrapper around it, is drawn in the error status. */
export function hasErrorStatus(input: HTMLElement): boolean {
  const wrapper = input.closest('.ant-input-affix-wrapper, .ant-input-number-affix-wrapper')
  return [input, wrapper].some((element) => [...(element?.classList ?? [])].some((name) => errorStatus.test(name)))
}

/**
 * The root of the input `control`: the one box Ant Design draws around it, which fills or keeps the width of its field.
 * A plain text box has no such box, so the control is its own root.
 */
export function inputRoot(control: HTMLElement): HTMLElement {
  return (
    control.closest<HTMLElement>(
      '.ant-select, .ant-input-number, .ant-picker, .ant-checkbox-wrapper, .ant-radio-group, .ant-switch, .ant-upload-wrapper',
    ) ?? control
  )
}

/** The drawn box of the checkbox or radio `input`, which carries the border colour of the choice. Throws when it has none. */
export function choiceBox(input: HTMLElement): HTMLElement {
  const box = input.closest<HTMLElement>('.ant-checkbox, .ant-radio')
  if (!box) throw new Error('The element is not inside a checkbox or a radio')
  return box
}

/** Whether the form `form` lays its labels above its inputs, which Ant Design marks as a vertical form. */
export function isVerticalForm(form: HTMLElement): boolean {
  return form.classList.contains('ant-form-vertical')
}

/** Whether the form item that holds `element` is validating, which Ant Design marks with a class on the item. */
export function isFieldValidating(element: HTMLElement): boolean {
  return formItem(element).classList.contains('ant-form-item-is-validating')
}

/** The spinning icon that the form item of `element` shows while it validates, or null when it shows none. */
export function validatingIcon(element: HTMLElement): HTMLElement | null {
  return formItem(element).querySelector<HTMLElement>('.ant-form-item-feedback-icon-validating .anticon-loading')
}

/** Whether `element`, a layout, has a sider beside its content, which Ant Design marks on the layout. */
export function isSiderLayout(element: HTMLElement): boolean {
  return element.classList.contains('ant-layout-has-sider')
}

/** The time columns of the open time panel: hours, minutes and, when shown, seconds. */
export function timePanelColumns(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.ant-picker-time-panel-column')]
}

/** The arrow of a pagination that moves to the previous or the next page. Throws when the pager has none. */
export function paginationArrow(scope: ParentNode, which: 'prev' | 'next'): HTMLElement {
  const arrow = scope.querySelector<HTMLElement>(`.ant-pagination-${which}`)
  if (!arrow) throw new Error(`The pagination has no ${which} arrow`)
  return arrow
}

/** The pager of the pagination in `scope`, or null when there is none. */
export function pager(scope: ParentNode = document): HTMLElement | null {
  return scope.querySelector<HTMLElement>('.ant-pagination')
}

/** The wrapper that Ant Design draws around a table in `scope`. Throws when there is none. */
export function tableWrapper(scope: ParentNode = document): HTMLElement {
  const wrapper = scope.querySelector<HTMLElement>('.ant-table-wrapper')
  if (!wrapper) throw new Error('There is no table wrapper')
  return wrapper
}

/** The region of a table that scrolls sideways, or null when the table does not scroll. */
export function tableScroller(scope: ParentNode = document): HTMLElement | null {
  return scope.querySelector<HTMLElement>('.ant-table-content')
}

/** The empty state in `scope`, which shows its text and picture, or null when there is none. */
export function emptyState(scope: ParentNode = document): HTMLElement | null {
  return scope.querySelector<HTMLElement>('.ant-empty')
}

/** The picture of the empty state in `scope`, or null when the empty state shows none. */
export function emptyImage(scope: ParentNode = document): HTMLElement | null {
  return scope.querySelector<HTMLElement>('.ant-empty-image')
}

/** The search input that holds `searchbox`, the box that Ant Design sizes for a search field. Throws when there is none. */
export function searchRoot(searchbox: HTMLElement): HTMLElement {
  const root = searchbox.closest<HTMLElement>('.ant-input-search')
  if (!root) throw new Error('The search box is not inside a search input')
  return root
}

/** Every compact group in `scope`, each one a row of controls joined into one shape. */
export function compactGroups(scope: ParentNode = document): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>('.ant-space-compact')]
}

/** Whether a control is an item of a compact group, which Ant Design marks with a `-compact-item` class. */
export function isCompactItem(element: HTMLElement): boolean {
  return [...element.classList].some((name) => /^ant-[a-z-]+-compact-item$/.test(name))
}

/** Whether a control is the last item of a compact group, which Ant Design marks with a `-compact-last-item` class. */
export function isLastCompactItem(element: HTMLElement): boolean {
  return [...element.classList].some((name) => /^ant-[a-z-]+-compact-last-item$/.test(name))
}

/** Every form item in `scope`: one for each field, with its label and its messages. */
export function formItems(scope: ParentNode): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>('.ant-form-item')]
}

/** The label of the form item in `scope`, or null when the item shows no label. */
export function formItemLabel(scope: ParentNode): HTMLElement | null {
  return scope.querySelector<HTMLElement>('.ant-form-item-label')
}

/** The flex that holds `element` and lines its children up at the end. Throws when `element` is not in one. */
export function endFlexOf(element: HTMLElement): HTMLElement {
  const flex = element.closest<HTMLElement>('.ant-flex-justify-end')
  if (!flex) throw new Error('The element is not inside a flex that ends its children')
  return flex
}

/** The body of the dialog `dialog`, which holds its content and scrolls it. Throws when the dialog has no body. */
export function dialogBody(dialog: HTMLElement): HTMLElement {
  const body = dialogBox(dialog).querySelector<HTMLElement>('.ant-modal-body')
  if (!body) throw new Error('The dialog has no body')
  return body
}

/** The container of the dialog `dialog`, which holds its height limit. Throws when the dialog has no container. */
export function dialogContainer(dialog: HTMLElement): HTMLElement {
  const container = dialogBox(dialog).querySelector<HTMLElement>('.ant-modal-container')
  if (!container) throw new Error('The dialog has no container')
  return container
}

/** The wrap that Ant Design draws around the dialog `dialog`, which takes the clicks outside its box. Throws when there is none. */
export function dialogWrap(dialog: HTMLElement): HTMLElement {
  const wrap = dialogBox(dialog).closest<HTMLElement>('.ant-modal-wrap')
  if (!wrap) throw new Error('The dialog has no wrap')
  return wrap
}

/** Whether the dialog `dialog` is centred in the window, which Ant Design marks on the wrap around it. */
export function isDialogCentered(dialog: HTMLElement): boolean {
  return dialogWrap(dialog).classList.contains('ant-modal-centered')
}

/** The class names of Ant Design's form messages, which a field's rules must not restyle. */
export const formMessageClasses = /\.ant-form-item-(explain|margin-offset)/

/** The class names of Ant Design's buttons, checkboxes and radios, which a field's rules must not name. */
export const buttonAndChoiceClasses = /\.ant-(btn|checkbox|radio)/

/** The texts of the tags in `scope`, in order. */
export function tagTexts(scope: ParentNode): string[] {
  return [...scope.querySelectorAll('.ant-tag')].map((tag) => tag.textContent ?? '')
}

/** Whether the element is Ant Design's secondary text, which draws a muted `Typography.Text type="secondary"`. */
export function isSecondaryText(element: HTMLElement): boolean {
  return element.classList.contains('ant-typography-secondary')
}
