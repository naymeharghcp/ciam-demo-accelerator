// Demo app for the CIAM Demo Accelerator: Authorization Code + PKCE against the demo tenant,
// then shows whether MFA happened and why (claims set by the step-up Action).
// Note: the ID token is decoded for display only; a real app must validate it (e.g. auth0-spa-js).

const NS = 'https://demo.okta.com/';
const CONFIG_KEY = 'ciam-demo-config';
const TOKEN_KEY = 'ciam-demo-id-token';
const TX_KEY = 'ciam-demo-tx';
const redirectUri = `${location.origin}/demo-app`;
const $ = (id) => document.getElementById(id);

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s) => b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

function decodeJwt(jwt) {
  const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(decodeURIComponent(escape(atob(part))));
}

function isAllowedIssuer(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(u.hostname);
  } catch {
    return false;
  }
}

function loadConfig() {
  const q = new URLSearchParams(location.search);
  if (q.get('issuer') && q.get('client_id')) {
    if (!isAllowedIssuer(q.get('issuer'))) throw new Error('issuer must be an https URL');
    const config = {
      issuer: new URL(q.get('issuer')).origin,
      clientId: q.get('client_id'),
      brand: q.get('brand') || 'Demo App',
      color: /^#[0-9a-f]{6}$/i.test(q.get('color') || '') ? q.get('color') : '#4f46e5',
      stepUpScope: q.get('stepup_scope') || '',
    };
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    sessionStorage.removeItem(TOKEN_KEY);
    history.replaceState(null, '', '/demo-app');
    return config;
  }
  return JSON.parse(localStorage.getItem(CONFIG_KEY) || 'null');
}

async function login(config, { stepUp = false } = {}) {
  const verifier = random();
  const state = random(16);
  const nonce = random(16);
  sessionStorage.setItem(TX_KEY, JSON.stringify({ verifier, state, nonce }));

  const scope = ['openid', 'profile', 'email', stepUp && config.stepUpScope].filter(Boolean).join(' ');
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: redirectUri,
    scope,
    state,
    nonce,
    code_challenge: await sha256(verifier),
    code_challenge_method: 'S256',
  });
  location.assign(`${config.issuer}/authorize?${params}`);
}

async function handleCallback(config) {
  const q = new URLSearchParams(location.search);
  if (q.get('error')) {
    history.replaceState(null, '', '/demo-app');
    throw new Error(`${q.get('error')}: ${q.get('error_description') || ''}`);
  }
  if (!q.get('code')) return;

  const tx = JSON.parse(sessionStorage.getItem(TX_KEY) || 'null');
  sessionStorage.removeItem(TX_KEY);
  history.replaceState(null, '', '/demo-app');
  if (!tx || tx.state !== q.get('state')) throw new Error('Login state mismatch - please try again.');

  const res = await fetch(`${config.issuer}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.clientId,
      code: q.get('code'),
      code_verifier: tx.verifier,
      redirect_uri: redirectUri,
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error_description || body.error || `Token exchange failed (${res.status})`);
  if (decodeJwt(body.id_token).nonce !== tx.nonce) throw new Error('Nonce mismatch - please try again.');
  sessionStorage.setItem(TOKEN_KEY, body.id_token);
}

function logout(config) {
  sessionStorage.removeItem(TOKEN_KEY);
  const params = new URLSearchParams({ client_id: config.clientId, returnTo: redirectUri });
  location.assign(`${config.issuer}/v2/logout?${params}`);
}

function button(label, onClick) {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = onClick;
  return b;
}

function render(config) {
  document.documentElement.style.setProperty('--brand', config.color);
  document.title = config.brand;
  $('brand').textContent = config.brand;

  const token = sessionStorage.getItem(TOKEN_KEY);
  if (!token) {
    $('welcome-title').textContent = `Welcome to ${config.brand}`;
    $('login').onclick = () => login(config);
    $('welcome').hidden = false;
    return;
  }

  const claims = decodeJwt(token);
  const reasons = claims[`${NS}mfa_reasons`] || [];
  const mfaDone = (claims.amr || []).includes('mfa');

  $('nav').replaceChildren(button('Log out', () => logout(config)));
  $('name').textContent = claims.name || claims.email;
  $('email').textContent = claims.email || '';
  $('role').textContent = claims[`${NS}demo_role`] || 'user';
  $('mfa').textContent = mfaDone ? 'Yes' : 'No';
  $('mfa').className = `value ${mfaDone ? 'yes' : 'no'}`;
  $('reasons').replaceChildren(
    ...(reasons.length ? reasons : ['No risk signals - frictionless login']).map((r) => {
      const li = document.createElement('li');
      li.textContent = r;
      return li;
    }),
  );
  const label = config.stepUpScope ? config.stepUpScope.replace(/[:_]/g, ' ') : 'sensitive action';
  $('stepup').textContent = `Perform "${label}" (step-up)`;
  $('stepup').onclick = () => login(config, { stepUp: true });
  $('claims').textContent = JSON.stringify(claims, null, 2);
  $('profile').hidden = false;
}

function showError(err) {
  $('error').textContent = err.message;
  $('error').hidden = false;
}

(async () => {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    return showError(err);
  }
  if (!config) {
    $('unconfigured').hidden = false;
    return;
  }
  try {
    await handleCallback(config);
  } catch (err) {
    showError(err);
  }
  render(config);
})();
