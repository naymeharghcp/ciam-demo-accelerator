import { createHash, randomUUID } from 'node:crypto';
import express from 'express';
import vm from 'node:vm';

/**
 * Mock Universal Login for offline demos/tests: /authorize -> password -> (MFA if the bound
 * step-up Action asks for it) -> code -> /oauth/token (PKCE verified) -> ID token.
 * It executes the *real* Action code deployed by the component, so the decision is genuine.
 */
const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(title, body, color = '#4f46e5') {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font-family:Arial,sans-serif;background:#0f172a;display:grid;place-items:center;min-height:100vh;margin:0}
.w{background:#fff;padding:32px;border-radius:12px;width:340px}h1{font-size:22px;margin:0 0 6px}p{color:#65676e;margin:0 0 18px}
input,select,button{width:100%;padding:10px;margin:6px 0;border-radius:8px;border:1px solid #c9cace;font:inherit;box-sizing:border-box}
button{background:${esc(color)};color:#fff;border:0;font-weight:600;cursor:pointer}.tag{font-size:11px;color:#65676e;text-align:center;margin-top:12px}</style>
</head><body><div class="w">${body}<div class="tag">Mock Universal Login (offline demo)</div></div></body></html>`;
}

export function addMockUniversalLogin(app, state) {
  const txs = new Map();
  const codes = new Map();
  app.use(['/authorize', '/oauth/token'], express.urlencoded({ extended: false }));

  const brandColor = () => state.branding?.colors?.primary || '#4f46e5';
  const loginTitle = () => state.customText?.login?.title || 'Log in';

  app.get('/authorize', (req, res) => {
    const q = req.query;
    const client = state.clients.get(q.client_id);
    if (!client) return res.status(400).send('Unknown client_id');
    if (!client.callbacks?.includes(q.redirect_uri)) return res.status(400).send('Callback URL mismatch');
    if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !q.code_challenge) {
      return res.status(400).send('Only authorization code + PKCE (S256) is supported');
    }
    const id = randomUUID();
    txs.set(id, { ...q, client });
    const enabled = (name) => {
      const con = state.connections.find((c) => c.name === name);
      return con && state.enabledClients[con.id]?.has(client.client_id);
    };
    const personas = [...state.users.values()].filter((u) => enabled(u.connection));
    res.send(
      page(
        loginTitle(),
        `<h1>${esc(loginTitle())}</h1><p>${esc(state.customText?.login?.description || '')}</p>
<form method="post" action="/authorize/login"><input type="hidden" name="tx" value="${id}">
<select name="email">${personas.map((u) => `<option value="${esc(u.email)}">${esc(u.name)} (${esc(u.app_metadata?.demo_role)})</option>`).join('')}</select>
<input name="password" type="password" placeholder="Password (from deploymentData)" required>
<button>Continue</button></form>`,
        brandColor(),
      ),
    );
  });

  app.post('/authorize/login', async (req, res) => {
    const tx = txs.get(req.body.tx);
    if (!tx) return res.status(400).send('Unknown transaction');
    const user = [...state.users.values()].find((u) => u.email === req.body.email);
    if (!user || user.password !== req.body.password) {
      return res.status(401).send(page('Error', '<h1>Wrong email or password</h1><p>Go back and try again.</p>'));
    }
    const outcome = await runPostLoginActions(state, user, tx);
    Object.assign(tx, { user, outcome });
    if (outcome.mfa) {
      return res.send(
        page(
          'Verify',
          `<h1>Verify your identity</h1><p>Enter the 6-digit code from your authenticator app.</p>
<form method="post" action="/authorize/mfa"><input type="hidden" name="tx" value="${req.body.tx}">
<input name="otp" inputmode="numeric" pattern="[0-9]{6}" placeholder="123456" required><button>Verify</button></form>`,
          brandColor(),
        ),
      );
    }
    return issueCode(res, req.body.tx, tx, false);
  });

  app.post('/authorize/mfa', (req, res) => {
    const tx = txs.get(req.body.tx);
    if (!tx?.user || !/^\d{6}$/.test(req.body.otp || '')) return res.status(400).send('Invalid code');
    return issueCode(res, req.body.tx, tx, true);
  });

  function issueCode(res, id, tx, mfa) {
    txs.delete(id);
    const code = randomUUID();
    codes.set(code, { ...tx, mfa });
    const url = new URL(tx.redirect_uri);
    url.searchParams.set('code', code);
    if (tx.state) url.searchParams.set('state', tx.state);
    res.redirect(url.toString());
  }

  app.post('/oauth/token', (req, res, next) => {
    if (req.body.grant_type !== 'authorization_code') return next();
    const tx = codes.get(req.body.code);
    codes.delete(req.body.code);
    const origin = req.get('origin');
    if (origin && tx?.client.allowed_origins?.includes(origin)) res.set('access-control-allow-origin', origin);
    if (!tx || tx.client.client_id !== req.body.client_id || tx.redirect_uri !== req.body.redirect_uri) {
      return res.status(403).json({ error: 'invalid_grant', error_description: 'Invalid authorization code' });
    }
    const challenge = createHash('sha256').update(req.body.code_verifier || '').digest('base64url');
    if (challenge !== tx.code_challenge) {
      return res.status(403).json({ error: 'invalid_grant', error_description: 'PKCE verification failed' });
    }
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: `${req.protocol}://${req.get('host')}/`,
      aud: tx.client.client_id,
      sub: tx.user.user_id,
      name: tx.user.name,
      email: tx.user.email,
      iat: now,
      exp: now + 3600,
      nonce: tx.nonce,
      ...(tx.mfa && { amr: ['mfa'] }),
      ...tx.outcome.claims,
    };
    res.json({
      id_token: `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url(claims)}.mock`,
      token_type: 'Bearer',
      expires_in: 3600,
    });
  });

  app.get('/v2/logout', (req, res) => res.redirect(req.query.returnTo || '/'));
}

/** Execute every bound post-login Action that has code, exactly as the component deployed it. */
export async function runPostLoginActions(state, user, tx) {
  const outcome = { mfa: false, claims: {} };
  for (const binding of state.bindings) {
    const action = state.actions.get(binding.action.id);
    if (!action?.code) continue;
    const ctx = { exports: {} };
    vm.runInNewContext(action.code, ctx);
    const event = {
      secrets: Object.fromEntries((action.secrets || []).map((s) => [s.name, s.value])),
      user: { user_id: user.user_id, email: user.email, app_metadata: user.app_metadata || {} },
      request: { query: { scope: tx.scope || '' } },
      transaction: {
        requested_scopes: String(tx.scope || '').split(' ').filter(Boolean),
        acr_values: String(tx.acr_values || '').split(' ').filter(Boolean),
      },
      authentication: { methods: [{ name: 'pwd' }] },
    };
    const api = {
      multifactor: { enable: () => (outcome.mfa = true) },
      idToken: { setCustomClaim: (k, v) => (outcome.claims[k] = JSON.parse(JSON.stringify(v))) },
    };
    await ctx.exports.onExecutePostLogin(event, api);
  }
  return outcome;
}
