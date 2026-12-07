import { Flex } from 'antd'
import { memo } from 'react'
import { AxisButton } from '../platform/AxisButton'
import { InPlaceLink } from '../platform/InPlaceLink'
import { withStudioItem, type StudioItemPart } from '../platform/studioAddress'
import { type DesignerLayer, LayerMarkTag } from './LayerMarkViews'

/**
 * The name cell of a table of an entity's parts, a field, a validation or an index, see
 * docs/reference/entity-designer.md#fields. The name is a real link to the part's side panel, `&field=<name>`,
 * `&validation=<name>` or `&index=<name>`, with the mark of a customization layer after it. A plain click opens the panel
 * in place through `onOpen`, and a Ctrl, Meta, Shift or Alt click goes to the browser, which opens a new tab. A part with
 * no name has no address, so its cell is a subtle button that shows `unnamed`. A read-only designer turns its buttons off,
 * but the name still opens the panel. `list` is the part's list in the draft, such as `/indexes`. The cell carries
 * `data-field-name`, where the focus returns when the panel closes.
 */
export const PartNameCell = memo(function PartNameCell({
  part,
  list,
  index,
  name,
  unnamed,
  layer,
  onOpen,
}: {
  part: StudioItemPart
  list: string
  index: number
  name: string
  unnamed: string
  layer: DesignerLayer | undefined
  onOpen: (index: number) => void
}) {
  return (
    <Flex gap="small" align="center" wrap data-field-name>
      {name === '' ? (
        // `disabled={false}` keeps it on in a read-only designer, whose ConfigProvider turns off every other button.
        <AxisButton role="subtle" size="small" disabled={false} onClick={() => onOpen(index)}>
          {unnamed}
        </AxisButton>
      ) : (
        <InPlaceLink address={(current) => withStudioItem(current, { part, name })} onOpen={() => onOpen(index)}>
          {name}
        </InPlaceLink>
      )}
      {layer && <LayerMarkTag layer={layer} list={list} index={index} name={name} />}
    </Flex>
  )
})
