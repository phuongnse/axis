import { expect, test } from '../test'
import { chooseDepartment } from '../department-budgets'
import { fieldLabel } from '../fields'
import { applicationText } from '../picker-labels'
import { appPath } from '../purchase-requests'
import { chooseRowAction } from '../rows'
import { departmentBudgets } from '../server-settings'
import { useSession } from '../sessions'
import { text } from '../texts'

// The purchase request sample declares the department-budgets module and maps its approver slot to
// department-manager. The budget's department is an organization department, which the manager reads as the
// member of the organization module, so the lookup lists all three departments. A manager creates a budget on
// the module's Budgets page and submits it. The budget contract refuses a decision by its creator, so a second
// manager decides the task. An employee, who does not hold the role, is refused.
const budgetsPath = '/purchasing/department-budgets/budgets'
const tasksPath = `${appPath}/tasks?pageSize=100`

interface TaskItem {
  id: string
  subject: { id: string }
}

test('a manager creates and submits a budget of the module, a second manager approves it and an employee is refused', async ({ page }) => {
  const name = `Budget ${Date.now()}-${test.info().retry}`
  // The module's own labels, which the module's text resource holds.
  const newLabel = await applicationText(departmentBudgets, 'department-budgets.actions.new')
  const nameLabel = await applicationText(departmentBudgets, 'department-budgets.budget.name')

  await useSession(page, 'manager')
  await page.goto('/purchasing/purchaserequests')
  await page.getByRole('menuitem', { name: 'Budgets', exact: true }).click()
  await expect(page).toHaveURL(/\/purchasing\/department-budgets\/budgets$/)

  await page.getByRole('button', { name: newLabel, exact: true }).click()
  await page.getByRole('textbox', { name: nameLabel, exact: true }).fill(name)
  await page.getByLabel(fieldLabel('Year')).fill('2027')
  await page.getByLabel(fieldLabel('Amount')).fill('1500.00')
  await chooseDepartment(page, 'Engineering')
  await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()

  await expect(page).toHaveURL(/\/purchasing\/department-budgets\/budgets$/)
  const row = page.getByRole('row', { name: new RegExp(name) })
  await expect(row).toBeVisible()
  const budgetId = await row.getAttribute('data-row-key')
  expect(budgetId).toBeTruthy()

  // The page must not change before the start has answered, or the browser drops the request.
  const started = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith('/processes/department-budgets/BudgetApproval/instances'),
  )
  await chooseRowAction(row, 'Submit for approval')
  expect((await started).status()).toBe(201)

  await useSession(page, 'manager-2')

  // The worker creates the task some time after the start.
  const taskRow = page.getByRole('row', { name: new RegExp(name) })
  await expect(async () => {
    await page.goto('/purchasing/mytasks?pageSize=100')
    await expect(taskRow).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 30_000 })
  let taskId = ''
  await expect(async () => {
    const response = await page.request.get(tasksPath)
    expect(response.status()).toBe(200)
    const task = ((await response.json()) as { items: TaskItem[] }).items.find((item) => item.subject.id === budgetId)
    expect(task).toBeDefined()
    taskId = task!.id
  }).toPass({ timeout: 30_000 })

  await taskRow.getByRole('link', { name: 'Review the budget', exact: true }).click()
  await expect(page.getByRole('textbox', { name: nameLabel, exact: true })).toHaveValue(name)
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(page).toHaveURL(/\/purchasing\/mytasks$/)

  // The worker marks the budget approved some time after the decision.
  await expect(async () => {
    await page.goto(budgetsPath)
    await expect(page.getByRole('row', { name: new RegExp(`${name}.*approved`, 'i') })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 30_000 })

  await useSession(page, 'employee')
  await page.goto('/purchasing/mytasks')
  await expect(page.getByRole('menuitem', { name: 'My tasks', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Budgets', exact: true })).toHaveCount(0)

  await page.goto(budgetsPath)
  await expect(page.getByTestId('shell-error')).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  expect((await page.request.get('/api/sites/purchasing/pages/department-budgets/Budgets')).status()).toBe(403)

  const tasks = await page.request.get(tasksPath)
  expect(tasks.status()).toBe(200)
  expect(((await tasks.json()) as { items: TaskItem[] }).items.some((item) => item.subject.id === budgetId)).toBe(false)
  expect((await page.request.get(`${appPath}/tasks/${taskId}`)).status()).toBe(403)
})
