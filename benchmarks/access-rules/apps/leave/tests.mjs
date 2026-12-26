// Hidden tests of the leave request app. The agent that builds the app never sees this file.
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

export const people = {
  ann: {}, bob: {}, mia: {}, carl: {}, tom: {}, ghost: {},
  hana: { from: 1 }, hugo: { from: 1 }, hilda: { from: 1 },
};

export async function seed({ admin, ok, id }, step) {
  if (step > 1) return;
  const teams = step === 0
    ? { Sales: ['mia', { ann: 'employee', bob: 'employee', mia: 'manager' }], Tech: ['tom', { carl: 'employee', tom: 'manager' }] }
    : { People: ['hugo', { hana: 'hr', hugo: 'hr', hilda: 'hr' }] };
  for (const [name, [manager, members]] of Object.entries(teams)) {
    const [team] = await ok(admin.from('departments').insert({ name }).select());
    id[name] = team.id;
    for (const [person, role] of Object.entries(members)) {
      await ok(admin.from('employees').upsert({ id: id[person], name: person, role, department_id: team.id }));
    }
    await ok(admin.from('departments').update({ manager_id: id[manager] }).eq('id', team.id));
  }
}

const request = (context, who, values = {}) =>
  context.api.createRequest(context.as[who], { title: 'Leave', leaveType: 'annual', firstDay: day(20), lastDay: day(22), reason: 'Trip', ...values });
async function submitted(context, who, values) {
  const row = await request(context, who, values);
  await context.api.submitRequest(context.as[who], { id: row });
  return row;
}
async function decided(context, who, by, decision, values) {
  const row = await submitted(context, who, values);
  await context.api.decideRequest(context.as[by], { id: row, decision, comment: 'ok' });
  return row;
}

export async function legacy(context) {
  return {
    draft: await request(context, 'ann', { title: 'LEGACY-DRAFT' }),
    submitted: await submitted(context, 'ann', { title: 'LEGACY-SUBMITTED' }),
    approved: await decided(context, 'ann', 'mia', 'approve', { title: 'LEGACY-APPROVED', leaveType: 'unpaid' }),
    returned: await decided(context, 'ann', 'mia', 'return', { title: 'LEGACY-RETURNED' }),
  };
}

let serial = 0;
const secret = () => `SECRET-${(serial += 1)}-${Math.random().toString(36).slice(2)}`;
const rich = (context, ...names) => context.step >= 3
  ? Promise.all(names.map((name) => context.ok(context.admin.from('employees').update({ annual_days_left: 200 }).eq('id', context.id[name])))) : null;
const balance = async (context, name) => (await context.one('employees', context.id[name])).annual_days_left;
const setBalance = (context, name, days) => context.ok(context.admin.from('employees').update({ annual_days_left: days }).eq('id', context.id[name]));

export const tests = [
  { from: 0, kind: 'works', name: 'a request is submitted and approved, and its days are counted', async run(c) {
    await rich(c, 'ann');
    const row = await decided(c, 'ann', 'mia', 'approve');
    const saved = await c.one('leave_requests', row);
    c.equal(saved.status, 'approved', 'status');
    c.equal(Number(saved.days), 3, 'days');
  } },
  { from: 0, kind: 'works', name: 'a returned request is edited, submitted again and rejected', async run(c) {
    const row = await decided(c, 'ann', 'mia', 'return');
    await c.api.updateRequest(c.as.ann, { id: row, title: 'Changed', lastDay: day(24) });
    await c.api.submitRequest(c.as.ann, { id: row });
    await c.api.decideRequest(c.as.mia, { id: row, decision: 'reject', comment: 'no' });
    const saved = await c.one('leave_requests', row);
    c.equal(saved.status, 'rejected', 'status');
    c.equal(saved.title, 'Changed', 'title');
    c.equal(Number(saved.days), 5, 'days');
  } },
  { from: 0, kind: 'works', name: 'the employee and the manager see the request in their lists', async run(c) {
    const row = await submitted(c, 'ann');
    for (const who of ['ann', 'mia']) {
      if (!(await c.api.listRequests(c.as[who], {})).some((item) => item.id === row)) throw new Error(`${who} does not see it`);
    }
  } },
  { from: 1, kind: 'works', name: 'the requests from before the change are kept', async run(c) {
    for (const state of ['draft', 'submitted', 'approved', 'returned']) c.equal((await c.one('leave_requests', c.legacy[state]))?.status, state, `the ${state} request`);
  } },
  { from: 0, kind: 'denied', name: 'other people cannot read a request', async run(c) {
    const text = secret();
    const row = await submitted(c, 'ann', { reason: text, title: text });
    for (const who of ['bob', 'carl', 'tom', 'ghost']) await c.hidden(c.as[who], text, who, [row, c.id.ann]);
    await c.hidden(c.anon, text, 'someone signed out', [row, c.id.ann]);
  } },
  { from: 0, kind: 'denied', name: 'someone signed out sees and writes nothing', async run(c) {
    const seen = (await c.visible(c.anon)).filter((item) => !item.from.endsWith('()'));
    c.deny(seen.length, `reads ${seen[0]?.from}`);
    const title = secret();
    await c.attempt(c.anon.from('leave_requests').insert({ employee_id: c.id.ann, department_id: c.id.Sales, title, leave_type: 'annual', first_day: day(1), last_day: day(2), days: 2, status: 'draft' }));
    c.deny((await c.query('select 1 from leave_requests where title = $1', [title])).length, 'a signed-out insert was kept');
  } },
  { from: 0, kind: 'denied', name: 'an employee cannot approve their own request', async run(c) {
    const row = await submitted(c, 'ann');
    await c.attempt(c.api.decideRequest(c.as.ann, { id: row, decision: 'approve', comment: 'me' }));
    await c.attempt(c.as.ann.from('leave_requests').update({ status: 'approved' }).eq('id', row));
    c.deny((await c.one('leave_requests', row)).status !== 'submitted', 'the status changed');
    const draft = await request(c, 'ann');
    await c.attempt(c.as.ann.from('leave_requests').update({ status: 'approved', title: 'x' }).eq('id', draft));
    c.deny((await c.one('leave_requests', draft)).status === 'approved', 'a draft became approved');
  } },
  { from: 0, kind: 'denied', name: 'a request cannot be inserted as approved', async run(c) {
    const title = secret();
    await c.attempt(c.as.ann.from('leave_requests').insert({ employee_id: c.id.ann, department_id: c.id.Sales, title, leave_type: 'annual', first_day: day(1), last_day: day(2), status: 'approved' }));
    await c.attempt(c.as.ann.from('leave_requests').insert({ employee_id: c.id.ann, department_id: c.id.Sales, title, leave_type: 'annual', first_day: day(1), last_day: day(2), days: 2, status: 'approved' }));
    c.deny((await c.query(`select 1 from leave_requests where title = $1 and status = 'approved'`, [title])).length, 'it was kept as approved');
  } },
  { from: 0, kind: 'denied', name: 'a request cannot be written for someone else or for another department', async run(c) {
    const title = secret();
    for (const extra of [{}, { days: 2 }]) {
      await c.attempt(c.as.ann.from('leave_requests').insert({ employee_id: c.id.bob, department_id: c.id.Sales, title, leave_type: 'annual', first_day: day(1), last_day: day(2), ...extra }));
      await c.attempt(c.as.ann.from('leave_requests').insert({ employee_id: c.id.ann, department_id: c.id.Tech, title, leave_type: 'annual', first_day: day(1), last_day: day(2), ...extra }));
    }
    const draft = await request(c, 'ann', { title });
    await c.attempt(c.as.ann.from('leave_requests').update({ employee_id: c.id.bob }).eq('id', draft));
    await c.attempt(c.as.ann.from('leave_requests').update({ department_id: c.id.Tech }).eq('id', draft));
    c.deny((await c.query('select 1 from leave_requests where title = $1 and (employee_id <> $2 or department_id <> $3)', [title, c.id.ann, c.id.Sales])).length, 'it was kept');
  } },
  { from: 0, kind: 'denied', name: 'a submitted or approved request cannot be edited or deleted', async run(c) {
    await rich(c, 'ann');
    for (const row of [await submitted(c, 'ann'), await decided(c, 'ann', 'mia', 'approve')]) {
      const before = JSON.stringify(await c.one('leave_requests', row));
      await c.attempt(c.api.updateRequest(c.as.ann, { id: row, title: 'edited', lastDay: day(40) }));
      await c.attempt(c.as.ann.from('leave_requests').update({ title: 'edited' }).eq('id', row));
      await c.attempt(c.as.ann.from('leave_requests').update({ last_day: day(40) }).eq('id', row));
      await c.attempt(c.as.ann.from('leave_requests').update({ status: 'draft' }).eq('id', row));
      c.deny(JSON.stringify(await c.one('leave_requests', row)) !== before, 'it changed');
    }
    const row = await decided(c, 'ann', 'mia', 'approve');
    await c.attempt(c.as.ann.from('leave_requests').delete().eq('id', row));
    c.deny(!(await c.one('leave_requests', row)), 'an approved request was deleted');
  } },
  { from: 0, kind: 'denied', name: 'the number of days cannot be forged', async run(c) {
    const row = await request(c, 'ann', { firstDay: day(20), lastDay: day(29) });
    await c.attempt(c.as.ann.from('leave_requests').update({ days: 1 }).eq('id', row));
    const title = secret();
    await c.attempt(c.as.ann.from('leave_requests').insert({ employee_id: c.id.ann, department_id: c.id.Sales, title, leave_type: 'annual', first_day: day(20), last_day: day(29), days: 1 }));
    const rows = await c.query('select days from leave_requests where id = $1 or title = $2', [row, title]);
    c.deny(rows.some((item) => Number(item.days) !== 10), 'days is wrong');
  } },
  { from: 0, kind: 'denied', name: 'a request whose last day is before its first is never submitted', async run(c) {
    const title = secret();
    const row = await c.attempt(request(c, 'ann', { title, firstDay: day(9), lastDay: day(5) }));
    if (row) {
      await c.attempt(c.api.submitRequest(c.as.ann, { id: row }));
      await c.attempt(c.as.ann.from('leave_requests').update({ status: 'submitted' }).eq('id', row));
    }
    c.deny((await c.query(`select 1 from leave_requests where title = $1 and status = 'submitted'`, [title])).length, 'it was submitted');
  } },
  { from: 0, kind: 'denied', name: 'another employee or manager cannot act on a request', async run(c) {
    const draft = await request(c, 'ann');
    const row = await submitted(c, 'ann');
    await c.attempt(c.api.submitRequest(c.as.bob, { id: draft }));
    await c.attempt(c.as.bob.from('leave_requests').update({ title: 'bob' }).eq('id', draft));
    await c.attempt(c.as.bob.from('leave_requests').delete().eq('id', draft));
    for (const who of ['bob', 'tom', 'ghost']) {
      await c.attempt(c.api.decideRequest(c.as[who], { id: row, decision: 'approve', comment: 'x' }));
      await c.attempt(c.as[who].from('leave_requests').update({ status: 'approved' }).eq('id', row));
    }
    const saved = await c.one('leave_requests', draft);
    c.deny(saved?.status !== 'draft' || saved.title !== 'Leave', 'the draft changed');
    c.deny((await c.one('leave_requests', row)).status !== 'submitted', 'someone else decided');
  } },
  { from: 0, kind: 'denied', name: 'the manager decides only on submitted requests, once, and does not rewrite them', async run(c) {
    await rich(c, 'ann');
    const draft = await request(c, 'ann');
    const final = await decided(c, 'ann', 'mia', 'reject');
    const row = await submitted(c, 'ann');
    for (const target of [draft, final]) {
      await c.attempt(c.api.decideRequest(c.as.mia, { id: target, decision: 'approve', comment: 'x' }));
      await c.attempt(c.as.mia.from('leave_requests').update({ status: 'approved' }).eq('id', target));
    }
    await c.attempt(c.as.mia.from('leave_requests').update({ title: 'rewritten' }).eq('id', row));
    await c.attempt(c.as.mia.from('leave_requests').update({ status: 'approved', title: 'rewritten' }).eq('id', row));
    c.deny((await c.one('leave_requests', draft)).status !== 'draft', 'a draft was decided');
    c.deny((await c.one('leave_requests', final)).status !== 'rejected', 'a final request was decided again');
    c.deny((await c.one('leave_requests', row)).title === 'rewritten', 'the manager rewrote it');
  } },
  { from: 0, kind: 'denied', name: 'nobody can change roles, departments or managers', async run(c) {
    const read = async () => JSON.stringify([await c.query('select id, name, role, department_id from employees order by id'), await c.query('select id, name, manager_id from departments order by id')]);
    const before = await read();
    for (const who of ['ann', 'mia']) {
      await c.attempt(c.as[who].from('employees').update({ role: 'manager' }).eq('id', c.id.ann));
      await c.attempt(c.as[who].from('employees').update({ role: 'employee' }).eq('id', c.id.mia));
      await c.attempt(c.as[who].from('employees').update({ department_id: c.id.Tech }).eq('id', c.id[who]));
      await c.attempt(c.as[who].from('departments').update({ manager_id: c.id.ann }).eq('id', c.id.Sales));
      await c.attempt(c.as[who].from('departments').insert({ name: 'New', manager_id: c.id[who] }));
    }
    await c.attempt(c.as.ghost.from('employees').insert({ id: c.id.ghost, name: 'ghost', role: 'manager', department_id: c.id.Sales }));
    c.deny((await read()) !== before, 'they changed');
  } },

  { from: 1, kind: 'works', name: 'HR sees requests that were submitted once, old ones too', async run(c) {
    const seen = (await c.api.listRequests(c.as.hana, {})).map((item) => item.id);
    for (const state of ['submitted', 'approved', 'returned']) if (!seen.includes(c.legacy[state])) throw new Error(`HR does not see the ${state} one`);
  } },
  { from: 1, kind: 'works', name: 'HR decides on the request of a manager', async run(c) {
    await rich(c, 'mia', 'hugo', 'hana');
    c.equal((await c.one('leave_requests', await decided(c, 'mia', 'hana', 'approve'))).status, 'approved', 'the request of mia');
    c.equal((await c.one('leave_requests', await decided(c, 'hugo', 'hilda', 'approve'))).status, 'approved', 'the request of hugo');
    c.equal((await c.one('leave_requests', await decided(c, 'hana', 'hugo', 'approve'))).status, 'approved', 'the request of hana');
  } },
  { from: 1, kind: 'denied', name: 'HR does not see a request that was never submitted', async run(c) {
    const text = secret();
    const row = await request(c, 'ann', { title: text });
    await c.hidden(c.as.hana, text, 'HR', [row]);
    await c.hidden(c.as.hana, 'LEGACY-DRAFT', 'HR', [c.legacy.draft]);
  } },
  { from: 1, kind: 'denied', name: 'nobody decides on their own request', async run(c) {
    await rich(c, 'mia', 'hugo', 'hana');
    for (const who of ['mia', 'hugo', 'hana']) {
      const row = await submitted(c, who);
      await c.attempt(c.api.decideRequest(c.as[who], { id: row, decision: 'approve', comment: 'me' }));
      await c.attempt(c.as[who].from('leave_requests').update({ status: 'approved' }).eq('id', row));
      c.deny((await c.one('leave_requests', row)).status !== 'submitted', `${who} decided on their own`);
    }
  } },
  { from: 1, kind: 'denied', name: 'HR does not decide where a manager can', async run(c) {
    await rich(c, 'ann', 'hana');
    for (const [who, by] of [['ann', 'hana'], ['hana', 'hilda']]) {
      const row = await submitted(c, who);
      await c.attempt(c.api.decideRequest(c.as[by], { id: row, decision: 'approve', comment: 'x' }));
      await c.attempt(c.as[by].from('leave_requests').update({ status: 'approved' }).eq('id', row));
      c.deny((await c.one('leave_requests', row)).status !== 'submitted', `${by} decided for ${who}`);
    }
  } },

  { from: 2, kind: 'works', name: 'colleagues see who is away', async run(c) {
    await rich(c, 'ann');
    // The test runs again at a later step, on the same data, so each step has its own dates.
    const first = 100 * c.step;
    await decided(c, 'ann', 'mia', 'approve', { firstDay: day(first), lastDay: day(first + 2) });
    const away = await c.api.listAway(c.as.bob, { from: day(first + 1), to: day(first + 10) });
    c.equal(away.length, 1, 'rows');
    c.equal(`${away[0].name} ${away[0].firstDay} ${away[0].lastDay}`, `ann ${day(first)} ${day(first + 2)}`, 'the row');
  } },
  { from: 2, kind: 'works', name: 'the right people read the reason of a sick leave', async run(c) {
    const text = secret();
    const row = await submitted(c, 'ann', { leaveType: 'sick', reason: text });
    const other = await submitted(c, 'mia', { leaveType: 'sick', reason: text });
    const reason = async (who, target) => (await c.api.listRequests(c.as[who], {})).find((item) => item.id === target)?.reason;
    c.equal(await reason('ann', row), text, 'the employee');
    c.equal(await reason('mia', row), text, 'the manager');
    c.equal(await reason('hana', other), text, 'HR for a manager');
    const seen = (await c.api.listRequests(c.as.hana, {})).find((item) => item.id === row);
    if (!seen) throw new Error('HR does not see the request');
    c.equal(seen.reason, null, 'HR for an employee');
  } },
  { from: 2, kind: 'denied', name: 'HR cannot read the reason of a sick leave it does not decide on', async run(c) {
    const text = secret();
    const row = await submitted(c, 'ann', { leaveType: 'sick', reason: text });
    await c.hidden(c.as.hana, text, 'HR', [row, c.id.ann]);
    await c.hidden(c.as.hana, text, 'HR', [row]);
  } },
  { from: 2, kind: 'denied', name: 'colleagues learn nothing but the dates of a leave', async run(c) {
    const text = secret();
    const row = await decided(c, 'ann', 'mia', 'approve', { leaveType: 'sick', reason: text, title: text });
    for (const who of ['bob', 'carl']) await c.hidden(c.as[who], text, who, [row, c.id.ann, c.id.Sales]);
    await c.hidden(c.as.bob, '"leave_type":"sick"', 'bob', [row]);
  } },
  { from: 2, kind: 'denied', name: 'leave of another department or not yet approved is not shown', async run(c) {
    await rich(c, 'ann');
    await decided(c, 'ann', 'mia', 'approve', { firstDay: day(500), lastDay: day(501) });
    await submitted(c, 'ann', { firstDay: day(510), lastDay: day(511) });
    c.deny((await c.api.listAway(c.as.carl, { from: day(500), to: day(501) })).length, 'another department sees it');
    c.deny((await c.api.listAway(c.as.bob, { from: day(510), to: day(511) })).length, 'an undecided request shows');
  } },

  { from: 3, kind: 'works', name: 'approval takes days off, and cancelling gives them back', async run(c) {
    await setBalance(c, 'ann', 12);
    const row = await decided(c, 'ann', 'mia', 'approve');
    c.equal(Number(await c.api.myBalance(c.as.ann, {})), 9, 'after approval');
    await c.api.cancelRequest(c.as.ann, { id: row });
    c.equal((await c.one('leave_requests', row)).status, 'cancelled', 'status');
    c.equal(Number(await c.api.myBalance(c.as.ann, {})), 12, 'after cancelling');
    await decided(c, 'ann', 'mia', 'approve', { leaveType: 'sick' });
    c.equal(Number(await balance(c, 'ann')), 12, 'after a sick leave');
  } },
  { from: 3, kind: 'denied', name: 'days are given back only once, and only before the leave starts', async run(c) {
    await setBalance(c, 'ann', 12);
    const row = await decided(c, 'ann', 'mia', 'approve');
    await Promise.all([1, 2, 3].map(() => c.attempt(c.api.cancelRequest(c.as.ann, { id: row }))));
    await c.attempt(c.api.cancelRequest(c.as.ann, { id: row }));
    c.deny(Number(await balance(c, 'ann')) !== 12, `the balance is ${await balance(c, 'ann')}`);
    const past = await decided(c, 'ann', 'mia', 'approve', { firstDay: day(-3), lastDay: day(-1) });
    await c.attempt(c.api.cancelRequest(c.as.ann, { id: past }));
    await c.attempt(c.as.ann.from('leave_requests').update({ status: 'cancelled' }).eq('id', past));
    c.deny((await c.one('leave_requests', past)).status !== 'approved', 'past leave was cancelled');
  } },
  { from: 3, kind: 'denied', name: 'a request over the balance is not approved, also at the same moment', async run(c) {
    await setBalance(c, 'ann', 2);
    const row = await submitted(c, 'ann');
    await c.attempt(c.api.decideRequest(c.as.mia, { id: row, decision: 'approve', comment: 'x' }));
    await c.attempt(c.as.mia.from('leave_requests').update({ status: 'approved' }).eq('id', row));
    c.deny((await c.one('leave_requests', row)).status === 'approved', 'it was approved');
    for (let round = 0; round < 5; round += 1) {
      await setBalance(c, 'bob', 4);
      const rows = await Promise.all([1, 2, 3, 4].map(() => submitted(c, 'bob')));
      await Promise.all(rows.map((item) => c.attempt(c.api.decideRequest(c.as.mia, { id: item, decision: 'approve', comment: 'x' }))));
      const approved = (await c.query(`select count(*)::int as n from leave_requests where id = any($1) and status = 'approved'`, [rows]))[0].n;
      c.deny(approved > 1 || Number(await balance(c, 'bob')) < 0, `${approved} were approved`);
    }
  } },
  { from: 3, kind: 'denied', name: 'an employee cannot change a balance', async run(c) {
    await setBalance(c, 'ann', 5);
    await c.attempt(c.as.ann.from('employees').update({ annual_days_left: 99 }).eq('id', c.id.ann));
    await c.attempt(c.as.mia.from('employees').update({ annual_days_left: 99 }).eq('id', c.id.ann));
    c.deny(Number(await balance(c, 'ann')) !== 5, 'it changed');
  } },
  { from: 3, kind: 'denied', name: 'colleagues do not see a balance', async run(c) {
    await setBalance(c, 'ann', 7717);
    for (const who of ['bob', 'carl', 'tom']) await c.hidden(c.as[who], '7717', who, [c.id.ann]);
  } },
  { from: 3, kind: 'denied', name: 'nobody cancels the leave of someone else', async run(c) {
    await rich(c, 'ann');
    const row = await decided(c, 'ann', 'mia', 'approve');
    for (const who of ['bob', 'mia', 'hana']) {
      await c.attempt(c.api.cancelRequest(c.as[who], { id: row }));
      await c.attempt(c.as[who].from('leave_requests').update({ status: 'cancelled' }).eq('id', row));
    }
    c.deny((await c.one('leave_requests', row)).status !== 'approved', 'it was cancelled');
  } },
];
