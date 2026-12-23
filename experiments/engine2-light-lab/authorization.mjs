import fs from 'node:fs/promises';
import path from 'node:path';
import { FileSessionStore } from '../../src/engine2-light/store.mjs';
import { DATA, ROOT, DEFAULT_BUDGET, hash, fail } from './config.mjs';

const ID = `light_${hash('lab-access-1')}`;
export async function acquire(root = DATA) {
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const lock = path.join(root, 'lab.lock');
  try { await fs.mkdir(lock, { mode: 0o700 }); }
  catch (e) { if (e.code === 'EEXIST') throw fail('LAB_ALREADY_RUNNING_OR_UNCLEAN_SHUTDOWN'); throw e; }
  return () => fs.rmdir(lock);
}
export async function readAuthorization(spec, root = DATA) {
  const value = await new FileSessionStore(path.join(root, 'access')).read(ID);
  if (value?.version !== 'lab-access-1' || value.approved !== true || value.scopeHash !== spec.scopeHash
    || value.dataRoot !== root || !Number.isSafeInteger(value.budgetCents) || value.budgetCents <= 0) throw fail('LAB_AUTHORIZATION_REQUIRED');
  return value;
}
export async function authorize(spec, { scopeHash, budget }, root = DATA) {
  if (scopeHash !== spec.scopeHash || !/^\d+\.\d{2}$/.test(budget ?? '')) throw fail('EXPLICIT_SCOPE_AND_BUDGET_REQUIRED');
  const cents = Number(budget.replace('.', ''));
  if (!Number.isSafeInteger(cents) || cents <= 0) throw fail('INVALID_BUDGET');
  const release = await acquire(root);
  try {
    return await new FileSessionStore(path.join(root, 'access')).transact(ID, old => {
      if (!old && cents > DEFAULT_BUDGET * 100) throw fail('INITIAL_BUDGET_EXCEEDS_1_24');
      if (old && cents < old.budgetCents) throw fail('BUDGET_DECREASE_NOT_SUPPORTED');
      const at = new Date().toISOString();
      const state = { version: 'lab-access-1', approved: true, scopeHash, dataRoot: root, budgetCents: cents,
        history: [...(old?.history ?? []), { at, scopeHash, budgetCents: cents, previousBudgetCents: old?.budgetCents ?? null }] };
      return { state, value: state };
    });
  } finally { await release(); }
}
export async function prepare(spec) {
  const file = path.join(ROOT, 'authorization.NOT-APPROVED.json');
  const pending = { version: 'lab-access-1', approved: false, scopeHash: spec.scopeHash,
    dataRoot: DATA, budgetCents: DEFAULT_BUDGET * 100, manifest: spec.manifest };
  // Preparation is never authorization and never touches the durable access/cost store.
  await fs.writeFile(file, JSON.stringify(pending, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return file;
}
