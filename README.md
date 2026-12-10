# CIAM Demo Accelerator

An Okta demo platform component that turns a freshly provisioned Auth0 tenant into an
**industry-themed, secure-by-default customer identity demo** with one webhook call.

A technical seller picks a vertical (`finserv`, `retail`, `healthcare`, `generic`) and gets:

| Area (brief option) | What the component configures via the Auth0 Management API |
| --- | --- |
| **Customised appearance** | Tenant name/logo/support email, branding colours, Universal Login theme, login screen copy |
| **Policy configuration** | OTP + passkey (WebAuthn platform) MFA factors, breached password detection (login + sign-up), brute-force protection, suspicious IP throttling |
| **Adaptive step-up MFA** | A deployed and bound post-login **Action** that asks for MFA only for VIP/admin users, sensitive scopes (e.g. `transfer:funds`), app-requested MFA, or low-confidence risk. It adds an `mfa_reasons` claim so the demo can show *why* |
| **Demo personas** | Seeded users (customer / VIP / admin) whose credentials and a short **demo script** are returned in `deploymentData` |

`detach` removes what the component created (Action, binding, personas) and leaves the rest of the demo alone.

## Quick start (no Auth0 tenant needed)

```bash
npm install
npm test                 # 15 tests: webhook, idempotency, detach, pagination, retries, auth, Action logic

npm run mock:auth0       # terminal 1: mock Auth0 tenant + callback receiver on :4000
npm start                # terminal 2: component on :3000
npm run demo:attach      # terminal 3: send the sample webhook -> HTTP 204
curl localhost:4000/__state   # inspect what was configured
npm run demo:detach
```

## Against a real Auth0 tenant

```bash
npm start
AUTH0_TOKEN_ENDPOINT=<tenant>.auth0.com/oauth/token \
AUTH0_CLIENT_ID=... AUTH0_CLIENT_SECRET=... PRESET=retail \
CALLBACK_URL=https://webhook.site/<id> \
npm run demo:attach
```

The M2M application needs these Management API scopes:

```
read:branding update:branding create:branding update:tenant_settings
read:prompts update:prompts
update:guardian_factors update:mfa_policies update:attack_protection
read:actions create:actions update:actions delete:actions
read:connections read:users create:users update:users delete:users
```

## Webhook contract

`POST /webhook` with the demo platform payload (see `sample/attach.json`).

| Response | When |
| --- | --- |
| `204` | Automation finished (sync mode), or accepted (async mode) |
| `400` | Invalid JSON / payload; body lists every validation error |
| `401` | `WEBHOOK_SECRET` set and `Authorization: Bearer <secret>` missing or wrong |
| `502` | Nothing could be applied (e.g. Auth0 rejected the credentials) |

Progress is sent to `event.callback` as `PATCH {state: update|finish|fail, message, deploymentData}`.

### `component.settings` (all optional)

```jsonc
{
  "preset": "finserv",                 // finserv | retail | healthcare | generic
  "brandName": "Northwind Bank",       // default: title-cased demonstration.name
  "tagline": "Banking you can trust",
  "logoUrl": "https://.../logo.png",
  "primaryColor": "#0b4f9c",
  "backgroundColor": "#06203f",
  "mfa": { "mode": "step-up", "stepUpRoles": ["vip","admin"], "stepUpScopes": ["transfer:funds"] },
  "personas": { "connection": "Username-Password-Authentication", "emailDomain": "example.com", "list": [...] },
  "features": { "branding": true, "security": true, "stepUpMfa": true, "personas": true }
}
```

## Design decisions

- **Settings-driven presets** – an empty `settings: {}` still produces a full demo; sellers configure with one value, power users can override anything.
- **Idempotent** – replaying `attach` updates the same Action, doesn't duplicate bindings, and rotates persona passwords instead of failing on `409`.
- **Non-destructive** – `PATCH /actions/triggers/post-login/bindings` replaces the entire list, so *all* pages of existing bindings are read and re-sent by `binding_id`; existing theme and custom text are merged, not overwritten.
- **Resilient** – each step is independent; plan-dependent features (e.g. breached password detection) become warnings rather than failing the whole demo. Management API calls retry on `429`/`5xx` honouring `x-ratelimit-reset`/`retry-after`.
- **Build → deploy → bind** – Actions build asynchronously, so the component polls until `built` before deploying and binding.
- **Sync by default, async optional** – the brief asks for 204 once complete; `RESPONSE_MODE=async` returns immediately and relies on callbacks for long runs.
- **Security** – optional shared-secret auth (timing-safe compare), secrets redacted from logs, scheme-less `tokenEndpoint` normalised to `https://`, 100 KB body limit.
- **Minimal dependencies** – Express + native `fetch`; tests use `node:test` and an in-memory mock tenant.

## Notes / assumptions

- The example payload in the brief contains smart quotes and a trailing comma; the component expects valid JSON.
- Persona passwords are returned in `deploymentData` so the seller can log in straight away – acceptable for demo tenants, would be replaced by a secrets store in production.
- In `step-up` mode the tenant MFA policy is set to "never" so the Action decides; use `mfa.mode: "always"` to force MFA everywhere.
- The Management API audience is derived from the token endpoint host; pass `management_credentials.audience` if the platform ever uses a custom domain.
- `detach` finds personas by email (immediately consistent) plus a tagged user search scoped to the demonstration.
- `detach` intentionally keeps branding and attack protection (harmless, and may be shared with other components).

## Project layout

```
src/app.js                 HTTP layer (auth, validation, sync/async)
src/component.js           orchestration, callbacks, deploymentData + demo script
src/auth0/managementClient.js  token caching + retrying Management API client
src/steps/*.js             branding, security, step-up Action, personas
src/presets/index.js       industry presets
actions/step-up-mfa.js     the Auth0 Action source deployed to the tenant
test/                      node:test suites + in-memory mock Auth0
```
