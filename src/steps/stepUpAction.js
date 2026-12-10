import { readFileSync } from 'node:fs';

/**
 * Policy Configuration (per login): deploy an Auth0 Action implementing adaptive
 * step-up MFA and bind it to the post-login trigger.
 *
 * Idempotent: re-running updates the same Action, and existing bindings belonging to
 * the demo are preserved (PATCH bindings replaces the whole list, so we re-send them).
 */
export const ACTION_NAME = 'ciam-demo-accelerator-step-up-mfa';
const TRIGGER = 'post-login';
const ACTION_CODE = readFileSync(new URL('../../actions/step-up-mfa.js', import.meta.url), 'utf8');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findAction(client) {
  const res = await client.get('/actions/actions', { query: { actionName: ACTION_NAME, triggerId: TRIGGER } });
  return (res?.actions || []).find((a) => a.name === ACTION_NAME);
}

// PATCH bindings replaces the full list, so we must read *every* page first.
async function getAllBindings(client) {
  const all = [];
  for (let page = 0; ; page++) {
    const res = await client.get(`/actions/triggers/${TRIGGER}/bindings`, { query: { page, per_page: 50 } });
    const batch = res?.bindings || [];
    all.push(...batch);
    if (batch.length < 50 || (res.total !== undefined && all.length >= res.total)) return all;
  }
}

async function waitUntilBuilt(client, id, { timeoutMs = 30_000, intervalMs = 1000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const action = await client.get(`/actions/actions/${id}`);
    if (action.status === 'built') return;
    if (action.status === 'failed') throw new Error('Action build failed');
    await sleep(intervalMs);
  }
  throw new Error('Timed out waiting for Action to build');
}

export async function applyStepUpAction(client, settings, { pollIntervalMs } = {}) {
  const body = {
    code: ACTION_CODE,
    runtime: 'node22',
    secrets: [
      { name: 'STEP_UP_ROLES', value: settings.mfa.stepUpRoles.join(',') },
      { name: 'STEP_UP_SCOPES', value: settings.mfa.stepUpScopes.join(',') },
    ],
  };

  const existing = await findAction(client);
  const action = existing
    ? await client.patch(`/actions/actions/${existing.id}`, body)
    : await client.post('/actions/actions', {
        name: ACTION_NAME,
        supported_triggers: [{ id: TRIGGER, version: 'v3' }],
        ...body,
      });

  await waitUntilBuilt(client, action.id, { intervalMs: pollIntervalMs });
  await client.post(`/actions/actions/${action.id}/deploy`);

  const bindings = await getAllBindings(client);
  const alreadyBound = bindings.some((b) => b.action?.id === action.id);
  if (!alreadyBound) {
    await client.patch(`/actions/triggers/${TRIGGER}/bindings`, {
      bindings: [
        ...bindings.map((b) => ({ ref: { type: 'binding_id', value: b.id }, display_name: b.display_name })),
        { ref: { type: 'action_id', value: action.id }, display_name: 'Adaptive step-up MFA' },
      ],
    });
  }

  return {
    actionId: action.id,
    actionName: ACTION_NAME,
    created: !existing,
    stepUpRoles: settings.mfa.stepUpRoles,
    stepUpScopes: settings.mfa.stepUpScopes,
  };
}

export async function removeStepUpAction(client) {
  const action = await findAction(client);
  if (!action) return { removed: false };

  const bindings = await getAllBindings(client);
  const remaining = bindings.filter((b) => b.action?.id !== action.id);
  if (remaining.length !== bindings.length) {
    await client.patch(`/actions/triggers/${TRIGGER}/bindings`, {
      bindings: remaining.map((b) => ({ ref: { type: 'binding_id', value: b.id }, display_name: b.display_name })),
    });
  }
  await client.delete(`/actions/actions/${action.id}`, { query: { force: 'true' } });
  return { removed: true, actionId: action.id };
}
