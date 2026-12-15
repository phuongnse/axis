/**
 * One operator or value of the expression language, as the panel of the expanded editor lists it. `name` is what the
 * list shows, `insert` is the text a click puts at the cursor, and `cursorInside` puts the cursor one character before
 * the end of it, between the brackets or quotes where a value goes. The words of an operator are the text
 * `shell.studio.expression.op.<id>`.
 */
export type OperatorGroup = 'compare' | 'logic' | 'math' | 'value'

export interface ExpressionOperator {
  id: string
  /** Proposed (#5032): group operators and literal values into Compare, Logic, Math, and Values in the panel. */
  group: OperatorGroup
  name: string
  insert: string
  example: string
  cursorInside: boolean
}

function operator(
  id: string,
  group: OperatorGroup,
  name: string,
  insert: string,
  example: string,
  cursorInside = false,
): ExpressionOperator {
  return { id, group, name, insert, example, cursorInside }
}

/**
 * The client's one list of the language's operators and values, see
 * [the expression editor](docs/reference/studio.md#expression-editor) and
 * [operators and precedence](docs/reference/expressions.md#operators-and-precedence). An infix operator inserts spaces
 * around itself, so that `amount` and `==` do not run together.
 */
export const expressionOperators: readonly ExpressionOperator[] = [
  operator('equal', 'compare', '==', ' == ', "status == 'Open'"),
  operator('not-equal', 'compare', '!=', ' != ', "status != 'Open'"),
  operator('less', 'compare', '<', ' < ', 'amount < 100'),
  operator('less-or-equal', 'compare', '<=', ' <= ', 'amount <= 100'),
  operator('greater', 'compare', '>', ' > ', 'amount > 100'),
  operator('greater-or-equal', 'compare', '>=', ' >= ', 'amount >= 100'),
  operator('is-null', 'compare', 'is null', ' is null', 'dueDate is null'),
  operator('is-not-null', 'compare', 'is not null', ' is not null', 'dueDate is not null'),
  operator('in', 'compare', 'in (…)', ' in ()', "status in ('Open', 'Waiting')", true),
  operator('and', 'logic', 'and', ' and ', "amount > 100 and status == 'Open'"),
  operator('or', 'logic', 'or', ' or ', "status == 'Open' or status == 'Waiting'"),
  operator('not', 'logic', 'not', 'not ', "not (status == 'Closed')"),
  operator('add', 'math', '+', ' + ', 'price + tax'),
  operator('subtract', 'math', '-', ' - ', 'price - discount'),
  operator('multiply', 'math', '*', ' * ', 'quantity * price'),
  operator('divide', 'math', '/', ' / ', 'total / quantity'),
  operator('true', 'value', 'true', 'true', 'urgent == true'),
  operator('false', 'value', 'false', 'false', 'urgent == false'),
  operator('null', 'value', 'null', 'null', 'dueDate == null'),
  operator('text', 'value', "'text'", "''", "'Open'", true),
  operator('date', 'value', "date('yyyy-MM-dd')", "date('')", "date('2026-01-31')", true),
]
