import { Checkbox, Flex, Select, Typography } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisActionRow, AxisButton, TitleRowActions } from '../platform/AxisButton'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { AxisField } from '../platform/AxisField'
import { StatusTag } from '../platform/StatusTag'
import { AxisFieldGroup } from '../platform/AxisFieldGroup'
import { AxisTable, type AxisColumn, RowActions } from '../platform/AxisTable'
import { EmptyState } from '../platform/EmptyState'
import { fillText } from '../platform/fillText'
import { diffPatch, setAt } from '../platform/jsonPatch'
import { SectionPart } from '../platform/SectionParts'
import { kindSingular } from '../platform/studioKinds'
import {
  createStudioResource,
  fetchStudioPolicyMatrix,
  fetchStudioResource,
  patchStudioResource,
  ServerUnreachableError,
  type StudioDiagnostic,
  type StudioMatrixCell,
  type StudioMatrixGrant,
  type StudioMatrixRole,
  type StudioMatrixTarget,
  type StudioNames,
  type StudioPolicyMatrix as PolicyMatrix,
  type StudioResourceItem,
} from '../platform/studio'
import { useStudioConnection } from '../platform/studioConnection'
import { recordPageSize } from '../platform/tableQuery'
import { useText } from '../platform/texts'
import { useTableView } from '../platform/useTableView'
import { ExpressionField } from './ExpressionField'
import { useFieldTexts } from './fieldTexts'
import { newGrant, newPolicy, ownGrantIndexes, targetActions } from './policyMatrixDraft'

type Content = Record<string, unknown>

/** The matrix objects get an id, so a panel loads its policy again when the matrix loads again. */
const matrixIds = new WeakMap<object, number>()
let matrixCount = 0

function matrixId(matrix: object): number {
  let id = matrixIds.get(matrix)
  if (id === undefined) {
    id = matrixCount++
    matrixIds.set(matrix, id)
  }
  return id
}

/** The matrix keeps no data source parameter in the address, only its view. */
const noParameters: string[] = []

/** The cell a person selected: the role's row and the target's column, by index. */
interface Selection {
  role: string
  index: number
}

/**
 * The policy matrix. Roles are rows and the matrix's targets are columns, and each cell lists the role's combined
 * actions there. Selecting a cell opens its grants under the table: the policy, the actions, the record filter and
 * the fields. A shared grant is tagged Shared, and its Open policy link goes to the policy's address, which
 * `policyAddressOf` builds from the policy's id. A data source cell that lacks the root entity's `read` warns and names
 * that entity. A row that cannot be edited shows
 * why. In an editable row the cell's own grants, the ones in the role's `<Role>Access` policy, can be edited and
 * saved, which calls `onWritten` with the folder's diagnostics and, when the save created the policy, its item. The
 * table has a Filter on the Role and on every target, kept in the address as `matrix.filter`, and shows every role on
 * one page, see [the policy matrix](docs/reference/studio.md#policy-matrix).
 */
export function StudioPolicyMatrixTable({
  application,
  matrix,
  names,
  policyAddressOf,
  onWritten,
}: {
  application: string
  matrix: PolicyMatrix
  names: StudioNames | null
  policyAddressOf: (policyId: string) => string
  onWritten: (diagnostics: StudioDiagnostic[], created?: StudioResourceItem) => void
}) {
  const t = useText()
  const [selection, setSelection] = useState<Selection>()
  const [saved, setSaved] = useState(false)
  const role = matrix.roles.find((item) => item.name === selection?.role)
  const target = selection === undefined ? undefined : matrix.targets[selection.index]
  const cell = selection === undefined ? undefined : role?.cells[selection.index]

  const fields = useMemo(
    () => [
      { name: 'role', type: 'text' as const },
      ...matrix.targets.map((item) => ({ name: `${item.kind}-${item.name}`, type: 'text' as const })),
    ],
    [matrix.targets],
  )
  const { view, setView } = useTableView(fields, recordPageSize, noParameters, false, true, false, 'matrix.')

  const columns: AxisColumn<StudioMatrixRole>[] = [
    {
      key: 'role',
      kind: 'fixed',
      title: t('shell.studio.matrix.role'),
      fixed: 'left',
      render: (_, row) => <RoleHeader role={row} />,
      filter: { kind: 'text', value: (row) => row.name },
    },
    ...matrix.targets.map((item, index) => {
      const kind = kindSingular(item.kind, t)
      return {
        key: `${item.kind}-${item.name}`,
        kind: 'fixed' as const,
        title: (
          <Flex vertical>
            <span>{item.name}</span>
            <Typography.Text type="secondary">
              {item.module ? fillText(t('shell.studio.matrix.targetFrom'), { kind, module: item.module }) : kind}
            </Typography.Text>
          </Flex>
        ),
        filter: {
          kind: 'text' as const,
          title: fillText(t(item.module ? 'shell.studio.matrix.grantTargetFrom' : 'shell.studio.matrix.grantTarget'), {
            kind,
            name: item.name,
            module: item.module ?? '',
          }),
          value: (row: StudioMatrixRole) => row.cells[index]?.actions.join(', ') || null,
        },
        render: (_: unknown, row: StudioMatrixRole) => (
          <MatrixCell
            role={row}
            cell={row.cells[index]}
            selected={selection?.role === row.name && selection.index === index}
            onSelect={() => {
              setSaved(false)
              setSelection({ role: row.name, index })
            }}
          />
        ),
      }
    }),
  ]

  return (
    <Flex vertical gap="middle" data-testid="studio-matrix">
      <AxisTable<StudioMatrixRole>
        rowKey={(row) => row.id}
        dataSource={matrix.roles}
        columns={columns}
        view={{ query: view, onChange: setView, paging: false }}
        emptyText={t('shell.table.empty')}
      />
      {role && target && cell && (
        <GrantPanel
          key={`${role.name}/${selection?.index}/${matrixId(matrix)}`}
          application={application}
          role={role}
          target={target}
          cell={cell}
          names={names}
          saved={saved}
          policyAddressOf={policyAddressOf}
          onWritten={(diagnostics, created) => {
            setSaved(true)
            onWritten(diagnostics, created)
          }}
        />
      )}
    </Flex>
  )
}

function RoleHeader({ role }: { role: StudioMatrixRole }) {
  const t = useText()
  const reasonKey = `shell.studio.matrix.reason.${role.readOnlyReason}`
  const reasonText = t(reasonKey) === reasonKey ? (role.readOnlyReason ?? '') : t(reasonKey)
  return (
    <Flex vertical align="flex-start">
      <Flex gap="small" align="center" wrap>
        {role.name}
        {!role.editable && (
          <StatusTag tone="muted" data-testid={`studio-matrix-readonly-tag-${role.name}`}>
            {t('shell.studio.matrix.readOnly')}
          </StatusTag>
        )}
      </Flex>
      {!role.editable && role.readOnlyReason !== null && (
        <Typography.Text type="secondary" data-testid={`studio-matrix-readonly-${role.name}`}>
          {fillText(reasonText, { policy: role.accessPolicy.name })}
        </Typography.Text>
      )}
    </Flex>
  )
}

function MatrixCell({
  role,
  cell,
  selected,
  onSelect,
}: {
  role: StudioMatrixRole
  cell: StudioMatrixCell
  selected: boolean
  onSelect: () => void
}) {
  const t = useText()
  return (
    // A selected cell is marked as a menu marks its chosen item, through `selected`, see
    // docs/reference/actions-and-controls.md#buttons.
    <AxisButton
      role="subtle"
      size="small"
      selected={selected}
      data-testid={`studio-matrix-cell-${role.name}-${cell.kind}-${cell.target}`}
      style={{ height: 'auto', minWidth: 32 }}
      onClick={onSelect}
    >
      <Flex wrap gap={4} align="center">
        {cell.actions.map((action) => (
          <StatusTag key={action} tone="neutral">
            {action}
          </StatusTag>
        ))}
        {cell.missingEntityRead !== null && (
          <StatusTag tone="attention" data-testid="studio-matrix-missing-read">
            {fillText(t('shell.studio.matrix.missingEntityRead'), { entity: cell.missingEntityRead })}
          </StatusTag>
        )}
      </Flex>
    </AxisButton>
  )
}

function GrantPanel({
  application,
  role,
  target,
  cell,
  names,
  saved,
  policyAddressOf,
  onWritten,
}: {
  application: string
  role: StudioMatrixRole
  target: StudioMatrixTarget
  cell: StudioMatrixCell
  names: StudioNames | null
  saved: boolean
  policyAddressOf: (policyId: string) => string
  onWritten: (diagnostics: StudioDiagnostic[], created?: StudioResourceItem) => void
}) {
  const t = useText()
  const readOnlyGrants = role.editable ? cell.grants.filter((grant) => grant.shared) : cell.grants
  return (
    <SectionPart
      testId="studio-matrix-grants"
      heading={{ title: fillText(t('shell.studio.matrix.grants'), { role: role.name, target: target.name }) }}
    >
      {(actionSlot) => (
        <>
          {!role.editable && cell.grants.length === 0 && <EmptyState text={t('shell.studio.matrix.noGrants')} />}
          <Flex vertical gap="small">
            {readOnlyGrants.map((grant) => (
              <ReadOnlyGrant key={`${grant.policyId}/${grant.index}`} grant={grant} policyAddressOf={policyAddressOf} />
            ))}
            {role.editable && (
              <OwnGrants
                application={application}
                role={role}
                target={target}
                names={names}
                saved={saved}
                othersShown={readOnlyGrants.length > 0}
                actionSlot={actionSlot}
                onWritten={onWritten}
              />
            )}
          </Flex>
        </>
      )}
    </SectionPart>
  )
}

function ReadOnlyGrant({
  grant,
  policyAddressOf,
}: {
  grant: StudioMatrixGrant
  policyAddressOf: (policyId: string) => string
}) {
  const t = useText()
  return (
    <Flex vertical gap={4} data-testid="studio-matrix-grant">
      <Flex gap="small" align="center" wrap>
        <strong>{grant.policy}</strong>
        {grant.actions.map((action) => (
          <StatusTag key={action} tone="neutral">
            {action}
          </StatusTag>
        ))}
        {grant.shared && <StatusTag tone="neutral">{t('shell.studio.matrix.shared')}</StatusTag>}
        {grant.module !== null && <StatusTag tone="neutral">{grant.module}</StatusTag>}
        {grant.shared && grant.module === null && (
          <Link to={policyAddressOf(grant.policyId)}>{t('shell.studio.matrix.openPolicy')}</Link>
        )}
      </Flex>
      <div>
        {grant.filter === null || grant.filter === '' ? (
          <Typography.Text type="secondary">{t('shell.studio.matrix.noFilter')}</Typography.Text>
        ) : (
          <Typography.Text code>{grant.filter}</Typography.Text>
        )}
      </div>
      <Flex gap={4} wrap align="center">
        {grant.fields === null || grant.fields.length === 0 ? (
          <Typography.Text type="secondary">{t('shell.studio.matrix.allFields')}</Typography.Text>
        ) : (
          grant.fields.map((field) => (
            <StatusTag key={field} tone="neutral">
              {field}
            </StatusTag>
          ))
        )}
      </Flex>
    </Flex>
  )
}

/** The `<Role>Access` policy as it was read, and the version a save must send. `version` is null for a policy to create. */
interface LoadedPolicy {
  id: string | null
  content: Content
  version: string | null
}

type PolicyState = { loaded: LoadedPolicy; draft: Content } | 'failed' | undefined

function freshPolicy(role: StudioMatrixRole): PolicyState {
  const content = newPolicy(role)
  return { loaded: { id: null, content, version: null }, draft: content }
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

/**
 * The editable grants of one role on one target. They are the grants of the role's own `<Role>Access` policy that name
 * the target, taken from the policy file itself so that every index fits the file that a save patches. A save sends
 * one patch with the version the policy was loaded at, or creates the policy when the role has none. Save is on while
 * a grant has no ticked action. A click then shows what to fix under that grant's actions, focuses its first box and
 * sends nothing, see docs/reference/actions-and-controls.md#fields. A save that succeeds and Reload clear that check.
 * Add grant is drawn in the panel's title row through `actionSlot`, as a secondary button, see docs/reference/shell.md#layout.
 * It says the role has no own grant only when the cell shows no grant at all, see docs/reference/studio.md#policy-matrix.
 */
function OwnGrants({
  application,
  role,
  target,
  names,
  saved,
  othersShown,
  actionSlot,
  onWritten,
}: {
  application: string
  role: StudioMatrixRole
  target: StudioMatrixTarget
  names: StudioNames | null
  saved: boolean
  othersShown: boolean
  /** The title row's slot of the grants panel, where Add grant is drawn as a secondary button. */
  actionSlot: HTMLElement | null
  onWritten: (diagnostics: StudioDiagnostic[], created?: StudioResourceItem) => void
}) {
  const t = useText()
  const { field: fieldText, group: groupText } = useFieldTexts('policy')
  const { generation, reconnecting, lost } = useStudioConnection()
  const accessId = role.accessPolicy.id
  const [state, setState] = useState<PolicyState>(() => (accessId === null ? freshPolicy(role) : undefined))
  const [reloads, setReloads] = useState(0)
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [failed, setFailed] = useState(false)
  const [checked, setChecked] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const requiredId = useId()

  useEffect(() => {
    if (accessId === null) {
      return
    }
    const controller = new AbortController()
    fetchStudioResource(application, accessId, controller.signal).then(
      (resource) =>
        setState({
          loaded: { id: resource.id, content: resource.content, version: resource.version },
          draft: resource.content,
        }),
      (error: unknown) => {
        if (controller.signal.aborted) {
          return
        }
        if (error instanceof ServerUnreachableError) {
          lost()
          return
        }
        console.warn(`Loading the policy '${accessId}' failed`, error)
        setState('failed')
      },
    )
    return () => controller.abort()
  }, [application, accessId, generation, reloads, lost])

  const fields = useMemo(
    () => names?.entities.find((entity) => entity.name.toLowerCase() === target.name.toLowerCase())?.fields ?? [],
    [names, target.name],
  )

  if (state === 'failed') {
    return (
      <AxisAlert
        kind="error"
        message={fillText(t('shell.studio.matrix.policyLoadFailed'), { policy: role.accessPolicy.name })}
      />
    )
  }
  if (state === undefined) {
    return (
      <Typography.Text type="secondary" data-testid="studio-matrix-own-grants-loading">
        {t('shell.studio.matrix.grantsLoading')}
      </Typography.Text>
    )
  }
  const { loaded, draft } = state
  const grants: unknown[] = Array.isArray(draft.grants) ? draft.grants : []
  const own = ownGrantIndexes(grants, target)
  const patch = diffPatch(loaded.content, draft)
  const changed = patch.length > 0
  const incomplete = own.some((index) => stringsOf((grants[index] as Content).actions).length === 0)

  function edit(pointer: string, value: unknown) {
    setState({ loaded, draft: setAt(draft, pointer, value) as Content })
  }

  const accepted = targetActions(target.kind)

  function setActions(index: number, ticked: string[]) {
    const kept = stringsOf((grants[index] as Content).actions).filter((action) => !accepted.includes(action))
    edit(`/grants/${index}/actions`, [...accepted.filter((action) => ticked.includes(action)), ...kept])
  }

  function reload() {
    setConflict(false)
    setFailed(false)
    setChecked(false)
    if (accessId === null) {
      setState(freshPolicy(role))
    } else {
      setState(undefined)
      setReloads((value) => value + 1)
    }
  }

  /** A click on Save: a grant with no ticked action shows its message and takes the focus, and nothing is sent. */
  function check() {
    if (!incomplete) {
      void save()
      return
    }
    setChecked(true)
    const position = own.findIndex((index) => stringsOf((grants[index] as Content).actions).length === 0)
    rootRef.current
      ?.querySelectorAll('[data-testid="studio-matrix-own-grant"]')
      [position]?.querySelector<HTMLInputElement>('[data-testid="studio-matrix-actions"] input')
      ?.focus()
  }

  async function save() {
    setSaving(true)
    setFailed(false)
    try {
      if (loaded.version === null) {
        const result = await createStudioResource(application, draft)
        if (result.status === 'conflict') {
          setConflict(true)
          return
        }
        if (result.status === 'invalid') {
          setFailed(true)
          return
        }
        setState({ loaded: { id: result.item.id, content: draft, version: result.item.version }, draft })
        setChecked(false)
        onWritten(result.diagnostics, result.item)
        return
      }
      const result = await patchStudioResource(application, loaded.id!, loaded.version, patch)
      if (result.status === 'conflict') {
        setConflict(true)
        return
      }
      setState({ loaded: { id: loaded.id, content: draft, version: result.version }, draft })
      setChecked(false)
      onWritten(result.diagnostics)
    } catch (error) {
      if (error instanceof ServerUnreachableError) {
        lost()
      } else {
        console.warn(`Saving the policy '${role.accessPolicy.name}' failed`, error)
        setFailed(true)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <Flex vertical gap="small" ref={rootRef} data-testid="studio-matrix-own-grants">
      {own.length === 0 && !othersShown && <EmptyState text={t('shell.studio.matrix.noGrants')} />}
      {own.map((index) => {
        const grant = grants[index] as Content
        const actions = stringsOf(grant.actions)
        const unaccepted = actions.filter((action) => !accepted.includes(action))
        const filterPath = `/grants/${index}/filter`
        const filter = typeof grant.filter === 'string' ? grant.filter : ''
        const missing = checked && stringsOf(grant.actions).length === 0
        const missingId = `${requiredId}-${index}`
        return (
          <Flex key={index} vertical gap={4} data-testid="studio-matrix-own-grant">
            <Flex gap="small" align="center" wrap>
              <strong>{role.accessPolicy.name}</strong>
              {typeof grant.name === 'string' && (
                <Typography.Text code data-testid="studio-matrix-grant-name">
                  {grant.name}
                </Typography.Text>
              )}
              <RowActions
                actions={[
                  {
                    key: 'remove',
                    labelKey: 'shell.studio.matrix.removeGrant',
                    meaning: 'remove',
                    disabled: grants.length === 1,
                    onClick: () => edit(`/grants/${index}`, undefined),
                  },
                ]}
              />
            </Flex>
            {/* The actions are one group with its help, see docs/reference/actions-and-controls.md#fields. */}
            <AxisFieldGroup {...groupText('grants.actions')}>
              <Flex gap="small" align="center" wrap>
                <Checkbox.Group
                  data-testid="studio-matrix-actions"
                  aria-describedby={missing ? missingId : undefined}
                  options={accepted}
                  value={actions.filter((action) => accepted.includes(action))}
                  onChange={(ticked) => setActions(index, ticked)}
                />
                {unaccepted.map((action) => (
                  <StatusTag key={action} tone="attention">
                    {fillText(t('shell.studio.matrix.unacceptedAction'), { action })}
                  </StatusTag>
                ))}
              </Flex>
              {missing && (
                <Typography.Text type="danger" id={missingId} data-testid="studio-matrix-actions-required">
                  {t('shell.studio.matrix.actionsRequired')}
                </Typography.Text>
              )}
            </AxisFieldGroup>
            {target.kind === 'entity' && (
              <>
                <AxisField {...fieldText('grants.filter')}>
                  <ExpressionField
                    check={{ application, resourceId: String(draft.id), kind: 'policy', draft: () => draft, names }}
                    pointer={filterPath}
                    name={fieldText('grants.filter').label}
                    value={filter}
                    required={false}
                    onChange={(path, next) => edit(path, next)}
                  />
                </AxisField>
                <AxisField {...fieldText('grants.fields')}>
                  <Select
                    mode="multiple"
                    virtual={false}
                    value={stringsOf(grant.fields)}
                    options={fields.map((field) => ({ value: field.name, label: field.name }))}
                    onChange={(next: string[]) => edit(`/grants/${index}/fields`, next.length === 0 ? undefined : next)}
                  />
                </AxisField>
              </>
            )}
          </Flex>
        )
      })}
      {/* Add grant is a secondary button on the grants panel's title row, see docs/reference/shell.md#layout. */}
      {actionSlot &&
        createPortal(
          // The row wraps the button where the portal is made, as context follows the React tree (see ObjectListTable).
          <TitleRowActions>
            <AxisButton role="secondary" onClick={() => edit('/grants', [...grants, newGrant(target, grants)])}>
              {t('shell.studio.matrix.addGrant')}
            </AxisButton>
          </TitleRowActions>,
          actionSlot,
        )}
      <AxisActionRow>
        <AxisButton role="finish" disabled={!changed || saving || reconnecting} onClick={check}>
          {t('shell.studio.matrix.save')}
        </AxisButton>
      </AxisActionRow>
      {saved && !changed && (
        <AxisAlert data-testid="studio-matrix-saved" kind="success" message={t('shell.studio.matrix.saved')} />
      )}
      {conflict && (
        <AxisAlert
          data-testid="studio-matrix-conflict"
          kind="warning"
          message={t('shell.studio.matrix.conflict')}
          action={
            <AxisButton role="secondary" onClick={reload}>
              {t('shell.studio.matrix.reload')}
            </AxisButton>
          }
        />
      )}
      {failed && (
        <AxisAlert data-testid="studio-matrix-invalid" kind="error" message={t('shell.studio.matrix.invalid')} />
      )}
    </Flex>
  )
}

/**
 * Loads the application's policy matrix and shows it. It loads again after a save, a text write, a delete and a
 * reconnect, because any change to the folder can change the matrix. It shows nothing until the matrix loads.
 */
export function StudioPolicyMatrix({
  application,
  folderRevision,
  names,
  policyAddressOf,
  onWritten,
}: {
  application: string
  folderRevision: number
  names: StudioNames | null
  policyAddressOf: (policyId: string) => string
  onWritten: (diagnostics: StudioDiagnostic[], created?: StudioResourceItem) => void
}) {
  const t = useText()
  const { generation, lost } = useStudioConnection()
  const [state, setState] = useState<{ application: string; matrix: PolicyMatrix | null }>()

  useEffect(() => {
    const controller = new AbortController()
    fetchStudioPolicyMatrix(application, controller.signal).then(
      (matrix) => setState({ application, matrix }),
      (error: unknown) => {
        if (controller.signal.aborted) {
          return
        }
        if (error instanceof ServerUnreachableError) {
          lost()
          return
        }
        console.warn(`Loading the Studio policy matrix of '${application}' failed`, error)
        setState({ application, matrix: null })
      },
    )
    return () => controller.abort()
  }, [application, generation, folderRevision, lost])

  if (state?.application !== application) {
    return null
  }
  if (state.matrix === null) {
    return (
      <AxisAlert data-testid="studio-matrix-load-error" kind="error" message={t('shell.studio.matrix.loadFailed')} />
    )
  }
  return (
    <StudioPolicyMatrixTable
      application={application}
      matrix={state.matrix}
      names={names}
      policyAddressOf={policyAddressOf}
      onWritten={onWritten}
    />
  )
}
