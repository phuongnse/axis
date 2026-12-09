import { useState, type ReactNode } from 'react'
import { partActions, sendCommand, type CommandTarget, type PartCommand } from './inspection'
import type { AxisAction } from './menuActions'
import { ReasonDialog } from './ReasonDialog'
import { useText } from './texts'

interface OpenCommand {
  target: CommandTarget
  command: PartCommand
  labelKey: string
}

/**
 * Proposed (#4408, D155): the commands on one part of an instance, a path a block started or a task of a group, see
 * docs/reference/process-inspector-widget.md#commands. `actions` gives a part's row actions, and each opens `dialog`,
 * the shared reason dialog titled with the command's name, which posts to `{instancesPath}/{id}/{kind}/{partId}/{command}`.
 * On success the page reads the instance again, as Cancel instance does.
 */
export function usePartCommands(
  instanceId: string,
  instancesPath: string,
  onChanged: () => void,
): {
  actions: (
    target: CommandTarget,
    commands: readonly string[],
    labelKey: (command: PartCommand) => string,
  ) => AxisAction[]
  dialog: ReactNode
} {
  const t = useText()
  const [open, setOpen] = useState<OpenCommand>()
  const actions = (target: CommandTarget, commands: readonly string[], labelKey: (command: PartCommand) => string) =>
    partActions(
      target,
      commands,
      labelKey,
      (command) => setOpen({ target, command, labelKey: labelKey(command) }),
      'inspector',
    )
  const dialog = open && (
    <ReasonDialog
      title={t(open.labelKey)}
      onSend={(reason) => sendCommand(instancesPath, instanceId, open.command, reason, open.target)}
      onClose={() => setOpen(undefined)}
      onChanged={onChanged}
    />
  )
  return { actions, dialog }
}
