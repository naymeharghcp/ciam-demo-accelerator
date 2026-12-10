import { randomUUID } from 'node:crypto';
import express from 'express';
import { addMockUniversalLogin } from './mockUniversalLogin.js';

/**
 * In-memory stand-in for an Auth0 tenant + the demo platform callback endpoint.
 * Implements just the Management API surface this component uses, with the same
 * shapes/validation quirks that matter (full theme objects, build-then-deploy, binding refs).
 */
export function createMockAuth0({
  clientId = 'test-client',
  clientSecret = 'test-secret',
  rateLimitFirst = [],
  existingBindings = 1,
} = {}) {
  const state = {
    tenant: {},
    branding: {},
    theme: null,
    customText: {},
    factors: {},
    mfaPolicies: [],
    attackProtection: {},
    actions: new Map(),
    bindings: Array.from({ length: existingBindings }, (_, i) => ({
      id: i ? `bind-existing-${i}` : 'bind-existing',
      display_name: 'Existing demo action',
      action: { id: `act-existing-${i}`, name: i ? `existing-${i}` : 'existing' },
    })),
    connections: [{ id: 'con_1', name: 'Username-Password-Authentication', strategy: 'auth0' }],
    users: new Map(),
    clients: new Map(),
    enabledClients: {},
    callbacks: [],
    requests: [],
  };
  const token = `mock-token-${randomUUID()}`;
  const limited = new Set(rateLimitFirst);

  const app = express();
  app.use(express.json());
  addMockUniversalLogin(app, state);

  app.post('/oauth/token', (req, res) => {
    const { client_id, client_secret, grant_type, audience } = req.body;
    if (grant_type !== 'client_credentials' || client_id !== clientId || client_secret !== clientSecret) {
      return res.status(401).json({ error: 'access_denied', error_description: 'Unauthorized' });
    }
    res.json({ access_token: token, expires_in: 86400, token_type: 'Bearer', audience });
  });

  app.patch('/callback/*', (req, res) => {
    state.callbacks.push({ path: req.path, ...req.body });
    res.status(204).end();
  });

  const api = express.Router();
  api.use((req, res, next) => {
    if (req.get('authorization') !== `Bearer ${token}`) return res.status(401).json({ message: 'Invalid token' });
    state.requests.push(`${req.method} ${req.path}`);
    const key = `${req.method} ${req.path}`;
    if (limited.has(key)) {
      limited.delete(key);
      return res.status(429).set('retry-after', '0').json({ message: 'Too Many Requests' });
    }
    next();
  });

  api.patch('/tenants/settings', (req, res) => res.json(Object.assign(state.tenant, req.body)));
  api.patch('/branding', (req, res) => res.json(Object.assign(state.branding, req.body)));

  const THEME_KEYS = ['borders', 'colors', 'fonts', 'page_background', 'widget'];
  const badTheme = (b) => THEME_KEYS.some((k) => !b[k]) || 'themeId' in b;
  api.get('/branding/themes/default', (_req, res) =>
    state.theme ? res.json(state.theme) : res.status(404).json({ message: 'theme not found' }),
  );
  api.post('/branding/themes', (req, res) => {
    if (badTheme(req.body)) return res.status(400).json({ message: 'invalid theme' });
    if (state.theme) return res.status(409).json({ message: 'theme exists' });
    state.theme = { ...req.body, themeId: 'theme_1' };
    res.json(state.theme);
  });
  api.patch('/branding/themes/:id', (req, res) => {
    if (badTheme(req.body)) return res.status(400).json({ message: 'invalid theme' });
    state.theme = { ...req.body, themeId: req.params.id };
    res.json(state.theme);
  });

  api.get('/prompts/login/custom-text/en', (_req, res) => res.json(state.customText));
  api.put('/prompts/login/custom-text/en', (req, res) => res.json((state.customText = req.body)));

  api.put('/guardian/factors/:name', (req, res) => res.json((state.factors[req.params.name] = req.body)));
  api.put('/guardian/policies', (req, res) => res.json((state.mfaPolicies = req.body)));
  api.patch('/attack-protection/:name', (req, res) => res.json((state.attackProtection[req.params.name] = req.body)));

  api.get('/actions/actions', (req, res) => {
    const actions = [...state.actions.values()].filter((a) => !req.query.actionName || a.name === req.query.actionName);
    res.json({ actions, total: actions.length });
  });
  api.post('/actions/actions', (req, res) => {
    const action = { id: randomUUID(), ...req.body, status: 'pending', deployed: false };
    state.actions.set(action.id, action);
    res.status(201).json(action);
  });
  api.get('/actions/actions/:id', (req, res) => {
    const a = state.actions.get(req.params.id);
    if (!a) return res.status(404).json({ message: 'not found' });
    const snapshot = { ...a };
    if (a.status !== 'built') a.status = 'built'; // builds "complete" after first poll
    res.json(snapshot);
  });
  api.patch('/actions/actions/:id', (req, res) => {
    const a = state.actions.get(req.params.id);
    if (!a) return res.status(404).json({ message: 'not found' });
    Object.assign(a, req.body, { status: 'pending' });
    res.json(a);
  });
  api.post('/actions/actions/:id/deploy', (req, res) => {
    const a = state.actions.get(req.params.id);
    if (!a || a.status !== 'built') return res.status(400).json({ message: 'action not built' });
    a.deployed = true;
    res.json({ id: randomUUID(), action_id: a.id, deployed: true });
  });
  api.delete('/actions/actions/:id', (req, res) => {
    state.actions.delete(req.params.id);
    res.status(204).end();
  });

  api.get('/actions/triggers/post-login/bindings', (req, res) => {
    const perPage = Number(req.query.per_page) || 20; // Auth0 paginates bindings
    const page = Number(req.query.page) || 0;
    res.json({ bindings: state.bindings.slice(page * perPage, (page + 1) * perPage), total: state.bindings.length, page, per_page: perPage });
  });
  api.patch('/actions/triggers/post-login/bindings', (req, res) => {
    const next = [];
    for (const { ref, display_name } of req.body.bindings) {
      if (ref.type === 'binding_id') {
        const b = state.bindings.find((x) => x.id === ref.value);
        if (!b) return res.status(400).json({ message: `unknown binding ${ref.value}` });
        next.push(b);
      } else if (ref.type === 'action_id') {
        const a = state.actions.get(ref.value);
        if (!a?.deployed) return res.status(400).json({ message: 'action must be deployed' });
        next.push({ id: randomUUID(), display_name, action: { id: a.id, name: a.name } });
      } else return res.status(400).json({ message: 'unsupported ref' });
    }
    state.bindings = next;
    res.json({ bindings: next });
  });

  api.get('/connections', (req, res) =>
    res.json(
      state.connections.filter(
        (c) => (!req.query.strategy || c.strategy === req.query.strategy) && (!req.query.name || c.name === req.query.name),
      ),
    ),
  );

  api.post('/users', (req, res) => {
    const exists = [...state.users.values()].find((u) => u.email === req.body.email);
    if (exists) return res.status(409).json({ message: 'The user already exists.' });
    const user = { user_id: `auth0|${randomUUID()}`, ...req.body };
    state.users.set(user.user_id, user);
    res.status(201).json(user);
  });
  api.get('/users-by-email', (req, res) => res.json([...state.users.values()].filter((u) => u.email === req.query.email)));
  api.patch('/users/:id', (req, res) => {
    const u = state.users.get(req.params.id);
    if (!u) return res.status(404).json({ message: 'not found' });
    res.json(Object.assign(u, req.body));
  });
  api.get('/users', (req, res) => {
    const q = req.query.q || '';
    const tag = /app_metadata\.demo_component:"([^"]+)"/.exec(q)?.[1];
    const demo = /app_metadata\.demonstration:"([^"]+)"/.exec(q)?.[1];
    res.json(
      [...state.users.values()].filter(
        (u) => (!tag || u.app_metadata?.demo_component === tag) && (!demo || u.app_metadata?.demonstration === demo),
      ),
    );
  });
  api.delete('/users/:id', (req, res) => {
    state.users.delete(req.params.id);
    res.status(204).end();
  });

  api.get('/clients', (req, res) => {
    const all = [...state.clients.values()].filter((c) => !req.query.app_type || c.app_type === req.query.app_type);
    const perPage = Number(req.query.per_page) || 50;
    const page = Number(req.query.page) || 0;
    res.json(all.slice(page * perPage, (page + 1) * perPage));
  });
  api.post('/clients', (req, res) => {
    const c = { client_id: `spa_${randomUUID().slice(0, 8)}`, ...req.body };
    state.clients.set(c.client_id, c);
    res.status(201).json(c);
  });
  api.patch('/clients/:id', (req, res) => {
    const c = state.clients.get(req.params.id);
    if (!c) return res.status(404).json({ message: 'not found' });
    res.json(Object.assign(c, req.body));
  });
  api.delete('/clients/:id', (req, res) => {
    state.clients.delete(req.params.id);
    for (const set of Object.values(state.enabledClients)) set.delete(req.params.id);
    res.status(204).end();
  });
  api.patch('/connections/:id/clients', (req, res) => {
    if (!state.connections.some((c) => c.id === req.params.id)) return res.status(404).json({ message: 'not found' });
    if (!Array.isArray(req.body) || req.body.length > 50) return res.status(400).json({ message: 'invalid body' });
    const set = (state.enabledClients[req.params.id] ??= new Set());
    for (const { client_id, status } of req.body) status ? set.add(client_id) : set.delete(client_id);
    res.status(204).end();
  });

  app.use('/api/v2', api);

  return {
    app,
    state,
    listen(port = 0) {
      return new Promise((resolve) => {
        const server = app.listen(port, '127.0.0.1', () => {
          const url = `http://127.0.0.1:${server.address().port}`;
          resolve({ server, url, close: () => new Promise((r) => server.close(r)) });
        });
      });
    },
  };
}
