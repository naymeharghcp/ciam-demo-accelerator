import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { ACTION_NAME } from '../src/steps/stepUpAction.js';
import { createMockAuth0 } from './mockAuth0.js';

process.env.LOG_LEVEL = 'silent';

function payload(mockUrl, type = 'attach', settings = {}) {
  return {
    event: { type, callback: `${mockUrl}/callback/demonstration/my-awesome-demo/lifecycle/abc` },
    demonstration: { name: 'my-awesome-demo', owner: 'maurice.moss@atko.com' },
    idp: {
      name: 'my-awesome-idp',
      type: 'customer-identity',
      state: 'active',
      variant: 'production',
      source: 'provisioned',
      management_credentials: {
        tokenEndpoint: `${mockUrl}/oauth/token`,
        clientId: 'test-client',
        clientSecret: 'test-secret',
      },
    },
    component: { version: '1.0.0', settings },
  };
}

async function startApp(opts = {}) {
  const server = createApp({ pollIntervalMs: 1, ...opts }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (body, headers = {}) =>
    fetch(`${url}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  return { post, close: () => new Promise((r) => server.close(r)) };
}

describe('webhook', () => {
  let mock, mockSrv, app;

  beforeEach(async () => {
    mock = createMockAuth0();
    mockSrv = await mock.listen();
  });
  before(async () => {
    app = await startApp();
  });
  after(async () => {
    await app.close();
  });

  it('attach builds a branded, secured demo and returns 204', async () => {
    mock.state.mfaPolicies = ['all-applications'];
    const res = await app.post(payload(mockSrv.url, 'attach', { preset: 'finserv', brandName: 'Northwind Bank' }));
    assert.equal(res.status, 204);
    const s = mock.state;

    assert.equal(s.tenant.friendly_name, 'Northwind Bank');
    assert.equal(s.branding.colors.primary, '#0b4f9c');
    assert.equal(s.theme.colors.primary_button, '#0b4f9c');
    assert.equal(s.customText.login.title, 'Welcome to Northwind Bank');

    assert.deepEqual(s.factors.otp, { enabled: true });
    assert.equal(s.attackProtection['breached-password-detection'].enabled, true);
    assert.deepEqual(s.mfaPolicies, [], 'step-up mode must clear tenant-wide MFA');
    assert.deepEqual(s.attackProtection['breached-password-detection'].stage['pre-user-registration'].shields, ['block']);

    const [action] = [...s.actions.values()];
    assert.equal(action.name, ACTION_NAME);
    assert.equal(action.deployed, true);
    assert.match(action.secrets.find((x) => x.name === 'STEP_UP_SCOPES').value, /transfer:funds/);
    assert.deepEqual(
      s.bindings.map((b) => b.action.name),
      ['existing', ACTION_NAME],
      'existing bindings must be preserved',
    );

    const users = [...s.users.values()];
    assert.equal(users.length, 3);
    assert.ok(users.every((u) => u.connection === 'Username-Password-Authentication' && u.email_verified));

    const states = s.callbacks.map((c) => c.state);
    assert.equal(states.at(-1), 'finish');
    assert.ok(states.slice(0, -1).every((x) => x === 'update'));
    const data = s.callbacks.at(-1).deploymentData;
    assert.equal(data.personas.users.length, 3);
    assert.ok(data.personas.users.every((u) => u.password));
    assert.deepEqual(data.errors, []);
    await mockSrv.close();
  });

  it('is idempotent when attach is replayed', async () => {
    assert.equal((await app.post(payload(mockSrv.url))).status, 204);
    const firstPasswords = mock.state.callbacks.at(-1).deploymentData.personas.users.map((u) => u.password);
    assert.equal((await app.post(payload(mockSrv.url))).status, 204);

    assert.equal(mock.state.actions.size, 1);
    assert.equal(mock.state.bindings.length, 2);
    assert.equal(mock.state.users.size, 3);
    const final = mock.state.callbacks.at(-1).deploymentData;
    assert.equal(final.stepUpMfa.created, false);
    assert.notDeepEqual(final.personas.users.map((u) => u.password), firstPasswords, 'passwords are rotated');
    const user = [...mock.state.users.values()].find((u) => u.email === final.personas.users[0].email);
    assert.equal(user.password, final.personas.users[0].password);
    await mockSrv.close();
  });

  it('detach removes the Action, its binding and the personas only', async () => {
    await app.post(payload(mockSrv.url));
    const res = await app.post(payload(mockSrv.url, 'detach'));
    assert.equal(res.status, 204);
    assert.equal(mock.state.actions.size, 0);
    assert.deepEqual(mock.state.bindings.map((b) => b.id), ['bind-existing']);
    assert.equal(mock.state.users.size, 0);
    assert.equal(mock.state.callbacks.at(-1).state, 'finish');
    await mockSrv.close();
  });

  it('preserves every existing binding across pages and only removes its own on detach', async () => {
    await mockSrv.close();
    mock = createMockAuth0({ existingBindings: 60 });
    mockSrv = await mock.listen();
    await app.post(payload(mockSrv.url));
    assert.equal(mock.state.bindings.length, 61);
    assert.equal(mock.state.bindings.at(-1).action.name, ACTION_NAME);
    await app.post(payload(mockSrv.url, 'detach'));
    assert.equal(mock.state.bindings.length, 60);
    await mockSrv.close();
  });

  it('ignores non-https logo URLs instead of failing branding', async () => {
    await app.post(payload(mockSrv.url, 'attach', { logoUrl: 'http://insecure.example/logo.png' }));
    assert.equal(mock.state.theme.widget.logo_url, '');
    assert.equal(mock.state.callbacks.at(-1).deploymentData.errors.length, 0);
    await mockSrv.close();
  });

  it('mfa.mode "always" sets the tenant MFA policy', async () => {
    await app.post(payload(mockSrv.url, 'attach', { mfa: { mode: 'always' } }));
    assert.deepEqual(mock.state.mfaPolicies, ['all-applications']);
    await mockSrv.close();
  });

  it('retries Management API calls that are rate limited', async () => {
    await mockSrv.close();
    mock = createMockAuth0({ rateLimitFirst: ['PATCH /branding', 'POST /users'] });
    mockSrv = await mock.listen();
    assert.equal((await app.post(payload(mockSrv.url))).status, 204);
    assert.equal(mock.state.callbacks.at(-1).deploymentData.errors.length, 0);
    assert.equal(mock.state.requests.filter((r) => r === 'PATCH /branding').length, 2);
    await mockSrv.close();
  });

  it('reports fail via callback and 502 when credentials are rejected', async () => {
    const p = payload(mockSrv.url);
    p.idp.management_credentials.clientSecret = 'wrong';
    const res = await app.post(p);
    assert.equal(res.status, 502);
    assert.equal(mock.state.callbacks.at(-1).state, 'fail');
    await mockSrv.close();
  });

  it('rejects invalid payloads with 400 and a useful message', async () => {
    const p = payload(mockSrv.url);
    delete p.idp.management_credentials.clientSecret;
    p.event.type = 'explode';
    const res = await app.post(p);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.details.length, 2);
    assert.equal((await app.post('{not json')).status, 400);
    await mockSrv.close();
  });
});

describe('webhook security and async mode', () => {
  it('requires the shared secret when configured', async () => {
    const mock = createMockAuth0();
    const mockSrv = await mock.listen();
    const app = await startApp({ webhookSecret: 's3cret' });
    assert.equal((await app.post(payload(mockSrv.url))).status, 401);
    assert.equal((await app.post(payload(mockSrv.url), { authorization: 'Bearer s3cret' })).status, 204);
    await app.close();
    await mockSrv.close();
  });

  it('async mode acknowledges immediately and finishes via callback', async () => {
    const mock = createMockAuth0();
    const mockSrv = await mock.listen();
    const app = await startApp({ mode: 'async' });
    assert.equal((await app.post(payload(mockSrv.url))).status, 204);
    for (let i = 0; i < 100 && mock.state.callbacks.at(-1)?.state !== 'finish'; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(mock.state.callbacks.at(-1).state, 'finish');
    await app.close();
    await mockSrv.close();
  });
});
