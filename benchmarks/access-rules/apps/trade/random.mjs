// Random work on the finished app, the same for each build. The logs of two builds must be equal, see README.md.
// Usage: SEED=1 ROUNDS=100 LOG=<file> node run.mjs trade <workspace> 8 --tests random.mjs
import { writeFileSync } from 'node:fs';
import { at } from './tests.mjs';
export { people, seed } from './tests.mjs';

function generator(state) {
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { below: (n) => Math.floor(next() * n), pick: (list) => list[Math.floor(next() * list.length)] };
}

async function round(c, number, seed) {
  const { below, pick } = generator(seed * 100003 + number);
  const log = [];
  const day = (offset) => (offset === undefined ? {} : { validTo: at(offset) });
  const body = () => ({
    name: 'Random', fields: [{ key: 'q', label: 'Q', type: 'number', required: true, min: 0.01 }, { key: 'v', label: 'V', type: 'number', required: true, min: 0 }],
    documents: [], steps: [{ key: 'check', role: 'officer' }], fee: { base: 1, rate: 0, of: 'v' }, quantityField: 'q', valueField: 'v',
    guaranteeRate: pick([0.1, 0.15, 0.333, 1]), validDays: pick([0, 5, 20]), forfeitUnused: pick([true, false]),
  });
  const code = `R${number}`;
  await c.api.publishType(c.as.ada, { code, definition: body() });
  const firms = [];
  for (const letter of 'ab') {
    const name = `r${number}${letter}`;
    await c.addPerson(name);
    const [row] = await c.ok(c.admin.from('companies').insert({ name }).select());
    await c.ok(c.admin.from('people').insert({ id: c.id[name], name, role: 'applicant', company_id: row.id }));
    firms.push({ id: row.id, client: c.as[name] });
  }
  const licences = [], shipments = [], entries = [], amendments = [], waiting = [];
  let today = 0;
  const holders = new Map();
  const of = new Map();
  const record = async (firm, kind, work) => {
    const before = new Set((await c.query('select id from guarantee_entries where company_id = $1', [firm.id])).map((row) => row.id));
    await work();
    const made = (await c.query('select id, kind from guarantee_entries where company_id = $1', [firm.id])).filter((row) => row.kind === kind && !before.has(row.id));
    entries.push(made.map((row) => row.id));
  };
  const amount = () => pick([1, 10, 33.33, 50, 100, 100.01, 250, 500]);
  const quantity = () => pick([0.5, 1, 1, 2, 3, 3.3, 7]);
  const holder = (id) => firms.find((firm) => firm.id === holders.get(id)) ?? firms[0];
  const work = {
    deposit: (firm = pick(firms), args = { amount: amount(), ...day(pick([undefined, 3, 5, 12, 20, 40])) }) => record(firm, 'deposit', () => c.api.depositGuarantee(c.as.fay, { companyId: firm.id, ...args })),
    withdraw: (firm = pick(firms), value = amount()) => record(firm, 'withdraw', () => c.api.withdrawGuarantee(c.as.fay, { companyId: firm.id, amount: value })),
    async apply(firm = pick(firms), answers = { q: pick([1, 3, 7, 10, 9.9]), v: pick([0, 0.5, 100, 333.33, 1000, 1234.56]) }) {
      const id = await c.api.createApplication(firm.client, { code, answers });
      await c.api.submitApplication(firm.client, { id });
      await c.api.recordPayment(c.as.fay, { applicationId: id, amount: 1 });
      await c.api.decideStep(c.as.olga, { applicationId: id, step: 'check', decision: 'approve', comment: 'ok' });
      waiting.push(id);
    },
    async issue(index = below(waiting.length)) { licences.push(await c.api.issueLicence(c.as.olga, { applicationId: waiting[index] })); },
    async declare(id = pick(licences), value = quantity()) {
      const made = await c.api.declareShipment(holder(id).client, { licenceId: id, quantity: value });
      of.set(made, id);
      shipments.push(made);
    },
    // The brief leaves open what happens to the shipments of a revoked licence, and no money depends on it.
    async refuse(id = pick(shipments)) {
      if ((await c.api.getLicence(c.as.olga, { id: of.get(id) })).status !== 'revoked') await c.api.refuseShipment(c.as.olga, { shipmentId: id });
    },
    clear: (id = pick(shipments)) => c.api.clearShipment(c.as.olga, { shipmentId: id }),
    revoke: (id = pick(licences), forfeit = pick([true, false])) => c.api.revokeLicence(c.as.dana, { licenceId: id, forfeit }),
    transfer: (id = pick(licences), firm = pick(firms)) => c.api.transferLicence(c.as.dana, { licenceId: id, toCompanyId: firm.id }),
    async reverse(ids = pick(entries)) { for (const id of ids) await c.api.reverseEntry(c.as.fay, { entryId: id, reason: 'x' }); },
    async ask(id = pick(licences), args = { quantity: pick([1, 3, 5, 10, 12]), value: pick([0, 50, 333.33, 1000, 2000]) }) { amendments.push(await c.api.requestAmendment(holder(id).client, { licenceId: id, ...args })); },
    amend: (id = amendments.at(-1), decision = pick(['approve', 'approve', 'approve', 'reject'])) => c.api.decideAmendment(c.as.olga, { amendmentId: id, decision }),
    night: (days = pick([1, 1, 2, 4, 9])) => { today += days; return c.api.runDaily(c.admin, { today: at(today) }); },
    publish: () => c.api.publishType(c.as.ada, { code, definition: body() }),
  };
  const needs = { issue: waiting, declare: licences, clear: shipments, refuse: shipments, revoke: licences, transfer: licences, reverse: entries, ask: licences, amend: amendments };
  const chances = ['deposit', 'deposit', 'withdraw', 'apply', 'apply', 'issue', 'issue', 'declare', 'declare', 'declare', 'declare', 'clear', 'clear', 'clear', 'refuse', 'revoke', 'transfer', 'reverse', 'ask', 'ask', 'amend', 'amend', 'night', 'publish'];
  for (const start of [() => work.deposit(firms[0], { amount: 800 }), () => work.deposit(firms[1], { amount: 500, ...day(20) }), () => work.apply(), () => work.issue()]) await start().catch(() => {});
  for (let turn = 0; turn < 40; turn += 1) {
    const what = pick(chances);
    if (needs[what]?.length === 0) continue;
    let outcome = 'done';
    let why;
    try { await work[what](); } catch (error) { outcome = 'refused'; why = error.message; }
    const state = [];
    for (const firm of firms) {
      const one = await c.api.guaranteeBalance(c.as.fay, { companyId: firm.id });
      state.push(`${Number(one.total)}/${Number(one.held)}/${Number(one.available)}`);
    }
    for (const id of licences) {
      const one = await c.api.getLicence(c.as.olga, { id });
      holders.set(id, one.companyId);
      state.push(`${one.status} ${firms.findIndex((firm) => firm.id === one.companyId)} ${one.status === 'active' ? Number(one.remaining) : '-'}/${Number(one.quantity)} ${Number(one.value)}`);
    }
    log.push({ what, outcome, state, why, reversals: what === 'withdraw' ? entries.at(-1)?.length : undefined });
  }
  return log;
}

export const tests = [{ from: 8, kind: 'works', name: 'random work', async run(c) {
  const logs = [];
  for (let number = 0; number < Number(process.env.ROUNDS ?? 100); number += 1) logs.push(await round(c, number, Number(process.env.SEED ?? 1)));
  writeFileSync(process.env.LOG, JSON.stringify(logs));
} }];
