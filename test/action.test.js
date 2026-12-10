import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';

const code = readFileSync(new URL('../actions/step-up-mfa.js', import.meta.url), 'utf8');

function runAction(event) {
  const calls = { mfa: null, claims: {} };
  const api = {
    multifactor: { enable: (provider, opts) => (calls.mfa = { provider, opts }) },
    // JSON round-trip: values created inside the vm realm have foreign prototypes.
    idToken: { setCustomClaim: (k, v) => (calls.claims[k] = JSON.parse(JSON.stringify(v))) },
  };
  const ctx = { exports: {} };
  vm.runInNewContext(code, ctx);
  return ctx.exports.onExecutePostLogin(event, api).then(() => calls);
}

const base = (over = {}) => ({
  secrets: { STEP_UP_ROLES: 'vip,admin', STEP_UP_SCOPES: 'transfer:funds' },
  user: { app_metadata: { demo_role: 'customer' } },
  request: { query: { scope: 'openid profile' } },
  transaction: { requested_scopes: ['openid', 'profile'] },
  authentication: { methods: [{ name: 'pwd' }] },
  ...over,
});

describe('step-up MFA Action', () => {
  it('lets a normal customer through without MFA', async () => {
    const r = await runAction(base());
    assert.equal(r.mfa, null);
    assert.deepEqual(r.claims['https://demo.okta.com/mfa_reasons'], []);
  });

  it('steps up privileged roles', async () => {
    const r = await runAction(base({ user: { app_metadata: { demo_role: 'vip' } } }));
    assert.equal(r.mfa.provider, 'any');
    assert.deepEqual(r.claims['https://demo.okta.com/mfa_reasons'], ['role:vip']);
  });

  it('steps up sensitive scopes and low-confidence risk', async () => {
    const r = await runAction(
      base({
        transaction: { requested_scopes: ['openid', 'transfer:funds'] },
        authentication: { methods: [{ name: 'pwd' }], riskAssessment: { confidence: 'low' } },
      }),
    );
    assert.ok(r.mfa);
    assert.deepEqual(r.claims['https://demo.okta.com/mfa_reasons'], ['scope:transfer:funds', 'risk:low-confidence']);
  });

  it('does not re-challenge when MFA already completed in the session', async () => {
    const r = await runAction(
      base({ user: { app_metadata: { demo_role: 'admin' } }, authentication: { methods: [{ name: 'mfa' }] } }),
    );
    assert.equal(r.mfa, null);
  });
});
