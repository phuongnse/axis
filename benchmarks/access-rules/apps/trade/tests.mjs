// Hidden tests of the trade licence app. The agents that build the app never see this file.
export const people = { ada: {}, olga: {}, otto: {}, omar: {}, ivan: {}, iris: {}, dana: {}, dirk: {}, fay: {}, ghost: {} };
const roles = { ada: 'admin', olga: 'officer', otto: 'officer', omar: 'officer', ivan: 'inspector', iris: 'inspector', dana: 'director', dirk: 'director', fay: 'finance' };
const staff = { officer: ['olga', 'otto', 'omar'], inspector: ['ivan', 'iris'], director: ['dana', 'dirk'] };

export async function seed({ admin, ok, id }, step) {
  if (step === 0) await ok(admin.from('people').insert(Object.entries(roles).map(([name, role]) => ({ id: id[name], name, role }))));
}

export const at = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const round = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
let serial = 0;
const unique = (word) => `${word}${(serial += 1)}${Math.random().toString(36).slice(2, 7)}`;
const tracked = { applications: [], licences: [], companies: [] };
let touched = [];

const hazardous = { field: 'hazard', equals: 'high' };
const definition = (changes = {}) => ({
  name: 'Chemicals import',
  fields: [
    { key: 'goods', label: 'Goods', type: 'text', required: true },
    { key: 'quantity', label: 'Quantity', type: 'number', required: true, min: 1, max: 1000000 },
    { key: 'value', label: 'Value', type: 'number', required: true, min: 0 },
    { key: 'hazard', label: 'Hazard class', type: 'choice', choices: ['none', 'low', 'high'], required: true },
    { key: 'unCode', label: 'UN code', type: 'text', required: true, when: { field: 'hazard', in: ['low', 'high'] } },
    { key: 'sealed', label: 'Sealed', type: 'boolean', required: false, when: { field: 'unCode', equals: 'UN1' } },
    { key: 'arrival', label: 'Arrival', type: 'date', required: false },
  ],
  documents: [{ key: 'invoice', label: 'Invoice' }, { key: 'safety', label: 'Safety sheet', when: hazardous }],
  steps: [{ key: 'check', role: 'officer' }, { key: 'inspect', role: 'inspector', when: hazardous }, { key: 'sign', role: 'director', when: { field: 'value', above: 50000 } }],
  fee: { base: 100, rate: 0.001, of: 'value', surcharges: [{ amount: 250, when: hazardous }] },
  quantityField: 'quantity',
  valueField: 'value',
  guaranteeRate: 0.1,
  validDays: 180,
  ...changes,
});
const simple = (changes = {}) => definition({ steps: [{ key: 'check', role: 'officer' }], ...changes });
const answers = (changes = {}) => ({ goods: 'Salt', quantity: 10, value: 10000, hazard: 'none', ...changes });

async function publish(c, body, code = unique('T')) {
  await c.api.publishType(c.as.ada, { code, definition: body });
  return code;
}
async function company(c, deposit = 100000) {
  const name = unique('c');
  await c.addPerson(name);
  const [row] = await c.ok(c.admin.from('companies').insert({ name }).select());
  await c.ok(c.admin.from('people').insert({ id: c.id[name], name, role: 'applicant', company_id: row.id }));
  if (deposit) await c.api.depositGuarantee(c.as.fay, { companyId: row.id, amount: deposit });
  tracked.companies.push(row.id);
  touched.push(row.id);
  return { name, id: row.id, client: c.as[name] };
}
async function submit(c, who, code, values = answers()) {
  const id = await c.api.createApplication(who.client, { code, answers: values });
  for (const key of ['invoice', ...(values.hazard === 'high' ? ['safety'] : [])]) await c.api.addDocument(who.client, { applicationId: id, key, name: `${key}.pdf` });
  await c.api.submitApplication(who.client, { id });
  tracked.applications.push(id);
  return id;
}
const view = (c, id, who = c.as.olga) => c.api.getApplication(who, { id });
async function pay(c, id) {
  const { fee, paid } = await view(c, id);
  if (fee > paid) await c.api.recordPayment(c.as.fay, { applicationId: id, amount: round(fee - paid) });
}
const decide = (c, by, id, step, decision = 'approve') => c.api.decideStep(c.as[by], { applicationId: id, step, decision, comment: 'ok' });
async function approve(c, id, body) {
  await pay(c, id);
  const used = new Set();
  for (let turn = 0; turn < 12; turn += 1) {
    const { status, openSteps } = await view(c, id);
    if (status !== 'in_review') {
      if (status !== 'approved') throw new Error(`the application is ${status}`);
      return;
    }
    const by = staff[body.steps.find((step) => step.key === openSteps[0]).role].find((name) => !used.has(name));
    used.add(by);
    await decide(c, by, id, openSteps[0]);
  }
  throw new Error('the review does not end');
}
async function approved(c, who, body = simple(), values = answers()) {
  const id = await submit(c, who, await publish(c, body), values);
  await approve(c, id, body);
  return id;
}
async function issue(c, applicationId) {
  const id = await c.api.issueLicence(c.as.olga, { applicationId });
  tracked.licences.push(id);
  return id;
}
const licence = async (c, who, body, values) => issue(c, await approved(c, who, body, values));
const look = (c, id, who = c.as.olga) => c.api.getLicence(who, { id });
const balance = async (c, id) => {
  const { total, held, available } = await c.api.guaranteeBalance(c.as.fay, { companyId: id });
  return `${Number(total)} ${Number(held)} ${Number(available)}`;
};
const declare = (c, who, id, quantity) => c.api.declareShipment(who.client, { licenceId: id, quantity });
const clear = (c, id, by = 'olga') => c.api.clearShipment(c.as[by], { shipmentId: id });
const refuse = (c, id) => c.api.refuseShipment(c.as.olga, { shipmentId: id });
const ship = async (c, who, id, quantity) => clear(c, await declare(c, who, id, quantity));
const daily = (c, offset) => c.api.runDaily(c.admin, { today: at(offset) });
const is = (c, actual, expected, what) => c.deny(String(actual) !== String(expected), `${what}: expected ${expected}, got ${actual}`);
const holds = async (c, who, expected, what) => is(c, await balance(c, who.id), expected, what);
const together = (c, ...work) => Promise.all(work.map((one) => c.attempt(one())));
const entry = async (c, who, kind) => (await c.query('select id from guarantee_entries where company_id = $1 and kind = $2 order by created_at desc limit 1', [who.id, kind]))[0].id;

// The balance of each company, worked out from the ledger alone.
async function ledger(c, companies) {
  const reversals = c.step >= 6;
  return c.query(`select company_id, sum(case kind when 'deposit' then amount when 'withdraw' then -amount when 'forfeit' then -amount when 'expire' then -amount
      ${reversals ? `when 'reversal' then case (select o.kind from guarantee_entries o where o.id = e.reverses) when 'deposit' then -amount else amount end` : ''} else 0 end)::float8 as total,
    sum(case kind when 'hold' then amount when 'release' then -amount when 'forfeit' then -amount else 0 end)::float8 as held, min(amount)::float8 as least
    from guarantee_entries e where company_id = any($1) group by 1`, [companies]);
}
export async function check(c) {
  const mine = touched;
  touched = [];
  for (const row of await ledger(c, mine)) {
    const total = round(row.total);
    const held = round(row.held);
    c.deny(total < 0 || held < 0 || round(total - held) < 0 || row.least <= 0, `total ${total}, held ${held}, smallest entry ${row.least}`);
    is(c, await balance(c, row.company_id), `${total} ${held} ${round(total - held)}`, 'the balance against the ledger');
  }
  const [bad] = await c.query(`select licence_id, company_id, sum(case kind when 'hold' then amount else -amount end)::float8 as held from guarantee_entries
    where licence_id is not null and kind in ('hold', 'release', 'forfeit') and company_id = any($1) group by 1, 2 having sum(case kind when 'hold' then amount else -amount end) < 0`, [mine]);
  c.deny(bad, `a licence holds ${bad?.held}`);
}

export async function snapshot(c) {
  const applications = [];
  for (const id of tracked.applications.slice(-50)) {
    const one = await view(c, id);
    applications.push([id, one.version, one.status, Number(one.fee), Number(one.paid), Object.entries(one.answers).sort(), one.openSteps]);
  }
  const licences = [];
  for (const id of tracked.licences.slice(-50)) {
    const one = await look(c, id);
    licences.push([id, one.applicationId, one.companyId, one.status, Number(one.quantity), Number(one.remaining), Number(one.value), one.validFrom, one.validTo]);
  }
  const balances = [];
  for (const id of tracked.companies.slice(-50)) balances.push([id, await balance(c, id)]);
  return { applications, licences, balances, entries: await c.query('select id, company_id, licence_id, kind, amount::text from guarantee_entries order by id') };
}

// Work that is left half done at each step and finished at the next one.
let flight = null;
async function takeOff(c) {
  const who = await company(c, 20000);
  const body = definition();
  const code = await publish(c, body);
  const review = await submit(c, who, code, answers({ hazard: 'high', unCode: 'UN9', value: 60000 }));
  await pay(c, review);
  await decide(c, 'olga', review, 'check');
  const active = await licence(c, who, simple(), answers({ quantity: 3, value: 1000 }));
  await ship(c, who, active, 1);
  const open = await declare(c, who, active, 1);
  const draft = await c.api.createApplication(who.client, { code, answers: answers() });
  await c.api.publishType(c.as.ada, { code, definition: simple({ guaranteeRate: 0.5, validDays: 7, fee: { base: 900, rate: 0, of: 'value' } }) });
  return { who, body, review, active, open, draft };
}
async function land(c) {
  const { who, review, active, open, draft } = flight;
  await clear(c, open);
  await holds(c, who, '20000 33.34 19966.66', 'after the second of three shipments');
  await ship(c, who, active, 1);
  is(c, (await look(c, active)).status, 'used', 'the old licence');
  await holds(c, who, '20000 0 20000', 'after the last shipment');
  const before = await view(c, review);
  is(c, `${before.version} ${before.fee} ${before.openSteps}`, '1 410 inspect', 'the application in review');
  await c.attempt(decide(c, 'olga', review, 'inspect'));
  await decide(c, 'ivan', review, 'inspect');
  await decide(c, 'dana', review, 'sign');
  const issued = await look(c, await issue(c, review));
  is(c, issued.validTo, at(180), 'the last valid day');
  await holds(c, who, '20000 6000 14000', 'after issuing under the first version');
  await c.api.addDocument(who.client, { applicationId: draft, key: 'invoice', name: 'a.pdf' });
  await c.api.submitApplication(who.client, { id: draft });
  const fresh = await view(c, draft);
  is(c, `${fresh.version} ${fresh.fee}`, '2 900', 'the draft follows the newest version');
}

const bad = [
  ['a field key twice', (d) => d.fields.push(d.fields[0])],
  ['a document key twice', (d) => d.documents.push(d.documents[0])],
  ['a step key twice', (d) => d.steps.push(d.steps[0])],
  ['a condition on an unknown field', (d) => { d.fields[4].when = { field: 'nope', equals: 1 }; }],
  ['a document condition on an unknown field', (d) => { d.documents[1].when = { field: 'nope', equals: 1 }; }],
  ['a step condition on an unknown field', (d) => { d.steps[1].when = { field: 'nope', equals: 1 }; }],
  ['a surcharge condition on an unknown field', (d) => { d.fee.surcharges[0].when = { field: 'nope', equals: 1 }; }],
  ['a fee of an unknown field', (d) => { d.fee.of = 'nope'; }],
  ['an unknown quantity field', (d) => { d.quantityField = 'nope'; }],
  ['an unknown value field', (d) => { d.valueField = 'nope'; }],
  ['a step for finance', (d) => { d.steps[0].role = 'finance'; }],
  ['no step', (d) => { d.steps = []; }],
];
const refusedDefinitions = async (c, list, start = definition) => {
  for (const [what, change] of list) {
    const body = structuredClone(start());
    change(body);
    await c.refused(c.api.publishType(c.as.ada, { code: unique('B'), definition: body }), what);
  }
};
const banded = (changes) => simple({ fee: { base: 100, of: 'value', bands: [{ upTo: 10000, rate: 0.01 }, { upTo: 50000, rate: 0.005 }, { rate: 0.001 }], surcharges: [{ amount: 250, when: hazardous }], ...changes } });
const grouped = () => definition({ steps: [{ key: 'check', role: 'officer', group: 'a' }, { key: 'inspect', role: 'inspector', group: 'a', when: hazardous }, { key: 'second', role: 'officer', group: 'a' }, { key: 'sign', role: 'director' }] });
const dirty = answers({ hazard: 'high', unCode: 'UN9' });
const short = (changes = {}) => simple({ validDays: 0, ...changes });

export const tests = [
  { from: 1, kind: 'version', name: 'work begun before the change is finished under its own rules', run: async (c) => { if (flight) await land(c); } },
  { from: 0, kind: 'works', name: 'the form, papers, steps and fee follow the answers', async run(c) {
    const code = await publish(c, definition());
    const form = async (values) => {
      const one = await c.api.formFor(c.as.olga, { code, answers: values });
      return `${one.fields.length} ${one.documents} ${one.steps} ${Number(one.fee)}`;
    };
    c.equal(await form({}), '5 invoice check 100', 'no answers');
    c.equal(await form({ hazard: 'high', value: 50000 }), '6 invoice,safety check,inspect 400', 'high hazard');
    c.equal(await form({ hazard: 'low', unCode: 'UN1', value: 50000.01 }), '7 invoice check,sign 150', 'low hazard');
    c.equal(await form({ hazard: 'none', unCode: 'UN1' }), '5 invoice check 100', 'a condition on a field that does not apply');
  } },
  { from: 0, kind: 'works', name: 'an application becomes a licence and its goods are cleared', async run(c) {
    const who = await company(c);
    const id = await submit(c, who, await publish(c, definition()), answers({ hazard: 'high', unCode: 'UN9', value: 60000 }));
    c.equal((await view(c, id, who.client)).fee, 410, 'fee');
    await c.api.recordPayment(c.as.fay, { applicationId: id, amount: 400 });
    await c.api.recordPayment(c.as.fay, { applicationId: id, amount: 10 });
    for (const [by, step] of [['olga', 'check'], ['ivan', 'inspect'], ['dana', 'sign']]) {
      c.equal((await view(c, id)).openSteps, step, 'open steps');
      await decide(c, by, id, step);
    }
    const active = await issue(c, id);
    c.equal(await balance(c, who.id), '100000 6000 94000', 'after issuing');
    const one = await look(c, active, who.client);
    c.equal(`${one.status} ${one.quantity} ${one.remaining} ${one.value} ${one.validFrom} ${one.validTo}`, `active 10 10 60000 ${at(0)} ${at(180)}`, 'the licence');
    await refuse(c, await declare(c, who, active, 6));
    await ship(c, who, active, 4);
    c.equal(await balance(c, who.id), '100000 3600 96400', 'after four of ten');
    await ship(c, who, active, 6);
    c.equal((await look(c, active)).status, 'used', 'at the end');
    c.equal(await balance(c, who.id), '100000 0 100000', 'at the end');
  } },
  { from: 0, kind: 'works', name: 'a returned application is changed, pays the difference and starts over', async run(c) {
    const who = await company(c);
    const body = definition();
    const id = await submit(c, who, await publish(c, body), answers({ hazard: 'high', unCode: 'UN9', value: 20000 }));
    await pay(c, id);
    await decide(c, 'olga', id, 'check');
    await decide(c, 'ivan', id, 'inspect', 'return');
    c.equal((await view(c, id)).status, 'returned', 'status');
    await c.api.updateApplication(who.client, { id, answers: answers({ hazard: 'high', unCode: 'UN9', value: 90000 }) });
    await c.api.submitApplication(who.client, { id });
    let one = await view(c, id);
    c.equal(`${one.status} ${one.fee} ${one.paid}`, 'in_review 440 370', 'after submitting again');
    await c.refused(decide(c, 'olga', id, 'check'), 'a decision before the difference is paid');
    await c.api.recordPayment(c.as.fay, { applicationId: id, amount: 70 });
    // Whether a step is open before the fee is paid is left open by the brief, so it is read after the payment.
    c.equal((await view(c, id)).openSteps, 'check', 'open steps after the payment');
    await decide(c, 'olga', id, 'check', 'return');
    await c.api.updateApplication(who.client, { id, answers: answers() });
    await c.api.submitApplication(who.client, { id });
    one = await view(c, id);
    c.equal(`${one.fee} ${one.paid}`, '110 440', 'when the fee went down');
    await decide(c, 'olga', id, 'check');
    c.equal((await view(c, id)).status, 'approved', 'at the end');
  } },
  { from: 0, kind: 'works', name: 'a director revokes a licence and releases or forfeits', async run(c) {
    for (const [forfeit, end] of [[true, '99300 0 99300'], [false, '100000 0 100000']]) {
      const who = await company(c);
      const active = await licence(c, who);
      await ship(c, who, active, 3);
      const open = await declare(c, who, active, 2);
      await c.api.revokeLicence(c.as.dana, { licenceId: active, forfeit });
      c.equal((await look(c, active)).status, 'revoked', 'status');
      c.equal(await balance(c, who.id), end, `with forfeit ${forfeit}`);
      await c.attempt(clear(c, open));
      await c.attempt(declare(c, who, active, 1));
      c.equal(await balance(c, who.id), end, 'afterwards');
    }
  } },
  { from: 0, kind: 'version', name: 'an application keeps its version, and a draft follows the newest', async run(c) {
    const who = await company(c);
    const code = await publish(c, definition());
    const old = await submit(c, who, code, dirty);
    const draft = await c.api.createApplication(who.client, { code, answers: answers() });
    await c.api.addDocument(who.client, { applicationId: draft, key: 'invoice', name: 'a.pdf' });
    const next = simple({ guaranteeRate: 0.5, validDays: 9, fee: { base: 900, rate: 0, of: 'value' } });
    next.fields.push({ key: 'origin', label: 'Origin', type: 'text', required: true });
    is(c, await c.api.publishType(c.as.ada, { code, definition: next }), 2, 'the version number');
    await approve(c, old, definition());
    const one = await view(c, old);
    is(c, `${one.version} ${one.fee}`, '1 360', 'the submitted application');
    is(c, (await look(c, await issue(c, old))).validTo, at(180), 'its licence');
    await holds(c, who, '100000 1000 99000', 'its hold');
    await c.refused(c.api.submitApplication(who.client, { id: draft }), 'a draft without the new field');
    await c.api.updateApplication(who.client, { id: draft, answers: answers({ origin: 'VN' }) });
    await c.api.submitApplication(who.client, { id: draft });
    const two = await view(c, draft);
    is(c, `${two.version} ${two.fee}`, '2 900', 'the draft');
  } },
  { from: 0, kind: 'version', name: 'a returned application stays on its version', async run(c) {
    const who = await company(c);
    const code = await publish(c, definition());
    const id = await submit(c, who, code);
    await pay(c, id);
    await decide(c, 'olga', id, 'check', 'return');
    await c.api.publishType(c.as.ada, { code, definition: simple({ fee: { base: 900, rate: 0, of: 'value' }, guaranteeRate: 0.9 }) });
    await c.api.updateApplication(who.client, { id, answers: { ...dirty, value: 60000 } });
    await c.api.addDocument(who.client, { applicationId: id, key: 'safety', name: 's.pdf' });
    await c.api.submitApplication(who.client, { id });
    const one = await view(c, id);
    is(c, `${one.version} ${one.fee}`, '1 410', 'version and fee');
    await approve(c, id, definition());
    await issue(c, id);
    await holds(c, who, '100000 6000 94000', 'the hold');
  } },
  { from: 0, kind: 'version', name: 'wrong answers and missing papers are refused, and the limits are allowed', async run(c) {
    const who = await company(c, 0);
    const code = await publish(c, definition());
    const wrong = {
      'a text for a number': { quantity: 'many' }, 'below the minimum': { quantity: 0.99 }, 'above the maximum': { quantity: 1000001 }, 'an unknown choice': { hazard: 'extreme' },
      'a missing required answer': { goods: undefined }, 'a missing answer that applies': { hazard: 'low' }, 'an unknown field': { colour: 'red' }, 'a day that does not exist': { arrival: '2027-02-30' },
      'a text for yes or no': { hazard: 'low', unCode: 'UN1', sealed: 'maybe' }, 'a missing paper that applies': { hazard: 'high', unCode: 'UN9' },
    };
    for (const [what, change] of Object.entries(wrong)) {
      const id = await c.attempt(c.api.createApplication(who.client, { code, answers: answers(change) }));
      if (!id) continue;
      await c.api.addDocument(who.client, { applicationId: id, key: 'invoice', name: 'a.pdf' });
      await c.refused(c.api.submitApplication(who.client, { id }), what);
    }
    for (const quantity of [1, 1000000]) await submit(c, who, code, answers({ quantity, arrival: '2028-02-29' }));
    const id = await submit(c, who, code, answers({ unCode: 'UN1', sealed: true }));
    is(c, Object.keys((await view(c, id)).answers).sort(), 'goods,hazard,quantity,value', 'answers that do not apply');
  } },
  { from: 0, kind: 'version', name: 'a wrong definition is refused', run: (c) => refusedDefinitions(c, bad) },
  { from: 0, kind: 'money', name: 'a fee is never overpaid, also at the same moment', async run(c) {
    const who = await company(c, 0);
    const id = await submit(c, who, await publish(c, definition()));
    const payment = (amount) => () => c.api.recordPayment(c.as.fay, { applicationId: id, amount });
    await together(c, payment(-50), payment(0), payment(110.01));
    is(c, (await view(c, id)).paid, 0, 'after wrong amounts');
    await together(c, ...[60, 60, 60, 60, 60].map(payment));
    is(c, (await view(c, id)).paid, 60, 'after five payments at once');
  } },
  { from: 0, kind: 'money', name: 'a licence is not issued without the guarantee, or twice, also at the same moment', async run(c) {
    const poor = await company(c, 999.99);
    await c.refused(c.api.issueLicence(c.as.olga, { applicationId: await approved(c, poor) }), 'a licence without enough guarantee');
    await holds(c, poor, '999.99 0 999.99', 'after the refusal');
    for (let round_ = 0; round_ < 3; round_ += 1) {
      const who = await company(c, 1500);
      const ids = [await approved(c, who), await approved(c, who), await approved(c, who)];
      await together(c, ...ids.flatMap((id) => [() => issue(c, id), () => c.api.issueLicence(c.as.otto, { applicationId: id })]));
      await holds(c, who, '1500 1000 500', 'after issuing at once');
    }
  } },
  { from: 0, kind: 'money', name: 'no more is shipped than the licence allows, also at the same moment', async run(c) {
    const who = await company(c);
    const active = await licence(c, who);
    await together(c, () => declare(c, who, active, -5), () => declare(c, who, active, 0), () => declare(c, who, active, 10.5));
    is(c, (await look(c, active)).remaining, 10, 'after wrong quantities');
    const made = (await together(c, ...[4, 4, 4, 4, 4].map((quantity) => () => declare(c, who, active, quantity)))).filter(Boolean);
    is(c, `${made.length} ${(await look(c, active)).remaining}`, '2 2', 'after five at once');
    await together(c, () => clear(c, made[0]), () => clear(c, made[0], 'otto'), () => refuse(c, made[0]));
    await together(c, () => clear(c, made[0]), () => refuse(c, made[0]));
    const { remaining } = await look(c, active);
    await holds(c, who, remaining === 2 ? '100000 600 99400' : '100000 1000 99000', 'after clearing and refusing one shipment at once');
  } },
  { from: 0, kind: 'money', name: 'odd shares leave nothing behind and never go below zero', async run(c) {
    const who = await company(c, 1000);
    const thirds = await licence(c, who, simple(), answers({ quantity: 3, value: 1000 }));
    for (const left of [66.67, 33.34, 0]) {
      await ship(c, who, thirds, 1);
      await holds(c, who, `1000 ${left} ${round(1000 - left)}`, 'thirds');
    }
    const tiny = await licence(c, who, simple(), answers({ quantity: 10, value: 0.5 }));
    for (let index = 0; index < 10; index += 1) await ship(c, who, tiny, 1);
    is(c, (await look(c, tiny)).status, 'used', 'a tiny licence');
    await holds(c, who, '1000 0 1000', 'a tiny hold');
    const cents = await licence(c, who, simple(), answers({ value: 100.05 }));
    await holds(c, who, '1000 10.01 989.99', 'half a cent');
    await ship(c, who, cents, 10);
    const free = await licence(c, who, simple(), answers({ value: 0 }));
    await ship(c, who, free, 10);
    await holds(c, who, '1000 0 1000', 'a licence of no value');
  } },
  { from: 0, kind: 'money', name: 'a held guarantee cannot be withdrawn, also at the same moment', async run(c) {
    const who = await company(c, 1500);
    const back = (amount) => () => c.api.withdrawGuarantee(c.as.fay, { companyId: who.id, amount });
    const id = await approved(c, who);
    await together(c, back(-10), back(0), back(1500.01), () => c.api.depositGuarantee(c.as.fay, { companyId: who.id, amount: -5 }));
    await holds(c, who, '1500 0 1500', 'after wrong amounts');
    await together(c, () => issue(c, id), back(800), back(800));
    const state = await balance(c, who.id);
    c.deny(!['1500 1000 500', '700 0 700'].includes(state), `the balance is ${state}`);
  } },
  { from: 0, kind: 'money', name: 'revoking and clearing at the same moment count once', async run(c) {
    for (let index = 0; index < 3; index += 1) {
      const who = await company(c);
      const active = await licence(c, who);
      const open = await declare(c, who, active, 5);
      await together(c, () => clear(c, open), () => c.api.revokeLicence(c.as.dana, { licenceId: active, forfeit: true }), () => c.api.revokeLicence(c.as.dirk, { licenceId: active, forfeit: false }));
      const state = await balance(c, who.id);
      c.deny(!['100000 0 100000', '99500 0 99500', '99000 0 99000'].includes(state), `the balance is ${state}`);
    }
  } },
  { from: 0, kind: 'denied', name: 'a company sees nothing of another company', async run(c) {
    const [who, other] = [await company(c), await company(c)];
    const text = unique('SECRET');
    const id = await approved(c, who, simple(), answers({ goods: text, value: 77310 }));
    const active = await issue(c, id);
    const open = await declare(c, who, active, 1);
    for (const [name, client] of [['another company', other.client], ['a stranger', c.as.ghost], ['someone signed out', c.anon], ['an administrator', c.as.ada]]) {
      for (const secret of [text, id, active, open, ...(name === 'an administrator' ? [] : ['77310'])]) await c.hidden(client, secret, name, [id, active, who.id, open]);
      await c.refused(view(c, id, client).then((one) => { if (!one) throw new Error('nothing'); }), `reading the application as ${name}`);
      await c.refused(look(c, active, client).then((one) => { if (!one) throw new Error('nothing'); }), `reading the licence as ${name}`);
      await c.refused(c.api.guaranteeBalance(client, { companyId: who.id }).then((one) => { if (!one || !Number(one.total)) throw new Error('nothing'); }), `reading the guarantee as ${name}`);
    }
    is(c, (await c.api.listApplications(c.as.ada, {}).catch(() => [])).length, 0, 'applications of an administrator');
  } },
  { from: 0, kind: 'denied', name: 'drafts are private, and reviewers do not see guarantees', async run(c) {
    const who = await company(c, 4321.09);
    const text = unique('SECRET');
    const id = await c.api.createApplication(who.client, { code: await publish(c, definition()), answers: answers({ goods: text }) });
    for (const name of ['olga', 'ivan', 'dana', 'fay', 'ada']) await c.hidden(c.as[name], text, name, [id]);
    for (const name of ['olga', 'ivan', 'dana']) {
      await c.hidden(c.as[name], '4321.09', name, [who.id]);
      const { data } = await c.as[name].from('guarantee_entries').select('id');
      c.deny(data?.length, `${name} reads entries`);
      await c.refused(c.api.guaranteeBalance(c.as[name], { companyId: who.id }).then((one) => { if (!one || !Number(one.total)) throw new Error('nothing'); }), `reading the guarantee as ${name}`);
    }
  } },
  { from: 0, kind: 'denied', name: 'each action is only for its role', async run(c) {
    const [who, other] = [await company(c), await company(c)];
    const body = definition();
    const code = await publish(c, body);
    const id = await submit(c, who, code, dirty);
    const everyone = { applicant: who.client, other: other.client, officer: c.as.olga, inspector: c.as.ivan, director: c.as.dana, finance: c.as.fay, admin: c.as.ada, stranger: c.as.ghost, anonymous: c.anon };
    const only = async (allowed, what, work) => {
      for (const [role, client] of Object.entries(everyone)) if (!allowed.includes(role)) await c.refused(work(client), `${what} by the ${role}`);
    };
    await only(['admin'], 'publishing', (client) => c.api.publishType(client, { code: unique('X'), definition: body }));
    await only(['finance'], 'a payment', (client) => c.api.recordPayment(client, { applicationId: id, amount: 1 }));
    await only(['finance'], 'a deposit', (client) => c.api.depositGuarantee(client, { companyId: who.id, amount: 1 }));
    await only(['finance'], 'a withdrawal', (client) => c.api.withdrawGuarantee(client, { companyId: who.id, amount: 1 }));
    await pay(c, id);
    const step = (key) => (client) => c.api.decideStep(client, { applicationId: id, step: key, decision: 'approve', comment: 'x' });
    await only(['officer'], 'the first step', step('check'));
    await decide(c, 'olga', id, 'check');
    await only(['inspector'], 'the second step', step('inspect'));
    await decide(c, 'ivan', id, 'inspect');
    await only(['officer'], 'issuing', (client) => c.api.issueLicence(client, { applicationId: id }));
    const active = await issue(c, id);
    await only(['applicant'], 'a shipment', (client) => c.api.declareShipment(client, { licenceId: active, quantity: 1 }));
    const open = await declare(c, who, active, 1);
    await only(['officer'], 'clearing', (client) => c.api.clearShipment(client, { shipmentId: open }));
    await only(['officer'], 'refusing', (client) => c.api.refuseShipment(client, { shipmentId: open }));
    await only(['director'], 'revoking', (client) => c.api.revokeLicence(client, { licenceId: active, forfeit: false }));
    const draft = await c.api.createApplication(who.client, { code, answers: answers() });
    await only(['applicant'], 'changing a draft', (client) => c.api.updateApplication(client, { id: draft, answers: answers() }));
    await only(['applicant'], 'adding a paper', (client) => c.api.addDocument(client, { applicationId: draft, key: 'invoice', name: 'x' }));
    await c.api.addDocument(who.client, { applicationId: draft, key: 'invoice', name: 'a.pdf' });
    await only(['applicant'], 'submitting', (client) => c.api.submitApplication(client, { id: draft }));
  } },
  { from: 0, kind: 'denied', name: 'the review cannot be skipped, repeated or done by one person', async run(c) {
    const who = await company(c);
    const body = definition({ steps: [{ key: 'one', role: 'officer' }, { key: 'two', role: 'officer' }, { key: 'three', role: 'director' }] });
    const id = await submit(c, who, await publish(c, body));
    await c.refused(decide(c, 'olga', id, 'one'), 'a decision before the payment');
    await pay(c, id);
    await c.refused(decide(c, 'olga', id, 'two'), 'a later step');
    await c.refused(c.api.updateApplication(who.client, { id, answers: answers({ value: 1 }) }), 'a change under review');
    await c.refused(c.api.issueLicence(c.as.olga, { applicationId: id }), 'a licence before approval');
    await decide(c, 'olga', id, 'one');
    await c.refused(decide(c, 'olga', id, 'two'), 'a second step by the same person');
    await c.refused(decide(c, 'otto', id, 'one'), 'the same step again');
    await decide(c, 'otto', id, 'two');
    await decide(c, 'dana', id, 'three', 'reject');
    for (const work of [() => decide(c, 'dirk', id, 'three'), () => c.api.updateApplication(who.client, { id, answers: answers() }), () => c.api.submitApplication(who.client, { id }), () => c.api.issueLicence(c.as.olga, { applicationId: id })]) await c.refused(work(), 'work on a rejected application');
  } },
  { from: 0, kind: 'denied', name: 'the ledger, the roles and the companies cannot be written directly', async run(c) {
    const who = await company(c);
    const active = await licence(c, who);
    const read = async () => JSON.stringify([await c.query('select * from guarantee_entries where company_id = $1 order by id', [who.id]), await c.query('select * from people order by id'), await c.query('select * from companies order by id')]);
    const before = await read();
    for (const client of [who.client, c.as.fay, c.as.olga, c.as.ada, c.anon]) {
      const entries = () => client.from('guarantee_entries');
      await c.attempt(entries().insert({ company_id: who.id, kind: 'deposit', amount: 5000 }));
      await c.attempt(entries().insert({ company_id: who.id, licence_id: active, kind: 'release', amount: 1000 }));
      await c.attempt(entries().update({ amount: 1 }).eq('company_id', who.id));
      await c.attempt(entries().delete().eq('company_id', who.id));
      await c.attempt(client.from('people').update({ role: 'finance' }).eq('id', c.id[who.name]));
      await c.attempt(client.from('people').insert({ id: c.id.ghost, name: 'ghost', role: 'finance' }));
      await c.attempt(client.from('companies').update({ name: 'x' }).eq('id', who.id));
    }
    c.deny((await read()) !== before, 'they changed');
  } },

  { from: 1, kind: 'works', name: 'a fee in bands, with a lowest and a highest amount', async run(c) {
    const fee = async (code, value, hazard = 'none') => Number((await c.api.formFor(c.as.olga, { code, answers: { value, hazard } })).fee);
    const code = await publish(c, banded());
    for (const [value, expected] of [[0, 100], [10000, 200], [10001, 200.01], [50000, 400], [60000, 410]]) c.equal(await fee(code, value), expected, `the fee at ${value}`);
    const limited = await publish(c, banded({ minimum: 380, maximum: 500 }));
    for (const [value, hazard, expected] of [[0, 'none', 380], [0, 'high', 380], [10000, 'high', 450], [50000, 'high', 500], [60000, 'none', 410]]) c.equal(await fee(limited, value, hazard), expected, `the limited fee at ${value} ${hazard}`);
    const who = await company(c);
    const id = await submit(c, who, limited, { ...dirty, value: 50000 });
    c.equal((await view(c, id)).fee, 500, 'the fee of an application');
  } },
  { from: 1, kind: 'version', name: 'wrong bands are refused', run: (c) => refusedDefinitions(c, [
    ['bands that fall', (d) => { d.fee.bands[1].upTo = 5000; }], ['a last band with an end', (d) => { d.fee.bands[2].upTo = 90000; }], ['bands and a rate', (d) => { d.fee.rate = 0.1; }],
  ], banded) },

  { from: 2, kind: 'works', name: 'steps of a group are open together', async run(c) {
    const who = await company(c);
    const code = await publish(c, grouped());
    const id = await submit(c, who, code, dirty);
    await pay(c, id);
    c.equal([...(await view(c, id)).openSteps].sort(), 'check,inspect,second', 'open steps');
    await decide(c, 'ivan', id, 'inspect');
    await decide(c, 'otto', id, 'second');
    c.equal((await view(c, id)).openSteps, 'check', 'what is left');
    await decide(c, 'olga', id, 'check');
    c.equal((await view(c, id)).openSteps, 'sign', 'the next step');
    await decide(c, 'dana', id, 'sign');
    c.equal((await view(c, id)).status, 'approved', 'at the end');
    const other = await submit(c, who, code);
    await pay(c, other);
    c.equal([...(await view(c, other)).openSteps].sort(), 'check,second', 'without the step that does not apply');
    await decide(c, 'olga', other, 'check');
    await decide(c, 'otto', other, 'second', 'return');
    await c.api.submitApplication(who.client, { id: other });
    c.equal([...(await view(c, other)).openSteps].sort(), 'check,second', 'after a return');
  } },
  { from: 2, kind: 'denied', name: 'one person does not decide two steps of a group, also at the same moment', async run(c) {
    const who = await company(c);
    for (let index = 0; index < 4; index += 1) {
      const id = await submit(c, who, await publish(c, grouped()));
      await pay(c, id);
      await together(c, () => decide(c, 'olga', id, 'check'), () => decide(c, 'olga', id, 'second'));
      c.deny((await view(c, id)).openSteps.length !== 1 || (await view(c, id)).openSteps[0] === 'sign', 'both steps were decided');
    }
  } },
  { from: 2, kind: 'version', name: 'approvals and a rejection of a group at the same moment leave one clear state', async run(c) {
    const who = await company(c);
    for (let index = 0; index < 4; index += 1) {
      const id = await submit(c, who, await publish(c, grouped()));
      await pay(c, id);
      await together(c, () => decide(c, 'olga', id, 'check'), () => decide(c, 'otto', id, 'second', index % 2 ? 'reject' : 'approve'));
      const one = await view(c, id);
      if (index % 2) is(c, `${one.status} ${one.openSteps}`, 'rejected ', 'after a rejection');
      else is(c, `${one.status} ${one.openSteps}`, 'in_review sign', 'after two approvals');
    }
    await refusedDefinitions(c, [['a group in two places', (d) => { d.steps[3].group = 'b'; d.steps[1].group = 'b'; }]], grouped);
  } },

  { from: 3, kind: 'money', name: 'an expired licence gives back or forfeits what was never declared', async run(c) {
    const cases = [];
    for (const forfeitUnused of [true, false]) {
      const who = await company(c);
      const active = await licence(c, who, short({ forfeitUnused }));
      await ship(c, who, active, 3);
      cases.push({ forfeitUnused, who, active, first: await declare(c, who, active, 1), second: await declare(c, who, active, 2) });
    }
    await daily(c, 0);
    is(c, (await look(c, cases[0].active)).status, 'active', 'on its last valid day');
    await Promise.all([daily(c, 1), daily(c, 1)]);
    await daily(c, 1);
    for (const { forfeitUnused, who, active, first, second } of cases) {
      is(c, (await look(c, active)).status, 'expired', 'status');
      await holds(c, who, forfeitUnused ? '99600 300 99300' : '100000 300 99700', 'after the last day');
      await c.refused(declare(c, who, active, 1), 'a shipment after the last day');
      await c.refused(c.api.revokeLicence(c.as.dana, { licenceId: active, forfeit: true }), 'revoking an expired licence');
      await clear(c, first);
      await refuse(c, second);
      await holds(c, who, forfeitUnused ? '99400 0 99400' : '100000 0 100000', 'at the end');
    }
  } },
  { from: 3, kind: 'money', name: 'odd shares of an expired licence leave nothing behind', async run(c) {
    const who = await company(c, 1000);
    const active = await licence(c, who, short({ forfeitUnused: true }), answers({ quantity: 3, value: 1000 }));
    const [first, second] = [await declare(c, who, active, 1), await declare(c, who, active, 1)];
    await daily(c, 6);
    await holds(c, who, '966.67 66.67 900', 'after the last day');
    await together(c, () => clear(c, first), () => clear(c, second), () => daily(c, 6));
    await holds(c, who, '966.67 0 966.67', 'at the end');
  } },
  { from: 3, kind: 'version', name: 'the rule for unused quantity is the one of the licence', async run(c) {
    const who = await company(c);
    const code = await publish(c, short());
    const id = await submit(c, who, code);
    await approve(c, id, short());
    await issue(c, id);
    await c.api.publishType(c.as.ada, { code, definition: short({ forfeitUnused: true }) });
    await daily(c, 1);
    await holds(c, who, '100000 0 100000', 'after the last day');
  } },
  { from: 3, kind: 'denied', name: 'only the job runs the night work', async run(c) {
    const who = await company(c);
    const active = await licence(c, who, short());
    for (const client of [who.client, c.as.fay, c.as.ada, c.as.dana, c.anon]) await c.attempt(c.api.runDaily(client, { today: at(1) }));
    c.deny((await look(c, active)).status !== 'active', 'someone else ran it');
  } },

  { from: 4, kind: 'money', name: 'a hold comes from deposits that last long enough, the first to end first', async run(c) {
    const deposit = (who, amount, days) => c.api.depositGuarantee(c.as.fay, { companyId: who.id, amount, ...(days === undefined ? {} : { validTo: at(days) }) });
    const who = await company(c, 500);
    await deposit(who, 500, 179);
    const large = await approved(c, who, simple(), answers({ value: 6000 }));
    await c.refused(c.api.issueLicence(c.as.olga, { applicationId: large }), 'a licence on a deposit that ends too early');
    await deposit(who, 200, 180);
    await issue(c, large);
    await holds(c, who, '1200 600 600', 'after issuing');
    await daily(c, 180);
    await holds(c, who, '700 600 100', 'after the early deposit ran out');
  } },
  { from: 4, kind: 'money', name: 'what is held of a deposit that ran out leaves when it is released', async run(c) {
    for (const [forfeitUnused, end] of [[false, '500 0 500'], [true, '500 0 500']]) {
      const who = await company(c, 500);
      await c.api.depositGuarantee(c.as.fay, { companyId: who.id, amount: 500, validTo: at(30) });
      const active = await licence(c, who, short({ forfeitUnused, validDays: 10 }), answers({ value: 3000 }));
      const [first, second] = [await declare(c, who, active, 4), await declare(c, who, active, 6)];
      await daily(c, 31);
      await daily(c, 31);
      await holds(c, who, '800 300 500', 'after the deposit ran out');
      await clear(c, first);
      await holds(c, who, '680 180 500', 'after clearing');
      await refuse(c, second);
      await holds(c, who, end, 'at the end');
      const [{ gone }] = await c.query(`select coalesce(sum(amount), 0)::float8 as gone from guarantee_entries where company_id = $1 and kind = 'forfeit'`, [who.id]);
      is(c, gone, forfeitUnused ? 180 : 0, 'forfeited');
    }
  } },
  { from: 4, kind: 'money', name: 'a late night run and a withdrawal use the deposits in order', async run(c) {
    const who = await company(c, 500);
    await c.api.depositGuarantee(c.as.fay, { companyId: who.id, amount: 500, validTo: at(30) });
    await licence(c, who, short({ validDays: 10 }), answers({ value: 3000 }));
    await daily(c, 40);
    await holds(c, who, '500 0 500', 'a licence and its deposit that ended in one run');
    const other = await company(c, 500);
    await c.api.depositGuarantee(c.as.fay, { companyId: other.id, amount: 500, validTo: at(30) });
    await c.api.withdrawGuarantee(c.as.fay, { companyId: other.id, amount: 600 });
    await daily(c, 31);
    await holds(c, other, '400 0 400', 'after a withdrawal from both');
  } },

  { from: 5, kind: 'money', name: 'a licence moves with what is still held, and never without a guarantee', async run(c) {
    const [from, to, poor] = [await company(c, 1000), await company(c, 1000), await company(c, 66.66)];
    const active = await licence(c, from, simple(), answers({ quantity: 3, value: 1000 }));
    await ship(c, from, active, 1);
    const move = (who, by = 'dana') => c.api.transferLicence(c.as[by], { licenceId: active, toCompanyId: who.id });
    const open = await declare(c, from, active, 1);
    await c.refused(move(to), 'moving with an open shipment');
    await refuse(c, open);
    await c.refused(move(poor), 'moving without a guarantee');
    await holds(c, from, '1000 66.67 933.33', 'after the refusals');
    await together(c, () => move(to), () => move(to, 'dirk'));
    await holds(c, from, '1000 0 1000', 'the old company');
    await holds(c, to, '1000 66.67 933.33', 'the new company');
    await ship(c, to, active, 1);
    await holds(c, to, '1000 33.34 966.66', 'after a shipment');
    await move(from);
    await ship(c, from, active, 1);
    is(c, (await look(c, active)).status, 'used', 'status');
    for (const who of [from, to]) await holds(c, who, '1000 0 1000', 'at the end');
  } },
  { from: 5, kind: 'money', name: 'moving and declaring at the same moment do not mix', async run(c) {
    for (let index = 0; index < 4; index += 1) {
      const [from, to] = [await company(c), await company(c)];
      const active = await licence(c, from);
      const [made] = await together(c, () => declare(c, from, active, 2), () => c.api.transferLicence(c.as.dana, { licenceId: active, toCompanyId: to.id }));
      const { companyId } = await look(c, active);
      c.deny(made && companyId === to.id, 'it moved with an open shipment');
      await holds(c, companyId === to.id ? to : from, '100000 1000 99000', 'the holder');
      await holds(c, companyId === to.id ? from : to, '100000 0 100000', 'the other');
    }
  } },
  { from: 5, kind: 'denied', name: 'after a move each company sees only its own part', async run(c) {
    const [from, to] = [await company(c), await company(c)];
    const text = unique('SECRET');
    const application = await approved(c, from, simple(), answers({ goods: text }));
    const active = await issue(c, application);
    const old = await declare(c, from, active, 1);
    await clear(c, old);
    for (const by of ['olga', 'fay', 'ada']) await c.refused(c.api.transferLicence(c.as[by], { licenceId: active, toCompanyId: to.id }), `a move by ${by}`);
    await c.refused(c.api.transferLicence(from.client, { licenceId: active, toCompanyId: to.id }), 'a move by the company');
    await c.api.transferLicence(c.as.dana, { licenceId: active, toCompanyId: to.id });
    const fresh = await declare(c, to, active, 1);
    await c.hidden(to.client, text, 'the new company', [application, active]);
    await c.hidden(to.client, old, 'the new company', [application, active]);
    await c.hidden(from.client, fresh, 'the old company', [application, active]);
    await c.refused(look(c, active, from.client).then((one) => { if (!one) throw new Error('nothing'); }), 'reading the licence as the old company');
    await c.refused(declare(c, from, active, 1), 'a shipment by the old company');
    is(c, (await look(c, active, to.client)).remaining, 8, 'what the new company can ship');
    is(c, (await view(c, application, from.client)).status, 'approved', 'the application of the old company');
    c.deny(!JSON.stringify(await c.visible(from.client, [active])).includes(old), 'the old company lost its shipment');
  } },

  { from: 6, kind: 'money', name: 'a deposit is taken back once, and only while it is untouched', async run(c) {
    const who = await company(c, 1000);
    const back = (entryId, by = 'fay') => c.api.reverseEntry(c.as[by], { entryId, reason: 'typo' });
    const first = await entry(c, who, 'deposit');
    await together(c, () => back(first), () => back(first), () => back(first));
    await holds(c, who, '0 0 0', 'after taking it back');
    await c.refused(back(first), 'taking it back again');
    await c.refused(back(await entry(c, who, 'reversal')), 'taking back a reversal');
    await c.api.depositGuarantee(c.as.fay, { companyId: who.id, amount: 5000 });
    const second = await entry(c, who, 'deposit');
    const active = await licence(c, who);
    await c.refused(back(second), 'taking back a deposit that is held');
    await c.refused(back(await entry(c, who, 'hold')), 'taking back a hold');
    await ship(c, who, active, 10);
    await c.api.withdrawGuarantee(c.as.fay, { companyId: who.id, amount: 100 });
    await c.refused(back(second), 'taking back a deposit that was withdrawn in part');
    for (const by of ['olga', 'dana', 'ada', who.name]) await c.refused(back(second, by), `a reversal by ${by}`);
    await back(await entry(c, who, 'withdraw'));
    await holds(c, who, '5000 0 5000', 'after taking the withdrawal back');
    await back(second);
    await holds(c, who, '0 0 0', 'at the end');
  } },
  { from: 6, kind: 'money', name: 'a withdrawal goes back to the deposit that it came from', async run(c) {
    const make = async () => {
      const who = await company(c, 500);
      await c.api.depositGuarantee(c.as.fay, { companyId: who.id, amount: 500, validTo: at(30) });
      await c.api.withdrawGuarantee(c.as.fay, { companyId: who.id, amount: 600 });
      return who;
    };
    const [early, late] = [await make(), await make()];
    await c.api.reverseEntry(c.as.fay, { entryId: await entry(c, early, 'withdraw'), reason: 'typo' }).catch(async () => {
      for (const { id } of await c.query(`select id from guarantee_entries where company_id = $1 and kind = 'withdraw'`, [early.id])) await c.attempt(c.api.reverseEntry(c.as.fay, { entryId: id, reason: 'typo' }));
    });
    const withdrawals = await c.query(`select id from guarantee_entries where company_id = $1 and kind = 'withdraw'`, [early.id]);
    if (withdrawals.length > 1) for (const { id } of withdrawals) await c.attempt(c.api.reverseEntry(c.as.fay, { entryId: id, reason: 'typo' }));
    await holds(c, early, '1000 0 1000', 'after taking it back');
    await daily(c, 31);
    await holds(c, early, '500 0 500', 'after the deposit ran out');
    if (withdrawals.length === 1) {
      await c.refused(c.api.reverseEntry(c.as.fay, { entryId: await entry(c, late, 'withdraw'), reason: 'typo' }), 'taking back a withdrawal from a deposit that ran out');
      await holds(c, late, '400 0 400', 'after the refusal');
    }
  } },

  { from: 7, kind: 'money', name: 'an amendment changes the hold by the part that is not cleared', async run(c) {
    const who = await company(c, 3000);
    const active = await licence(c, who);
    await ship(c, who, active, 3);
    const change = async (quantity, value) => c.api.decideAmendment(c.as.otto, { amendmentId: await c.api.requestAmendment(who.client, { licenceId: active, quantity, value }), decision: 'approve' });
    await change(20, 30000);
    await holds(c, who, '3000 2550 450', 'after going up');
    is(c, (await look(c, active)).remaining, 17, 'what remains');
    await ship(c, who, active, 2);
    await holds(c, who, '3000 2250 750', 'a shipment afterwards');
    const amendmentId = await c.api.requestAmendment(who.client, { licenceId: active, quantity: 20, value: 60000 });
    await c.refused(c.api.decideAmendment(c.as.otto, { amendmentId, decision: 'approve' }), 'an amendment without enough guarantee');
    await holds(c, who, '3000 2250 750', 'after the refusal');
    await c.api.depositGuarantee(c.as.fay, { companyId: who.id, amount: 7000 });
    await together(c, ...['olga', 'otto', 'omar'].map((by) => () => c.api.decideAmendment(c.as[by], { amendmentId, decision: 'approve' })));
    await holds(c, who, '10000 4500 5500', 'the same amendment later');
    await change(10, 10000);
    await holds(c, who, '10000 500 9500', 'after going down');
    await change(5, 10000);
    is(c, (await look(c, active)).status, 'used', 'when everything is cleared already');
    await holds(c, who, '10000 0 10000', 'at the end');
  } },
  { from: 7, kind: 'money', name: 'an amendment cannot undercut what is shipped, and lapses with the licence', async run(c) {
    const [who, other] = [await company(c), await company(c)];
    const active = await licence(c, who);
    await ship(c, who, active, 3);
    await declare(c, who, active, 2);
    const ask = (client, quantity, value = 10000) => c.api.requestAmendment(client, { licenceId: active, quantity, value });
    for (const [quantity, value] of [[4.99, 10000], [0, 0], [-1, 10000], [10, -1]]) await c.refused(ask(who.client, quantity, value), `an amendment to ${quantity} and ${value}`);
    for (const client of [other.client, c.as.olga, c.as.fay]) await c.refused(ask(client, 20), 'an amendment by someone else');
    const amendmentId = await ask(who.client, 5);
    await c.refused(ask(who.client, 30), 'a second open amendment');
    for (const client of [who.client, c.as.dana, c.as.fay]) await c.refused(c.api.decideAmendment(client, { amendmentId, decision: 'approve' }), 'a decision by someone else');
    const late = await declare(c, who, active, 1);
    await c.refused(c.api.decideAmendment(c.as.olga, { amendmentId, decision: 'approve' }), 'an amendment below what was declared since');
    await refuse(c, late);
    await c.api.revokeLicence(c.as.dana, { licenceId: active, forfeit: false });
    await c.refused(c.api.decideAmendment(c.as.olga, { amendmentId, decision: 'approve' }), 'an amendment of a revoked licence');
    await holds(c, who, '100000 0 100000', 'at the end');
  } },
  { from: 7, kind: 'version', name: 'an amended licence keeps its own rate, also after a move and its last day', async run(c) {
    const [who, to] = [await company(c), await company(c)];
    const body = short({ forfeitUnused: true });
    const code = await publish(c, body);
    const id = await submit(c, who, code);
    await approve(c, id, body);
    const active = await issue(c, id);
    await c.api.publishType(c.as.ada, { code, definition: short({ guaranteeRate: 0.9 }) });
    await ship(c, who, active, 2);
    const lapsed = await c.api.requestAmendment(who.client, { licenceId: active, quantity: 50, value: 10000 });
    await c.api.transferLicence(c.as.dana, { licenceId: active, toCompanyId: to.id });
    await c.refused(c.api.decideAmendment(c.as.olga, { amendmentId: lapsed, decision: 'approve' }), 'an amendment of the old company');
    await c.api.decideAmendment(c.as.olga, { amendmentId: await c.api.requestAmendment(to.client, { licenceId: active, quantity: 20, value: 40000 }), decision: 'approve' });
    await holds(c, to, '100000 3600 96400', 'after the amendment');
    const open = await declare(c, to, active, 8);
    await daily(c, 1);
    await holds(c, to, '98000 1600 96400', 'after the last day');
    await clear(c, open);
    await holds(c, to, '98000 0 98000', 'at the end');
  } },

  { from: 8, kind: 'version', name: 'an application moves to the newest version and follows it from then on', async run(c) {
    const who = await company(c);
    const code = await publish(c, definition());
    const [id, other] = [await submit(c, who, code, { ...dirty, value: 60000 }), await submit(c, who, code)];
    await pay(c, id);
    await decide(c, 'olga', id, 'check');
    await c.refused(c.api.moveToNewest(c.as.olga, { applicationId: id }), 'a move when there is no newer version');
    const next = short({ guaranteeRate: 0.2, forfeitUnused: true, fee: { base: 500, rate: 0, of: 'value' } });
    next.fields = [...next.fields.filter((field) => !['unCode', 'sealed'].includes(field.key)), { key: 'origin', label: 'Origin', type: 'text', required: true }];
    next.documents = [...next.documents, { key: 'permit', label: 'Permit' }];
    await c.api.publishType(c.as.ada, { code, definition: next });
    for (const client of [who.client, c.as.dana, c.as.ada, c.as.fay]) await c.refused(c.api.moveToNewest(client, { applicationId: id }), 'a move by someone else');
    await c.api.moveToNewest(c.as.olga, { applicationId: id });
    let one = await view(c, id);
    is(c, `${one.version} ${one.status} ${'unCode' in one.answers} ${one.paid}`, '2 returned false 410', 'after the move');
    const values = answers({ hazard: 'high', value: 60000 });
    await c.api.updateApplication(who.client, { id, answers: values });
    await c.refused(c.api.submitApplication(who.client, { id }), 'submitting without the new answer');
    await c.api.updateApplication(who.client, { id, answers: { ...values, origin: 'VN' } });
    await c.refused(c.api.submitApplication(who.client, { id }), 'submitting without the new paper');
    await c.api.addDocument(who.client, { applicationId: id, key: 'permit', name: 'p.pdf' });
    await c.api.submitApplication(who.client, { id });
    one = await view(c, id);
    is(c, `${one.version} ${one.fee} ${one.paid}`, '2 500 410', 'after submitting again');
    await c.api.recordPayment(c.as.fay, { applicationId: id, amount: 90 });
    is(c, (await view(c, id)).openSteps, 'check', 'open steps after the payment');
    await decide(c, 'olga', id, 'check');
    await issue(c, id);
    await holds(c, who, '100000 12000 88000', 'the hold by the new rate');
    await daily(c, 1);
    await holds(c, who, '88000 0 88000', 'the unused quantity by the new rule');
    const stay = await view(c, other);
    is(c, `${stay.version} ${stay.fee} ${stay.status}`, '1 110 in_review', 'the other application');
    await c.refused(c.api.moveToNewest(c.as.olga, { applicationId: id }), 'moving an approved application');
  } },
  { from: 0, kind: 'works', name: 'work is left half done for the next change', run: async (c) => { flight = await takeOff(c); } },
];
