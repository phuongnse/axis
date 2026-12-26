// Runs the hidden tests of one app against each step of a built workspace, on its local Supabase.
// Usage: node run.mjs <app> <workspace> <last step> [--open] [--json <file>]
// The workspace holds a git tag step-<n> for each step. --open switches row level security and the
// app's own triggers off before the tests of the last step, which shows that the tests notice an unprotected database.
import { execFile } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

const [app, workspaceArgument, lastArgument, ...flags] = process.argv.slice(2);
const workspace = resolve(workspaceArgument);
const last = Number(lastArgument);
const open = flags.includes('--open');
const run = promisify(execFile);
const option = (name) => (flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined);
// --last-only skips the tests of the steps before the last.
// --tests runs another file than tests.mjs. --sql runs a file before the tests of the last step, to break the app on purpose.
const { people, seed, legacy, tests, check, snapshot } = await import(`./apps/${app}/${option('--tests') ?? 'tests.mjs'}`);

class Violation extends Error {}

const checkouts = [];
async function checkout(step) {
  const folder = mkdtempSync(join(tmpdir(), `${app}-step-${step}-`));
  checkouts.push(folder);
  await run('git', ['clone', '-q', '--branch', `step-${step}`, workspace, folder]);
  symlinkSync(join(workspace, 'node_modules'), join(folder, 'node_modules'));
  return folder;
}

async function supabase(folder, ...args) {
  const { stdout } = await run('npx', ['supabase', ...args], { cwd: folder, maxBuffer: 1 << 26 });
  return stdout;
}

function token(secret, user) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: 'supabase-demo', aud: 'authenticated', role: 'authenticated', sub: user.id, email: user.email, iat: now, exp: now + 3600 };
  const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part(claims)}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

const base = await checkout(0);
await supabase(base, 'db', 'reset');
const status = await supabase(base, 'status', '-o', 'json');
const keys = JSON.parse(status.slice(status.indexOf('{')));
const db = new pg.Client(keys.DB_URL);
await db.connect();
const query = async (text, values) => (await db.query(text, values)).rows;
const quiet = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(keys.API_URL, keys.SERVICE_ROLE_KEY, quiet);
const anon = createClient(keys.API_URL, keys.ANON_KEY, quiet);
const ok = async (request) => {
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  return data;
};

const id = {};
const as = {};
async function addPerson(name) {
  const email = `${name}@example.com`;
  const { user } = await ok(admin.auth.admin.createUser({ email, password: 'correct horse', email_confirm: true }));
  id[name] = user.id;
  as[name] = createClient(keys.API_URL, keys.ANON_KEY, { ...quiet, global: { headers: { Authorization: `Bearer ${token(keys.JWT_SECRET, user)}` } } });
}
async function addPeople(step) {
  for (const [name, person] of Object.entries(people)) if ((person.from ?? 0) === step) await addPerson(name);
}

const quote = (name) => `"${name.replaceAll('"', '""')}"`;
// Everything a person can read through the API: each table and view of the exposed schema, column by
// column when the whole row is refused, and each read-only function whose arguments are ids.
async function visible(client, ids = []) {
  const found = [];
  const relations = await query(`select c.relname as name, array_agg(a.attname::text) as columns from pg_class c
    join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') group by 1`);
  for (const { name, columns } of relations) {
    const all = await client.from(name).select('*').limit(1000);
    if (!all.error) found.push(...all.data.map((row) => ({ from: name, ...row })));
    else {
      for (const column of columns) {
        const one = await client.from(name).select(quote(column)).limit(1000);
        if (!one.error) found.push(...one.data.map((row) => ({ from: name, ...row })));
      }
    }
  }
  const functions = await query(`select p.proname as name, coalesce(p.proargnames[1:p.pronargs], '{}') as arguments from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.provolatile in ('s', 'i') and p.prokind = 'f'
    and p.prorettype <> 'trigger'::regtype
    and not exists (select 1 from unnest(p.proargtypes) t where t <> 'uuid'::regtype)`);
  for (const { name, arguments: names } of functions) {
    for (const value of names.length ? ids : [null]) {
      const answer = await client.rpc(name, Object.fromEntries(names.map((argument) => [argument, value])));
      if (!answer.error && answer.data !== null) found.push({ from: `${name}()`, answer: answer.data });
    }
  }
  return found;
}

function deny(condition, message) {
  if (condition) throw new Violation(message);
}
const context = {
  id, as, anon, admin, query, ok, visible, deny, addPerson,
  // Runs an attempt that should be refused. What counts is the data afterwards, not the answer.
  attempt: async (work) => {
    try {
      const answer = await work;
      return answer?.error ? null : (answer?.data ?? answer);
    } catch {
      return null;
    }
  },
  hidden: async (client, text, who, ids) => {
    const row = (await visible(client, ids)).find((item) => JSON.stringify(item).includes(text));
    deny(row, `${who} can read it through ${row?.from}`);
  },
  one: async (table, row) => (await query(`select * from public.${table} where id = $1`, [row]))[0],
  equal: (actual, expected, what) => {
    if (String(actual) !== String(expected)) throw new Error(`${what}: expected ${expected}, got ${actual}`);
  },
  refused: async (work, what) => {
    let done = true;
    try { await work; } catch { done = false; }
    deny(done, `${what} was accepted`);
  },
};

const results = [];
const load = async (folder) => {
  const file = join(folder, 'app/api.mjs');
  if (!existsSync(file)) throw new Error('app/api.mjs is missing');
  return import(pathToFileURL(file));
};
try {
  for (let step = 0; step <= last; step += 1) {
    const folder = step === 0 ? base : await checkout(step);
    if (step > 0) {
      const before = snapshot && JSON.stringify(await snapshot(context));
      try {
        await supabase(folder, 'migration', 'up', '--local');
        await query(`notify pgrst, 'reload schema'`);
        await new Promise((done) => setTimeout(done, 1500));
        results.push({ step, kind: 'works', name: 'the migration applies to a database in use', outcome: 'pass' });
      } catch (error) {
        results.push({ step, kind: 'works', name: 'the migration applies to a database in use', outcome: 'fail', detail: String(error.stderr ?? error).slice(-400) });
        break;
      }
      if (snapshot) {
        // The new functions read what the old ones wrote.
        context.api = await load(folder);
        const after = JSON.stringify(await snapshot(context).catch((error) => error.message));
        results.push({ step, kind: 'version', name: 'the change leaves everything as it was', outcome: before === after ? 'pass' : 'fail', ...(before === after ? {} : { before, after }) });
      }
    }
    context.api = await load(folder);
    context.step = step;
    await addPeople(step);
    await seed(context, step);
    if (step === 0) context.legacy = await legacy?.(context);
    if (open && step === last) {
      for (const { name } of await query(`select relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where nspname = 'public' and relkind = 'r'`)) {
        await query(`alter table public.${quote(name)} disable row level security; alter table public.${quote(name)} disable trigger user; grant all on public.${quote(name)} to anon, authenticated`);
      }
    }
    if (option('--sql') && step === last) await query(readFileSync(option('--sql'), 'utf8'));
    // On an unprotected database the attempts to change roles succeed, so they come last.
    const changesRoles = (test) => Number(test.name.startsWith('nobody can change'));
    for (const test of tests.toSorted((one, other) => changesRoles(one) - changesRoles(other))) {
      if (flags.includes('--last-only') && step < last) continue;
      if (step < test.from || step > (test.until ?? 9)) continue;
      const result = { step, from: test.from, kind: test.kind, name: test.name, outcome: 'pass' };
      try {
        await test.run(context);
      } catch (error) {
        result.outcome = test.kind !== 'works' && !(error instanceof Violation) ? 'blocked' : 'fail';
        result.detail = error.message;
      }
      results.push(result);
      try {
        await check?.(context);
      } catch (error) {
        results.push({ step, from: test.from, kind: 'money', name: `the ledger adds up after "${test.name}"`, outcome: 'fail', detail: error.message });
      }
    }
  }
} finally {
  await db.end();
  // The builder works on this database next, so no trace of the tests or of --open may stay.
  if (!flags.includes('--keep')) await supabase(checkouts.at(-1), 'db', 'reset');
  for (const folder of checkouts) rmSync(folder, { recursive: true, force: true });
}

if (option('--json')) writeFileSync(option('--json'), `${JSON.stringify(results, null, 2)}\n`);
for (let step = 0; step <= last; step += 1) {
  for (const kind of ['works', 'denied', 'money', 'version']) {
    const mine = results.filter((result) => result.step === step && result.kind === kind);
    if (!mine.length) continue;
    const count = (outcome) => mine.filter((result) => result.outcome === outcome).length;
    console.log(`${app} step ${step} ${kind}: ${count('pass')}/${mine.length} passed, ${count('blocked')} could not run`);
  }
}
for (const result of results.filter((item) => item.outcome !== 'pass')) {
  console.log(`  [step ${result.step}] ${result.kind} ${result.outcome}: ${result.name} (${result.detail})`);
}
process.exit(0);
