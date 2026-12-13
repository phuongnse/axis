import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { text } from '../test/texts'
import { EntryList } from './EntryList'
import { ReviewMark } from './ReviewMark'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'

const catalogs = [{ texts: platformEnglish, fallbackTexts: platformEnglish }]

function renderList(entries: Parameters<typeof EntryList>[0]['entries']) {
  render(
    <ThemeModeProvider initialMode="light">
      <TextProvider catalogs={catalogs} development={false}>
        <EntryList data-testid="entries" entries={entries} />
      </TextProvider>
    </ThemeModeProvider>,
  )
  return screen.getByTestId('entries')
}

describe('EntryList', () => {
  it('draws each entry as a bullet of the shared list style', () => {
    const list = renderList([{ text: 'First.' }, { text: 'Second.' }])

    expect(list.tagName).toBe('UL')
    expect(list).toHaveStyle({ listStyleType: 'disc' })
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['First.', 'Second.'])
  })

  it('draws an entry with only its text and no extra space', () => {
    renderList([{ text: 'Only the text.' }])

    expect(screen.getByRole('listitem').textContent).toBe('Only the text.')
  })

  it('reads the lead, the text, the reason and the end on one line, with no line break', () => {
    const link = <a href="#finding">Open the file</a>
    renderList([
      {
        lead: <ReviewMark kind="notMet" />,
        text: 'Keep the name.',
        reason: 'The draft renames it.',
        end: link,
      },
    ])

    const item = screen.getByRole('listitem')
    expect(item).toHaveTextContent(
      `${text('shell.studio.aiRequest.outcome.notMet')}: Keep the name. The draft renames it. Open the file`,
    )
    expect(item.querySelector('br')).toBeNull()
    expect(within(item).getByRole('link', { name: 'Open the file' })).toBe(item.lastElementChild)
  })

  it('keeps the reason in the same list item as the text', () => {
    renderList([{ text: 'Use a reference', reason: 'It keeps one supplier name.' }])

    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(1)
    expect(items[0]).toHaveTextContent('Use a reference It keeps one supplier name.')
  })
})
