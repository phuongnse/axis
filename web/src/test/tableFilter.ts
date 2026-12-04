import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { chooseOption } from './antd'

/** The filter builder's dialog. */
export const dialog = () => screen.getByRole('dialog')

export const clickInDialog = (name: string, index = 0) =>
  userEvent.click(within(dialog()).getAllByRole('button', { name })[index])

/** Picks `title` in the `index`th picker named `name` of the filter dialog. */
export async function pick(name: string, index: number, title: string) {
  await userEvent.click(within(dialog()).getAllByRole('combobox', { name })[index])
  await chooseOption(title)
}
