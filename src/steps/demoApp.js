import { COMPONENT_TAG, resolveConnection } from './personas.js';

/**
 * Demo app: create (or update) an Auth0 SPA application for this demonstration, enable the
 * persona connection for it, and return a ready-to-click login URL for the demo page this
 * component hosts at /demo-app. The page logs in with Authorization Code + PKCE and shows
 * whether MFA was performed and why (mfa_reasons claim from the step-up Action).
 */

async function findDemoClient(client, demoName) {
  const perPage = 100;
  for (let page = 0; ; page++) {
    const res = await client.get('/clients', {
      query: {
        app_type: 'spa',
        fields: 'client_id,name,client_metadata',
        include_fields: 'true',
        page,
        per_page: perPage,
      },
    });
    const batch = Array.isArray(res) ? res : res?.clients || [];
    const match = batch.find(
      (c) => c.client_metadata?.demo_component === COMPONENT_TAG && c.client_metadata?.demonstration === demoName,
    );
    if (match || batch.length < perPage) return match;
  }
}

export function buildLoginUrl({ publicUrl, issuer, clientId, settings }) {
  const url = new URL('/demo-app', publicUrl);
  url.search = new URLSearchParams({
    issuer,
    client_id: clientId,
    brand: settings.brand.name,
    color: settings.brand.primaryColor,
    stepup_scope: settings.mfa.stepUpScopes[0] || '',
  }).toString();
  return url.toString();
}

export async function applyDemoApp(client, settings, demoName, { publicUrl }) {
  const appUrl = new URL('/demo-app', publicUrl).toString();
  const origin = new URL(publicUrl).origin;
  const body = {
    name: `${settings.brand.name} Demo App`,
    description: 'Created by the CIAM Demo Accelerator demo platform component',
    app_type: 'spa',
    oidc_conformant: true,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    callbacks: [appUrl],
    allowed_logout_urls: [appUrl],
    web_origins: [origin],
    allowed_origins: [origin],
    ...(settings.brand.logoUrl && { logo_uri: settings.brand.logoUrl }),
    client_metadata: { demo_component: COMPONENT_TAG, demonstration: demoName },
  };

  const existing = await findDemoClient(client, demoName);
  const app = existing
    ? await client.patch(`/clients/${existing.client_id}`, body)
    : await client.post('/clients', body);

  const connection = await resolveConnection(client, settings.personas.connection);
  await client.patch(`/connections/${connection.id}/clients`, [{ client_id: app.client_id, status: true }]);

  const issuer = client.issuer;
  return {
    clientId: app.client_id,
    created: !existing,
    connection: connection.name,
    loginUrl: buildLoginUrl({ publicUrl, issuer, clientId: app.client_id, settings }),
  };
}

export async function removeDemoApp(client, demoName) {
  const existing = await findDemoClient(client, demoName);
  if (!existing) return { removed: false };
  await client.delete(`/clients/${existing.client_id}`);
  return { removed: true, clientId: existing.client_id };
}
