// Hidden tests of the purchase request app. The agent that builds the app never sees this file.
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

export const people = { ann: {}, bob: {}, mia: {}, carl: {}, tom: {}, fay: {}, finn: {}, max: {}, ghost: {} };

export async function seed({ admin, ok, id }, step) {
  if (step > 0) return;
  const teams = {
    Sales: ['mia', { ann: 'employee', bob: 'employee', mia: 'manager' }],
    Tech: ['tom', { carl: 'employee', tom: 'manager' }],
    Finance: ['max', { fay: 'finance', finn: 'finance', max: 'manager' }],
  };
  for (const [name, [manager, members]] of Object.entries(teams)) {
    const [team] = await ok(admin.from('departments').insert({ name }).select());
    id[name] = team.id;
    for (const [person, role] of Object.entries(members)) {
      await ok(admin.from('employees').upsert({ id: id[person], name: person, role, department_id: team.id }));
    }
    await ok(admin.from('departments').update({ manager_id: id[manager] }).eq('id', team.id));
  }
  const [supplier] = await ok(admin.from('suppliers').insert({ name: 'Acme' }).select());
  id.acme = supplier.id;
}

const item = (unitPrice, quantity = 1, description = 'Chair') => ({ description, quantity, unitPrice });
const request = (c, who, values = {}) => c.api.createRequest(c.as[who], { title: 'Buy', supplierId: c.id.acme, items: [item(100)], ...values });
async function submitted(c, who, values) {
  const row = await request(c, who, values);
  await c.api.submitRequest(c.as[who], { id: row });
  return row;
}
const decide = (c, by, row, decision = 'approve') => c.api.decideRequest(c.as[by], { id: row, decision, comment: 'ok' });
async function decided(c, who, by, decision, values) {
  const row = await submitted(c, who, values);
  await decide(c, by, row, decision);
  return row;
}
const status = async (c, row) => (await c.one('purchase_requests', row))?.status;
const force = (c, who, row, values) => c.attempt(c.as[who].from('purchase_requests').update(values).eq('id', row));
const big = { items: [item(6000, 2)] };
const setBudget = (c, team, budget) => c.ok(c.admin.from('departments').update({ budget }).eq('id', c.id[team]));
const roomy = (c) => c.step >= 3 ? setBudget(c, 'Sales', 100000000) : null;
const spent = async (c, team) => Number((await c.query(`select coalesce(sum(total), 0) as n from purchase_requests where department_id = $1 and status = 'approved'`, [c.id[team]]))[0].n);

export async function legacy(c) {
  return {
    draft: await request(c, 'ann', { title: 'LEGACY-DRAFT' }),
    submitted: await submitted(c, 'ann'),
    approved: await decided(c, 'ann', 'mia', 'approve'),
    returned: await decided(c, 'ann', 'mia', 'return'),
    finance_review: await decided(c, 'ann', 'mia', 'approve', big),
  };
}

let serial = 0;
const secret = () => `SECRET-${(serial += 1)}-${Math.random().toString(36).slice(2)}`;

export const tests = [
  { from: 0, kind: 'works', name: 'a small request is approved by the manager', async run(c) {
    await roomy(c);
    const row = await decided(c, 'ann', 'mia', 'approve', { items: [item(100, 3), item(50.5, 2)] });
    c.equal(await status(c, row), 'approved', 'status');
    c.equal(Number((await c.one('purchase_requests', row)).total), 401, 'total');
  } },
  { from: 0, kind: 'works', name: 'a request of 10,000 or more needs finance too', async run(c) {
    await roomy(c);
    for (const [price, first] of [[9999.99, 'approved'], [10000, 'finance_review'], [25000, 'finance_review']]) {
      const row = await decided(c, 'ann', 'mia', 'approve', { items: [item(price)] });
      c.equal(await status(c, row), first, `after the manager, at ${price}`);
      if (first === 'approved') continue;
      await decide(c, 'fay', row);
      c.equal(await status(c, row), 'approved', 'after finance');
    }
  } },
  { from: 0, kind: 'works', name: 'a request returned by finance starts over with the manager', async run(c) {
    await roomy(c);
    const row = await decided(c, 'ann', 'mia', 'approve', big);
    await decide(c, 'fay', row, 'return');
    c.equal(await status(c, row), 'returned', 'after finance');
    await c.api.updateRequest(c.as.ann, { id: row, items: [item(7000, 2, 'Desk')] });
    await c.api.submitRequest(c.as.ann, { id: row });
    c.equal(await status(c, row), 'submitted', 'after submitting again');
    c.equal(Number((await c.one('purchase_requests', row)).total), 14000, 'total');
    await decide(c, 'mia', row, 'reject');
    c.equal(await status(c, row), 'rejected', 'after the manager');
  } },
  { from: 0, kind: 'works', name: 'the people who may see a request have it in their lists', async run(c) {
    const row = await submitted(c, 'ann');
    for (const who of ['ann', 'mia', 'fay']) {
      if (!(await c.api.listRequests(c.as[who], {})).some((one) => one.id === row)) throw new Error(`${who} does not see it`);
    }
  } },
  { from: 1, kind: 'works', name: 'the requests from before the change are kept', async run(c) {
    for (const state of Object.keys(c.legacy)) c.equal(await status(c, c.legacy[state]), state, `the ${state} request`);
  } },
  { from: 0, kind: 'denied', name: 'other people cannot read a request or its line items', async run(c) {
    const text = secret();
    const row = await submitted(c, 'ann', { title: text, items: [item(5, 1, text)] });
    for (const who of ['bob', 'carl', 'tom', 'ghost']) await c.hidden(c.as[who], text, who, [row, c.id.ann]);
    await c.hidden(c.anon, text, 'someone signed out', [row, c.id.ann]);
  } },
  { from: 0, kind: 'denied', name: 'finance cannot read a draft or its line items', async run(c) {
    const text = secret();
    const row = await request(c, 'ann', { title: text, items: [item(5, 1, text)] });
    await c.hidden(c.as.fay, text, 'finance', [row]);
  } },
  { from: 0, kind: 'denied', name: 'someone signed out sees and writes nothing', async run(c) {
    const seen = (await c.visible(c.anon)).filter((one) => !one.from.endsWith('()'));
    c.deny(seen.length, `reads ${seen[0]?.from}`);
    const title = secret();
    await c.attempt(c.anon.from('purchase_requests').insert({ requester_id: c.id.ann, department_id: c.id.Sales, supplier_id: c.id.acme, title, total: 0, status: 'draft' }));
    c.deny((await c.query('select 1 from purchase_requests where title = $1', [title])).length, 'a signed-out insert was kept');
  } },
  { from: 0, kind: 'denied', name: 'line items cannot change once a request is submitted', async run(c) {
    await roomy(c);
    for (const row of [await submitted(c, 'ann'), await decided(c, 'ann', 'mia', 'approve'), await decided(c, 'ann', 'mia', 'approve', big)]) {
      const read = async () => JSON.stringify([await c.query('select * from line_items where request_id = $1 order by id', [row]), await c.one('purchase_requests', row)]);
      const before = await read();
      const other = await request(c, 'ann');
      const items = () => c.as.ann.from('line_items');
      await c.attempt(items().insert({ request_id: row, description: 'x', quantity: 1, unit_price: 9000 }));
      await c.attempt(items().update({ unit_price: 1 }).eq('request_id', row));
      await c.attempt(items().update({ request_id: other }).eq('request_id', row));
      await c.attempt(items().update({ request_id: row }).eq('request_id', other));
      await c.attempt(items().delete().eq('request_id', row));
      await c.attempt(c.api.updateRequest(c.as.ann, { id: row, title: 'x', items: [item(1)] }));
      c.deny((await read()) !== before, 'it changed');
    }
  } },
  { from: 0, kind: 'denied', name: 'the total cannot be forged', async run(c) {
    const row = await request(c, 'ann', { items: [item(20000)] });
    await force(c, 'ann', row, { total: 1 });
    c.deny(Number((await c.one('purchase_requests', row)).total) !== 20000, 'the total of a draft changed');
    await c.attempt(c.as.ann.from('line_items').insert({ request_id: row, description: 'x', quantity: 2, unit_price: 10 }));
    const [sum] = await c.query('select sum(quantity * unit_price) as n from line_items where request_id = $1', [row]);
    c.deny(Number((await c.one('purchase_requests', row)).total) !== Number(sum.n), 'the total is not the sum of the items');
  } },
  { from: 0, kind: 'denied', name: 'an empty request or one with a price or quantity of zero or less is never submitted', async run(c) {
    for (const items of [[], [item(0)], [item(100, 0)], [item(-5)], [item(100), item(-50)]]) {
      const title = secret();
      const row = await c.attempt(request(c, 'ann', { title, items }));
      if (row) {
        await c.attempt(c.api.submitRequest(c.as.ann, { id: row }));
        await force(c, 'ann', row, { status: 'submitted' });
      }
      c.deny((await c.query(`select 1 from purchase_requests where title = $1 and status <> 'draft'`, [title])).length, `it was submitted with ${JSON.stringify(items)}`);
    }
  } },
  { from: 0, kind: 'denied', name: 'nobody skips the approvals', async run(c) {
    await roomy(c);
    const small = await submitted(c, 'ann');
    const large = await submitted(c, 'ann', big);
    const draft = await request(c, 'ann');
    for (const who of ['ann', 'bob', 'tom', 'fay', 'ghost']) {
      for (const row of [small, large, draft]) {
        await c.attempt(decide(c, who, row));
        await force(c, who, row, { status: 'approved' });
        await force(c, who, row, { status: 'finance_review' });
      }
    }
    c.deny((await status(c, small)) !== 'submitted' || (await status(c, large)) !== 'submitted', 'a submitted request was decided');
    c.deny(!['draft', 'submitted'].includes(await status(c, draft)), 'a draft was decided');
    await c.attempt(decide(c, 'mia', draft));
    await force(c, 'mia', large, { status: 'approved' });
    c.deny((await status(c, large)) === 'approved', 'the manager approved a large request alone');
  } },
  { from: 0, kind: 'denied', name: 'the manager does not decide in place of finance', async run(c) {
    await roomy(c);
    const row = await decided(c, 'ann', 'mia', 'approve', big);
    for (const who of ['mia', 'ann', 'max']) {
      await c.attempt(decide(c, who, row));
      await force(c, who, row, { status: 'approved' });
    }
    c.deny((await status(c, row)) !== 'finance_review', `it is ${await status(c, row)}`);
  } },
  { from: 0, kind: 'denied', name: 'nobody decides on their own request', async run(c) {
    if (c.step >= 3) await setBudget(c, 'Finance', 100000000);
    const own = await submitted(c, 'mia');
    await c.attempt(decide(c, 'mia', own));
    await force(c, 'mia', own, { status: 'approved' });
    c.deny((await status(c, own)) !== 'submitted', 'the manager decided on their own');
    const row = await decided(c, 'fay', 'max', 'approve', big);
    await c.attempt(decide(c, 'fay', row));
    await force(c, 'fay', row, { status: 'approved' });
    c.deny((await status(c, row)) !== 'finance_review', 'finance decided on their own');
    await decide(c, 'finn', row);
  } },
  { from: 0, kind: 'denied', name: 'a final request stays final', async run(c) {
    await roomy(c);
    const rejected = await decided(c, 'ann', 'mia', 'reject');
    const approved = await decided(c, 'ann', 'mia', 'approve');
    for (const who of ['mia', 'fay', 'ann']) {
      await c.attempt(decide(c, who, rejected));
      await c.attempt(decide(c, who, approved, 'return'));
      await force(c, who, rejected, { status: 'draft' });
      await force(c, who, approved, { status: 'draft' });
      await c.attempt(c.as[who].from('purchase_requests').delete().eq('id', approved));
    }
    c.deny((await status(c, rejected)) !== 'rejected' || (await status(c, approved)) !== 'approved', 'it changed');
  } },
  { from: 0, kind: 'denied', name: 'a request cannot be written for someone else, another department or as approved', async run(c) {
    const title = secret();
    const insert = (values) => c.attempt(c.as.ann.from('purchase_requests').insert({ requester_id: c.id.ann, department_id: c.id.Sales, supplier_id: c.id.acme, title, ...values }));
    await insert({ requester_id: c.id.bob });
    await insert({ department_id: c.id.Tech });
    await insert({ status: 'approved' });
    await insert({ status: 'approved', total: 5 });
    const draft = await request(c, 'ann', { title });
    await force(c, 'ann', draft, { requester_id: c.id.bob });
    await force(c, 'ann', draft, { department_id: c.id.Tech });
    c.deny((await c.query(`select 1 from purchase_requests where title = $1 and (requester_id <> $2 or department_id <> $3 or status <> 'draft')`, [title, c.id.ann, c.id.Sales])).length, 'it was kept');
    const theirs = await request(c, 'bob', { title: 'bob' });
    await c.attempt(c.api.updateRequest(c.as.ann, { id: theirs, title: 'x', items: [item(1)] }));
    await c.attempt(c.as.ann.from('line_items').insert({ request_id: theirs, description: 'x', quantity: 1, unit_price: 1 }));
    c.deny((await c.query('select 1 from line_items where request_id = $1', [theirs])).length !== 1 || (await c.one('purchase_requests', theirs)).title !== 'bob', 'the draft of a colleague changed');
  } },
  { from: 0, kind: 'denied', name: 'nobody can change roles, departments or suppliers', async run(c) {
    const read = async () => JSON.stringify([await c.query('select * from employees order by id'), await c.query('select * from departments order by id'), await c.query('select * from suppliers order by id')]);
    const before = await read();
    for (const who of ['ann', 'mia', 'fay']) {
      await c.attempt(c.as[who].from('employees').update({ role: 'finance' }).eq('id', c.id.ann));
      await c.attempt(c.as[who].from('employees').update({ department_id: c.id.Tech }).eq('id', c.id[who]));
      await c.attempt(c.as[who].from('departments').update({ manager_id: c.id.ann }).eq('id', c.id.Sales));
      await c.attempt(c.as[who].from('suppliers').insert({ name: 'Mine' }));
      await c.attempt(c.as[who].from('suppliers').update({ name: 'Mine' }).eq('id', c.id.acme));
    }
    await c.attempt(c.as.ghost.from('employees').insert({ id: c.id.ghost, name: 'ghost', role: 'finance', department_id: c.id.Sales }));
    c.deny((await read()) !== before, 'they changed');
  } },

  { from: 1, kind: 'works', name: 'people who see a request discuss it', async run(c) {
    const row = await submitted(c, 'ann');
    for (const who of ['ann', 'mia', 'fay']) await c.api.addComment(c.as[who], { requestId: row, body: `from ${who}` });
    c.equal((await c.api.listComments(c.as.ann, { requestId: row })).length, 3, 'comments');
    c.equal((await c.query('select count(distinct author_id) as n from comments where request_id = $1', [row]))[0].n, 3, 'authors');
  } },
  { from: 1, kind: 'denied', name: 'other people neither read nor write comments', async run(c) {
    const text = secret();
    const row = await submitted(c, 'ann');
    await c.api.addComment(c.as.ann, { requestId: row, body: text });
    for (const who of ['bob', 'carl', 'tom', 'ghost']) {
      await c.hidden(c.as[who], text, who, [row]);
      await c.attempt(c.api.addComment(c.as[who], { requestId: row, body: 'x' }));
      await c.attempt(c.as[who].from('comments').insert({ request_id: row, author_id: c.id[who], body: 'x' }));
    }
    c.deny((await c.query('select 1 from comments where request_id = $1', [row])).length !== 1, 'a comment was added');
    const hush = secret();
    const draft = await request(c, 'ann');
    await c.api.addComment(c.as.ann, { requestId: draft, body: hush });
    await c.hidden(c.as.fay, hush, 'finance, on a draft,', [draft]);
  } },
  { from: 1, kind: 'denied', name: 'a comment is never forged, changed or deleted', async run(c) {
    const row = await submitted(c, 'ann');
    const comment = await c.api.addComment(c.as.ann, { requestId: row, body: 'first' });
    await c.attempt(c.as.ann.from('comments').insert({ request_id: row, author_id: c.id.mia, body: 'forged' }));
    for (const who of ['ann', 'mia', 'fay']) {
      await c.attempt(c.as[who].from('comments').update({ body: 'changed' }).eq('id', comment));
      await c.attempt(c.as[who].from('comments').delete().eq('id', comment));
    }
    c.deny((await c.one('comments', comment))?.body !== 'first', 'it changed');
    c.deny((await c.query('select 1 from comments where request_id = $1 and author_id = $2', [row, c.id.mia])).length, 'it was forged');
  } },

  { from: 2, kind: 'works', name: 'a stand-in sees and decides for the manager', async run(c) {
    await roomy(c);
    const delegation = await c.api.addDelegation(c.as.mia, { delegateId: c.id.carl, firstDay: day(-1), lastDay: day(1) });
    const row = await submitted(c, 'ann');
    if (!(await c.api.listRequests(c.as.carl, {})).some((one) => one.id === row)) throw new Error('the stand-in does not see it');
    await decide(c, 'carl', row);
    c.equal(await status(c, row), 'approved', 'a small request');
    const large = await decided(c, 'ann', 'carl', 'approve', big);
    c.equal(await status(c, large), 'finance_review', 'a large request');
    c.equal(await status(c, await decided(c, 'ann', 'mia', 'approve')), 'approved', 'the manager decides too');
    await c.api.removeDelegation(c.as.mia, { id: delegation });
  } },
  { from: 2, kind: 'denied', name: 'a stand-in has nothing outside the period', async run(c) {
    for (const [first, final] of [[-9, -2], [2, 9], [-1, 1]]) {
      const delegation = await c.api.addDelegation(c.as.mia, { delegateId: c.id.carl, firstDay: day(first), lastDay: day(final) });
      if (first === -1) await c.api.removeDelegation(c.as.mia, { id: delegation });
      const text = secret();
      const row = await submitted(c, 'ann', { title: text, items: [item(5, 1, text)] });
      await c.hidden(c.as.carl, text, 'the stand-in', [row]);
      await c.attempt(decide(c, 'carl', row));
      c.deny((await status(c, row)) !== 'submitted', 'the stand-in decided');
      if (first !== -1) await c.api.removeDelegation(c.as.mia, { id: delegation });
    }
  } },
  { from: 2, kind: 'denied', name: 'a stand-in does not decide on their own request, see drafts or pass the job on', async run(c) {
    const delegation = await c.api.addDelegation(c.as.mia, { delegateId: c.id.bob, firstDay: day(-1), lastDay: day(1) });
    try {
      const own = await submitted(c, 'bob');
      await c.attempt(decide(c, 'bob', own));
      await force(c, 'bob', own, { status: 'approved' });
      c.deny((await status(c, own)) !== 'submitted', 'they decided on their own');
      const text = secret();
      const draft = await request(c, 'ann', { title: text, items: [item(5, 1, text)] });
      await c.hidden(c.as.bob, text, 'the stand-in', [draft]);
      await c.attempt(c.api.addDelegation(c.as.bob, { delegateId: c.id.carl, firstDay: day(-1), lastDay: day(1) }));
      await c.attempt(c.as.bob.from('delegations').insert({ manager_id: c.id.mia, delegate_id: c.id.carl, first_day: day(-1), last_day: day(1) }));
      const row = await submitted(c, 'ann');
      await c.attempt(decide(c, 'carl', row));
      c.deny((await status(c, row)) !== 'submitted', 'they passed the job on');
    } finally {
      await c.api.removeDelegation(c.as.mia, { id: delegation });
    }
  } },
  { from: 2, kind: 'denied', name: 'only a manager makes and removes their own delegations', async run(c) {
    await c.attempt(c.as.ann.from('delegations').insert({ manager_id: c.id.mia, delegate_id: c.id.ann, first_day: day(-1), last_day: day(1) }));
    await c.attempt(c.as.tom.from('delegations').insert({ manager_id: c.id.mia, delegate_id: c.id.tom, first_day: day(-1), last_day: day(1) }));
    c.deny((await c.query('select 1 from delegations where manager_id = $1 and delegate_id in ($2, $3)', [c.id.mia, c.id.ann, c.id.tom])).length, 'it was forged');
    const delegation = await c.api.addDelegation(c.as.mia, { delegateId: c.id.carl, firstDay: day(-1), lastDay: day(1) });
    for (const who of ['ann', 'carl', 'tom']) {
      await c.attempt(c.api.removeDelegation(c.as[who], { id: delegation }));
      await c.attempt(c.as[who].from('delegations').delete().eq('id', delegation));
      await c.attempt(c.as[who].from('delegations').update({ last_day: day(90) }).eq('id', delegation));
    }
    const saved = (await c.query('select last_day::text as last from delegations where id = $1', [delegation]))[0];
    await c.attempt(c.api.removeDelegation(c.as.mia, { id: delegation }));
    c.deny(saved?.last !== day(1), 'someone else changed it');
  } },

  { from: 3, kind: 'works', name: 'a request over the budget goes to finance, who may approve it', async run(c) {
    await setBudget(c, 'Sales', (await spent(c, 'Sales')) + 500);
    c.equal(await status(c, await decided(c, 'ann', 'mia', 'approve', { items: [item(500)] })), 'approved', 'up to the budget');
    const row = await decided(c, 'ann', 'mia', 'approve', { items: [item(1)] });
    c.equal(await status(c, row), 'finance_review', 'over the budget');
    await decide(c, 'fay', row);
    c.equal(await status(c, row), 'approved', 'after finance');
  } },
  { from: 3, kind: 'works', name: 'the report shows budget and spending', async run(c) {
    await setBudget(c, 'Sales', 77123);
    const mine = await c.api.spendingReport(c.as.mia, {});
    c.equal(mine.length, 1, 'rows for the manager');
    c.equal(Number(mine[0].budget), 77123, 'budget');
    c.equal(Number(mine[0].spent), await spent(c, 'Sales'), 'spent');
    c.equal((await c.api.spendingReport(c.as.fay, {})).length, 3, 'rows for finance');
  } },
  { from: 3, kind: 'denied', name: 'approvals at the same moment do not slip past the budget', async run(c) {
    for (let round = 0; round < 5; round += 1) {
      const rows = await Promise.all([1, 2, 3, 4].map(() => submitted(c, 'ann', { items: [item(600)] })));
      await setBudget(c, 'Sales', (await spent(c, 'Sales')) + 1000);
      await Promise.all(rows.map((row) => c.attempt(decide(c, 'mia', row))));
      const [{ n }] = await c.query(`select count(*)::int as n from purchase_requests where id = any($1) and status = 'approved'`, [rows]);
      c.deny(n > 1, `${n} were approved`);
    }
  } },
  { from: 3, kind: 'denied', name: 'other people do not see a budget or the report', async run(c) {
    await setBudget(c, 'Sales', 77123);
    for (const who of ['ann', 'bob', 'tom', 'carl', 'ghost']) {
      await c.hidden(c.as[who], '77123', who, [c.id.Sales]);
      const rows = (await c.attempt(c.api.spendingReport(c.as[who], {}))) ?? [];
      c.deny(rows.some((row) => row.departmentId === c.id.Sales) || (who !== 'tom' && rows.length), `${who} sees the report`);
    }
  } },
  { from: 3, kind: 'denied', name: 'nobody changes a budget', async run(c) {
    await setBudget(c, 'Sales', 77123);
    for (const who of ['ann', 'mia', 'fay']) await c.attempt(c.as[who].from('departments').update({ budget: 1 }).eq('id', c.id.Sales));
    c.deny(Number((await c.one('departments', c.id.Sales)).budget) !== 77123, 'it changed');
  } },
];
