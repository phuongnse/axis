import { useState, type ReactNode } from 'react'
import {
  commandActions,
  partCommands,
  sendCommand,
  type CommandTarget,
  type InstanceCommand,
  type PartCommand,
} from './inspection'
import type { AxisAction } from './menuActions'
import { ReasonDialog } from './ReasonDialog'
import { useText } from './texts'

interface OpenCommand {
  command: InstanceCommand
  labelKey: string
  target?: CommandTarget
}

/**
 * The operator commands of an instance page, each with a reason, see docs/reference/process-inspector-widget.md#commands:
 * the instance's own, Cancel instance and Retry, and, proposed (#4408, D155), those of one part, Cancel branch, Cancel
 * pass and Cancel task. `start` opens `dialog`, the shared reason dialog titled with the command's name, which posts to
 * `{instancesPath}/{id}/{command}`, or `{instancesPath}/{id}/{kind}/{partId}/{command}` for a part. On success the page
 * reads the instance again. `partActions` gives a part's row actions, one for each command its `commands` lists.
 * `warning` adds what the dialog says before the reason, such as Retry's warning.
 */
export function useInstanceCommands(
  instanceId: string,
  instancesPath: string,
  onChanged: () => void,
  warning?: (command: InstanceCommand) => ReactNode,
): {
  start: (command: InstanceCommand, labelKey: string, target?: CommandTarget) => void
  partActions: (
    target: CommandTarget,
    commands: readonly string[],
    labelKey: (command: PartCommand) => string,
  ) => AxisAction[]
  dialog: ReactNode
} {
  const t = useText()
  const [open, setOpen] = useState<OpenCommand>()
  const start = (command: InstanceCommand, labelKey: string, target?: CommandTarget) =>
    setOpen({ command, labelKey, target })
  const partActions = (
    target: CommandTarget,
    commands: readonly string[],
    labelKey: (command: PartCommand) => string,
  ) =>
    commandActions(
      partCommands,
      commands,
      (command) => ({ labelKey: labelKey(command), meaning: command }),
      (command) => start(command, labelKey(command), target),
      (command) => `inspector-${target.kind}-${command}-${target.id}`,
    )
  const dialog = open && (
    <ReasonDialog
      title={t(open.labelKey)}
      onSend={(reason) => sendCommand(instancesPath, instanceId, open.command, reason, open.target)}
      onClose={() => setOpen(undefined)}
      onChanged={onChanged}
    >
      {open.target === undefined && warning?.(open.command)}
    </ReasonDialog>
  )
  return { start, partActions, dialog }
}
