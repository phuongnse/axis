# Child collections in storage

This page says how a `child-collection` field and a computed field are stored. The physical names,
the column types and the schema planning are in [entity tables and schema planning](entity-tables.md),
and the database roles are in [storage](storage.md).

## Child tables and computed columns

A child entity has a table of its own whose rows belong to one owner record, and a computed field
is an ordinary column that Axis writes. How activation creates and checks child tables is in
[schema planning](entity-tables.md#schema-planning).

- **Child table.** The entity that a `child-collection` field names has a table with the usual
  names. Besides `id` (`uuid`) and its field columns, it has two system columns:

  | Column     | Type               | Meaning                                                                                                                              |
  | ---------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
  | `owner_id` | `uuid NOT NULL`    | The owner record's `id`. A foreign key to the owner table's `id` with `ON DELETE CASCADE`, named `fk_` + table + `_` + hash as usual |
  | `position` | `integer NOT NULL` | The row's order in the collection, the zero-based index in the array                                                                 |

  Rows are deleted with their owner.

- **No version.** A child table has no `version` column. Its rows live under the owner's version,
  so a write to the rows increments the owner's `version`.
- **Computed column.** A computed field is an ordinary column of its type. It is never `NOT NULL`,
  because a computed field cannot be `required`. It is written in the same transaction as the
  record, and for a child row before the owner's computed fields.
- **Existing rows.** A computed field added to a table that has rows is computed for those rows, as
  [recomputing computed fields](migrations.md#recomputing-computed-fields) says. When few rows are
  affected, activation recomputes them in its own transaction. When more rows are affected than the
  inline limit allows, activation marks the field pending and touches no row, and the worker
  recomputes the rows in batches, while reads answer as [while pending](migrations.md#while-pending)
  says. A row whose expression fails gets `NULL` and an error row, and the recompute goes on.
