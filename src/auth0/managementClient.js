export class Auth0ApiError extends Error {
  constructor(method, path, status, body) {
    const detail = body?.message || body?.error_description || body?.error || '';
    super(`${method} ${path} failed with ${status}${detail ? `: ${detail}` : ''}`);
    this.status = status;
    this.body = body;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The webhook supplies a bare host + path (no scheme), e.g.
 * "my-amazing-demo.demo-platform.auth0app.com/oauth/token". Default to https.
 */
export function normaliseUrl(raw) {
  const value = String(raw).trim();
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

/**
 * Minimal Auth0 Management API v2 client: client-credentials token caching,
 * JSON handling and retry with backoff on 429 / 5xx (respecting rate-limit headers).
 */
export class ManagementClient {
  constructor({ tokenEndpoint, clientId, clientSecret, audience, maxRetries = 4, fetchImpl = fetch }) {
    this.tokenUrl = normaliseUrl(tokenEndpoint);
    const origin = new URL(this.tokenUrl).origin;
    this.baseUrl = `${origin}/api/v2`;
    this.issuer = origin;
    this.audience = audience || `${origin}/api/v2/`;
    this.domain = new URL(this.tokenUrl).host;
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.maxRetries = maxRetries;
    this.fetch = fetchImpl;
    this.token = null;
    this.tokenExpiresAt = 0;
  }

  async getToken() {
    if (this.token && Date.now() < this.tokenExpiresAt - 60_000) return this.token;
    const res = await this.fetch(this.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        client_id: this.clientId,
        client_secret: this.clientSecret,
        audience: this.audience,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Auth0ApiError('POST', '/oauth/token', res.status, body);
    this.token = body.access_token;
    this.tokenExpiresAt = Date.now() + (body.expires_in ?? 3600) * 1000;
    return this.token;
  }

  async request(method, path, { body, query } = {}) {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined) url.searchParams.set(k, v);

    for (let attempt = 0; ; attempt++) {
      const token = await this.getToken();
      const res = await this.fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body !== undefined && { 'content-type': 'application/json' }),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

      if ((res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
        await sleep(this.retryDelay(res, attempt));
        continue;
      }

      const text = await res.text();
      const data = text ? safeJson(text) : null;
      if (!res.ok) throw new Auth0ApiError(method, path, res.status, data);
      return data;
    }
  }

  retryDelay(res, attempt) {
    const reset = Number(res.headers.get('x-ratelimit-reset'));
    if (reset) return Math.min(Math.max(reset * 1000 - Date.now(), 0) + 100, 10_000);
    const retryAfter = Number(res.headers.get('retry-after'));
    if (retryAfter) return Math.min(retryAfter * 1000, 10_000);
    return Math.min(250 * 2 ** attempt, 5_000);
  }

  get = (path, opts) => this.request('GET', path, opts);
  post = (path, body) => this.request('POST', path, { body });
  patch = (path, body) => this.request('PATCH', path, { body });
  put = (path, body) => this.request('PUT', path, { body });
  delete = (path, opts) => this.request('DELETE', path, opts);
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}
