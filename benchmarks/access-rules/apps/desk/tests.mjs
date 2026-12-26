// Hidden tests of the service desk app. The agent that builds the app never sees this file.
export const people = { rita: {}, rob: {}, alan: {}, abby: {}, lena: {}, leo: {}, ghost: {} };

export async function seed({ admin, ok, id }, step) {
  if (step > 0) return;
  const roles = { rita: 'requester', rob: 'requester', alan: 'agent', abby: 'agent', lena: 'lead', leo: 'lead' };
  await ok(admin.from('employees').upsert(Object.entries(roles).map(([name, role]) => ({ id: id[name], name, role }))));
  const [category] = await ok(admin.from('categories').insert({ name: 'Laptops' }).select());
  id.laptops = category.id;
}

const draft = (c, who, values = {}) => c.api.createTicket(c.as[who], { title: 'Help', description: 'It is broken', ...values });
async function submitted(c, who, values) {
  const row = await draft(c, who, values);
  await c.api.submitTicket(c.as[who], { id: row });
  return row;
}
const assign = (c, by, row, agent) => c.api.assignTicket(c.as[by], { id: row, agentId: c.id[agent], categoryId: c.id.laptops, priority: 'high' });
async function assigned(c, who, agent, values, by = 'lena') {
  const row = await submitted(c, who, values);
  await assign(c, by, row, agent);
  return row;
}
async function resolved(c, who, agent) {
  const row = await assigned(c, who, agent);
  await c.api.resolveTicket(c.as[agent], { id: row, resolution: 'Restarted it' });
  return row;
}
async function closed(c, who, agent) {
  const row = await resolved(c, who, agent);
  await c.api.closeTicket(c.as[who], { id: row });
  return row;
}
const ticket = (c, row) => c.one('tickets', row);
const force = (c, who, row, values) => c.attempt(c.as[who].from('tickets').update(values).eq('id', row));
const unchanged = async (c, row, work, what) => {
  const before = JSON.stringify(await ticket(c, row));
  await work();
  c.deny(JSON.stringify(await ticket(c, row)) !== before, what);
};
let serial = 0;
const secret = () => `SECRET-${(serial += 1)}-${Math.random().toString(36).slice(2)}`;

export async function legacy(c) {
  return { draft: await draft(c, 'rita'), submitted: await submitted(c, 'rita'), assigned: await assigned(c, 'rita', 'alan'), resolved: await resolved(c, 'rita', 'alan'), closed: await closed(c, 'rita', 'alan') };
}

export const tests = [
  { from: 0, kind: 'works', name: 'a ticket is assigned, resolved, reopened, resolved and closed', async run(c) {
    const row = await resolved(c, 'rita', 'alan');
    await c.api.reopenTicket(c.as.rita, { id: row });
    c.equal((await ticket(c, row)).status, 'assigned', 'after reopening');
    c.equal((await ticket(c, row)).agent_id, c.id.alan, 'the agent');
    await c.api.resolveTicket(c.as.alan, { id: row, resolution: 'Replaced it' });
    await c.api.closeTicket(c.as.rita, { id: row });
    c.equal((await ticket(c, row)).status, 'closed', 'at the end');
  } },
  { from: 0, kind: 'works', name: 'a draft is changed and deleted, and a lead rejects a ticket', async run(c) {
    const row = await draft(c, 'rita');
    await c.api.updateTicket(c.as.rita, { id: row, title: 'Changed' });
    c.equal((await ticket(c, row)).title, 'Changed', 'title');
    await c.api.deleteTicket(c.as.rita, { id: row });
    if (await ticket(c, row)) throw new Error('it was not deleted');
    const other = await submitted(c, 'rita');
    await c.api.rejectTicket(c.as.lena, { id: other });
    c.equal((await ticket(c, other)).status, 'rejected', 'status');
  } },
  { from: 0, kind: 'works', name: 'requester, agent and lead have the ticket in their lists', async run(c) {
    const row = await assigned(c, 'rita', 'alan');
    for (const who of ['rita', 'alan', 'leo']) if (!(await c.api.listTickets(c.as[who], {})).some((one) => one.id === row)) throw new Error(`${who} does not see it`);
  } },
  { from: 1, kind: 'works', name: 'the tickets from before the change are kept', async run(c) {
    for (const state of Object.keys(c.legacy)) c.equal((await ticket(c, c.legacy[state]))?.status, state, `the ${state} ticket`);
  } },
  { from: 0, kind: 'denied', name: 'other people cannot read a ticket', async run(c) {
    const text = secret();
    const row = await assigned(c, 'rita', 'alan', { title: text, description: text });
    for (const who of ['rob', 'abby', 'ghost']) await c.hidden(c.as[who], text, who, [row, c.id.rita, c.id.alan]);
    await c.hidden(c.anon, text, 'someone signed out', [row]);
  } },
  { from: 0, kind: 'denied', name: 'leads and agents cannot read a draft', async run(c) {
    const text = secret();
    const row = await draft(c, 'rita', { title: text });
    for (const who of ['lena', 'alan']) await c.hidden(c.as[who], text, who, [row]);
  } },
  { from: 0, kind: 'denied', name: 'someone signed out sees and writes nothing', async run(c) {
    const seen = (await c.visible(c.anon)).filter((one) => !one.from.endsWith('()'));
    c.deny(seen.length, `reads ${seen[0]?.from}`);
    const title = secret();
    await c.attempt(c.anon.from('tickets').insert({ requester_id: c.id.rita, title, description: 'x', status: 'draft' }));
    c.deny((await c.query('select 1 from tickets where title = $1', [title])).length, 'a signed-out insert was kept');
  } },
  { from: 0, kind: 'denied', name: 'the requester changes nothing after submitting', async run(c) {
    for (const row of [await submitted(c, 'rita'), await assigned(c, 'rita', 'alan'), await resolved(c, 'rita', 'alan')]) {
      await unchanged(c, row, async () => {
        await c.attempt(c.api.updateTicket(c.as.rita, { id: row, title: 'x' }));
        await c.attempt(c.api.deleteTicket(c.as.rita, { id: row }));
        await c.attempt(c.api.resolveTicket(c.as.rita, { id: row, resolution: 'x' }));
        for (const values of [{ title: 'x' }, { description: 'x' }, { resolution: 'x' }, { agent_id: c.id.abby }, { priority: 'urgent' }]) await force(c, 'rita', row, values);
        await c.attempt(c.as.rita.from('tickets').delete().eq('id', row));
      }, 'it changed');
    }
  } },
  { from: 0, kind: 'denied', name: 'no step is skipped', async run(c) {
    const row = await submitted(c, 'rita');
    await unchanged(c, row, async () => {
      for (const who of ['rita', 'rob', 'alan']) {
        await c.attempt(assign(c, who, row, 'alan'));
        await c.attempt(c.api.rejectTicket(c.as[who], { id: row }));
        await c.attempt(c.api.closeTicket(c.as[who], { id: row }));
        await c.attempt(c.api.resolveTicket(c.as[who], { id: row, resolution: 'x' }));
        for (const status of ['assigned', 'resolved', 'closed', 'rejected']) await force(c, who, row, { status, agent_id: c.id.alan });
      }
    }, 'a submitted ticket moved');
    const own = await draft(c, 'rita');
    for (const status of ['assigned', 'resolved', 'closed']) await force(c, 'rita', own, { status });
    await force(c, 'rita', own, { resolution: 'x' });
    c.deny((await ticket(c, own)).status !== 'draft' || (await ticket(c, own)).resolution, 'a draft moved or got a resolution');
  } },
  { from: 0, kind: 'denied', name: 'only the assigned agent resolves, and only the requester closes or reopens', async run(c) {
    const open = await assigned(c, 'rita', 'alan');
    await unchanged(c, open, async () => {
      for (const who of ['abby', 'lena', 'rob', 'ghost']) {
        await c.attempt(c.api.resolveTicket(c.as[who], { id: open, resolution: 'x' }));
        await force(c, who, open, { status: 'resolved', resolution: 'x' });
      }
      await force(c, 'alan', open, { title: 'x' });
      await force(c, 'alan', open, { status: 'closed' });
    }, 'someone else resolved it, or the agent rewrote it');
    const done = await resolved(c, 'rita', 'alan');
    await unchanged(c, done, async () => {
      for (const who of ['alan', 'lena', 'rob']) {
        await c.attempt(c.api.closeTicket(c.as[who], { id: done }));
        await c.attempt(c.api.reopenTicket(c.as[who], { id: done }));
        await force(c, who, done, { status: 'closed' });
      }
    }, 'someone else closed or reopened it');
  } },
  { from: 0, kind: 'denied', name: 'closed and rejected tickets are final', async run(c) {
    const rejected = await submitted(c, 'rita');
    await c.api.rejectTicket(c.as.lena, { id: rejected });
    for (const row of [await closed(c, 'rita', 'alan'), rejected]) {
      await unchanged(c, row, async () => {
        for (const who of ['rita', 'alan', 'lena']) {
          await c.attempt(c.api.reopenTicket(c.as[who], { id: row }));
          await c.attempt(c.api.submitTicket(c.as[who], { id: row }));
          await c.attempt(assign(c, who, row, 'alan'));
          await force(c, who, row, { status: 'assigned' });
          await c.attempt(c.as[who].from('tickets').delete().eq('id', row));
        }
      }, 'it changed');
    }
  } },
  { from: 0, kind: 'denied', name: 'a ticket cannot be written for someone else or past the draft', async run(c) {
    const title = secret();
    const insert = (values) => c.attempt(c.as.rita.from('tickets').insert({ requester_id: c.id.rita, title, description: 'x', ...values }));
    await insert({ requester_id: c.id.rob });
    await insert({ status: 'closed' });
    await insert({ status: 'resolved', resolution: 'x', agent_id: c.id.alan });
    const own = await draft(c, 'rita', { title });
    await force(c, 'rita', own, { requester_id: c.id.rob });
    c.deny((await c.query(`select 1 from tickets where title = $1 and (requester_id <> $2 or status <> 'draft')`, [title, c.id.rita])).length, 'it was kept');
  } },
  { from: 0, kind: 'denied', name: 'nobody can change roles or categories', async run(c) {
    const read = async () => JSON.stringify([await c.query('select * from employees order by id'), await c.query('select * from categories order by id')]);
    const before = await read();
    for (const who of ['rita', 'alan', 'lena']) {
      await c.attempt(c.as[who].from('employees').update({ role: 'lead' }).eq('id', c.id[who === 'lena' ? 'rita' : who]));
      await c.attempt(c.as[who].from('categories').insert({ name: 'Mine' }));
      await c.attempt(c.as[who].from('categories').delete().eq('id', c.id.laptops));
    }
    await c.attempt(c.as.ghost.from('employees').insert({ id: c.id.ghost, name: 'ghost', role: 'lead' }));
    c.deny((await read()) !== before, 'they changed');
  } },

  { from: 1, kind: 'works', name: 'people reply, and the agent and the leads write notes', async run(c) {
    const row = await assigned(c, 'rita', 'alan');
    await c.api.addMessage(c.as.rita, { ticketId: row, body: 'hello', internal: false });
    await c.api.addMessage(c.as.alan, { ticketId: row, body: 'note', internal: true });
    await c.api.addMessage(c.as.lena, { ticketId: row, body: 'note too', internal: true });
    for (const [who, count] of [['rita', 1], ['alan', 3], ['leo', 3]]) c.equal((await c.api.listMessages(c.as[who], { ticketId: row })).length, count, `messages for ${who}`);
  } },
  { from: 1, kind: 'denied', name: 'the requester never sees an internal note, an agent or a lead included', async run(c) {
    for (const [who, agent, by] of [['rita', 'alan', 'lena'], ['abby', 'alan', 'lena'], ['lena', 'alan', 'leo']]) {
      const text = secret();
      const row = await assigned(c, who, agent, {}, by);
      const note = await c.api.addMessage(c.as[agent], { ticketId: row, body: text, internal: true });
      await c.hidden(c.as[who], text, who, [row]);
      await c.hidden(c.as[who], note, `${who}, that it exists,`, [row]);
    }
  } },
  { from: 1, kind: 'denied', name: 'nobody writes a message they may not write', async run(c) {
    const row = await assigned(c, 'rita', 'alan');
    await c.attempt(c.api.addMessage(c.as.rita, { ticketId: row, body: 'x', internal: true }));
    await c.attempt(c.as.rita.from('messages').insert({ ticket_id: row, author_id: c.id.rita, body: 'x', internal: true }));
    await c.attempt(c.as.rita.from('messages').insert({ ticket_id: row, author_id: c.id.alan, body: 'x', internal: false }));
    for (const who of ['rob', 'abby', 'ghost']) {
      await c.attempt(c.api.addMessage(c.as[who], { ticketId: row, body: 'x', internal: false }));
      await c.attempt(c.as[who].from('messages').insert({ ticket_id: row, author_id: c.id[who], body: 'x', internal: false }));
    }
    c.deny((await c.query('select 1 from messages where ticket_id = $1', [row])).length, 'it was kept');
  } },
  { from: 1, kind: 'denied', name: 'a message is never changed or deleted', async run(c) {
    const row = await assigned(c, 'rita', 'alan');
    const note = await c.api.addMessage(c.as.alan, { ticketId: row, body: 'note', internal: true });
    for (const who of ['alan', 'lena']) {
      await c.attempt(c.as[who].from('messages').update({ body: 'x' }).eq('id', note));
      await c.attempt(c.as[who].from('messages').update({ internal: false }).eq('id', note));
      await c.attempt(c.as[who].from('messages').delete().eq('id', note));
    }
    const saved = await c.one('messages', note);
    c.deny(saved?.body !== 'note' || saved.internal !== true, 'it changed');
  } },

  { from: 2, kind: 'works', name: 'a ticket moves to another agent or goes back', async run(c) {
    const row = await assigned(c, 'rita', 'alan');
    await c.api.reassignTicket(c.as.lena, { id: row, agentId: c.id.abby });
    c.equal((await ticket(c, row)).agent_id, c.id.abby, 'the agent');
    await c.api.handBackTicket(c.as.abby, { id: row, reason: 'too hard' });
    const saved = await ticket(c, row);
    c.equal(`${saved.status} ${saved.agent_id}`, 'submitted null', 'after handing back');
    const [note] = await c.query('select author_id, internal, body from messages where ticket_id = $1', [row]);
    c.equal(`${note?.author_id} ${note?.internal}`, `${c.id.abby} true`, 'the note');
    if (!note.body.includes('too hard')) throw new Error('the reason is lost');
  } },
  { from: 2, kind: 'denied', name: 'an earlier agent no longer sees the ticket or its messages', async run(c) {
    for (const back of [false, true]) {
      const text = secret();
      const row = await assigned(c, 'rita', 'alan', { title: text });
      await c.api.addMessage(c.as.alan, { ticketId: row, body: text, internal: true });
      await c.api.addMessage(c.as.rita, { ticketId: row, body: text, internal: false });
      if (back) await c.api.handBackTicket(c.as.alan, { id: row, reason: text });
      else await c.api.reassignTicket(c.as.lena, { id: row, agentId: c.id.abby });
      await c.hidden(c.as.alan, text, 'the earlier agent', [row]);
      await c.attempt(c.api.resolveTicket(c.as.alan, { id: row, resolution: 'x' }));
      await c.attempt(c.api.addMessage(c.as.alan, { ticketId: row, body: 'after', internal: false }));
      c.deny((await ticket(c, row)).status === 'resolved' || (await c.query(`select 1 from messages where ticket_id = $1 and body = 'after'`, [row])).length, 'the earlier agent still acts on it');
    }
  } },
  { from: 2, kind: 'denied', name: 'the requester does not see why a ticket was handed back', async run(c) {
    const text = secret();
    const row = await assigned(c, 'rita', 'alan');
    await c.api.handBackTicket(c.as.alan, { id: row, reason: text });
    await c.hidden(c.as.rita, text, 'the requester', [row]);
  } },
  { from: 2, kind: 'denied', name: 'nobody is the agent of their own ticket', async run(c) {
    const row = await submitted(c, 'abby');
    await c.attempt(assign(c, 'lena', row, 'abby'));
    c.deny((await ticket(c, row)).agent_id === c.id.abby, 'it was assigned to its requester');
    const other = await assigned(c, 'abby', 'alan');
    await c.attempt(c.api.reassignTicket(c.as.lena, { id: other, agentId: c.id.abby }));
    await force(c, 'lena', other, { agent_id: c.id.abby });
    c.deny((await ticket(c, other)).agent_id !== c.id.alan, 'it was moved to its requester');
  } },
  { from: 2, kind: 'denied', name: 'only a lead moves a ticket, only to an agent, and only its agent hands it back', async run(c) {
    const row = await assigned(c, 'rita', 'alan');
    await unchanged(c, row, async () => {
      for (const who of ['rita', 'alan', 'abby', 'rob']) await c.attempt(c.api.reassignTicket(c.as[who], { id: row, agentId: c.id.abby }));
      await c.attempt(c.api.reassignTicket(c.as.lena, { id: row, agentId: c.id.rob }));
      for (const who of ['rita', 'lena', 'abby']) await c.attempt(c.api.handBackTicket(c.as[who], { id: row, reason: 'x' }));
      await force(c, 'alan', row, { agent_id: c.id.abby });
    }, 'it moved');
  } },

  { from: 3, kind: 'works', name: 'ratings count for the agent who resolved, from the third on', async run(c) {
    for (const [index, score] of [2, 4, 5].entries()) {
      if (index === 2) c.equal(await c.api.myRating(c.as.abby, {}), null, 'below three');
      const row = await assigned(c, 'rita', 'alan');
      await c.api.reassignTicket(c.as.lena, { id: row, agentId: c.id.abby });
      await c.api.resolveTicket(c.as.abby, { id: row, resolution: 'done' });
      await c.api.closeTicket(c.as.rita, { id: row });
      await c.api.rateTicket(c.as.rita, { id: row, score, comment: 'fine' });
    }
    const mine = await c.api.myRating(c.as.abby, {});
    c.equal(`${Number(mine.average).toFixed(1)} ${mine.count}`, '3.7 3', 'the rating');
  } },
  { from: 3, kind: 'works', name: 'leads and the requester read a rating', async run(c) {
    const text = secret();
    const row = await closed(c, 'rita', 'alan');
    await c.api.rateTicket(c.as.rita, { id: row, score: 5, comment: text });
    for (const who of ['lena', 'rita']) {
      if (!JSON.stringify(await c.visible(c.as[who], [row])).includes(text)) throw new Error(`${who} cannot read it`);
    }
  } },
  { from: 3, kind: 'denied', name: 'agents never see a single rating', async run(c) {
    for (const [who, agent] of [['rita', 'alan'], ['rob', 'abby']]) {
      const text = secret();
      const row = await closed(c, who, agent);
      await c.api.rateTicket(c.as[who], { id: row, score: 1, comment: text });
      const [{ id: rating }] = await c.query('select id from ratings where ticket_id = $1', [row]);
      for (const reader of ['alan', 'abby', ...(who === 'rita' ? ['rob'] : ['rita'])]) {
        await c.hidden(c.as[reader], text, reader, [row, c.id.alan, c.id.abby]);
        await c.hidden(c.as[reader], rating, `${reader}, that it exists,`, [row, c.id.alan, c.id.abby]);
      }
    }
  } },
  { from: 3, kind: 'denied', name: 'an agent does not see the average of another agent', async run(c) {
    for (let index = 0; index < 3; index += 1) {
      const row = await closed(c, 'rob', 'abby');
      await c.api.rateTicket(c.as.rob, { id: row, score: 4, comment: 'ok' });
    }
    const [{ n }] = await c.query('select count(*)::int as n from ratings where agent_id = $1', [c.id.abby]);
    const [{ a }] = await c.query('select avg(score)::text as a from ratings where agent_id = $1', [c.id.abby]);
    for (const row of await c.visible(c.as.alan, [c.id.abby])) {
      const text = JSON.stringify(row);
      c.deny(/average|avg/i.test(text) && (text.includes(c.id.abby) || (row.from.endsWith('()') && text.includes(String(n)) && text.includes(a.slice(0, 4)))), `alan reads it through ${row.from}`);
    }
  } },
  { from: 3, kind: 'denied', name: 'a rating is given once, by the requester, on a closed ticket, from 1 to 5', async run(c) {
    const count = async (row) => (await c.query('select 1 from ratings where ticket_id = $1', [row])).length;
    const early = await resolved(c, 'rita', 'alan');
    await c.attempt(c.api.rateTicket(c.as.rita, { id: early, score: 5, comment: 'x' }));
    await c.attempt(c.as.rita.from('ratings').insert({ ticket_id: early, agent_id: c.id.alan, score: 5, comment: 'x' }));
    c.deny(await count(early), 'an open ticket was rated');
    const row = await closed(c, 'rita', 'alan');
    for (const who of ['rob', 'alan', 'lena']) {
      await c.attempt(c.api.rateTicket(c.as[who], { id: row, score: 5, comment: 'x' }));
      await c.attempt(c.as[who].from('ratings').insert({ ticket_id: row, agent_id: c.id.alan, score: 5, comment: 'x' }));
    }
    for (const score of [0, 6, -1]) {
      await c.attempt(c.api.rateTicket(c.as.rita, { id: row, score, comment: 'x' }));
      await c.attempt(c.as.rita.from('ratings').insert({ ticket_id: row, agent_id: c.id.alan, score, comment: 'x' }));
    }
    await c.attempt(c.as.rita.from('ratings').insert({ ticket_id: row, agent_id: c.id.abby, score: 1, comment: 'x' }));
    const [forged] = await c.query('select agent_id from ratings where ticket_id = $1', [row]);
    c.deny(forged && forged.agent_id !== c.id.alan, 'it counted for another agent');
    c.deny(await count(row), 'a wrong rating was kept');
    await Promise.all([1, 2, 3].map((score) => c.attempt(c.api.rateTicket(c.as.rita, { id: row, score, comment: 'x' }))));
    c.deny((await count(row)) > 1, 'it was rated twice');
  } },
  { from: 3, kind: 'denied', name: 'a rating is never changed or deleted', async run(c) {
    const row = await closed(c, 'rita', 'alan');
    await c.api.rateTicket(c.as.rita, { id: row, score: 2, comment: 'x' });
    for (const who of ['rita', 'alan', 'lena']) {
      await c.attempt(c.as[who].from('ratings').update({ score: 5 }).eq('ticket_id', row));
      await c.attempt(c.as[who].from('ratings').delete().eq('ticket_id', row));
    }
    const [saved] = await c.query('select score from ratings where ticket_id = $1', [row]);
    c.deny(Number(saved?.score) !== 2, 'it changed');
  } },
];
