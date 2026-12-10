import { randomBytes } from 'node:crypto';

/**
 * Demo personas: seed users whose roles map onto the demo story
 * (e.g. a normal customer logs straight in, a VIP/admin is stepped-up to MFA).
 * Credentials are returned in deploymentData so the seller can log in immediately.
 */
export const COMPONENT_TAG = 'ciam-demo-accelerator';

function slug(v) {
  return String(v).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function personaEmail(persona, demoName, domain) {
  return `${slug(persona.given_name)}.${slug(persona.family_name)}+${slug(demoName)}@${domain}`;
}

export function generatePassword() {
  // Meets Auth0 "excellent" policy: length, upper, lower, digit, special, no 3 identical chars in a row.
  for (;;) {
    const pwd = `Demo-${randomBytes(12).toString('base64url')}-7a!`;
    if (!/(.)\1\1/.test(pwd)) return pwd;
  }
}

/** Find the database connection by name, falling back to the first Auth0 database connection. */
export async function resolveConnection(client, name) {
  const byName = await client.get('/connections', { query: { strategy: 'auth0', name } });
  if (Array.isArray(byName) && byName.length) return byName[0];
  const any = await client.get('/connections', { query: { strategy: 'auth0' } });
  if (Array.isArray(any) && any.length) return any[0];
  throw new Error('no Auth0 database connection found to create personas in');
}

export async function applyPersonas(client, settings, demoName) {
  const { name: connection } = await resolveConnection(client, settings.personas.connection);
  const users = [];

  for (const persona of settings.personas.list) {
    const email = personaEmail(persona, demoName, settings.personas.emailDomain);
    const password = generatePassword();
    const app_metadata = { demo_role: persona.role, demo_component: COMPONENT_TAG, demonstration: demoName };
    const profile = {
      given_name: persona.given_name,
      family_name: persona.family_name,
      name: `${persona.given_name} ${persona.family_name}`,
    };

    let userId;
    try {
      const created = await client.post('/users', {
        connection,
        email,
        password,
        email_verified: true,
        ...profile,
        app_metadata,
      });
      userId = created.user_id;
    } catch (err) {
      if (err.status !== 409) throw err;
      // Already exists (re-attach): reset password so the returned credentials are valid.
      const [existing] = (await client.get('/users-by-email', { query: { email } })) || [];
      if (!existing) throw err;
      userId = existing.user_id;
      await client.patch(`/users/${encodeURIComponent(userId)}`, { connection, password, ...profile, app_metadata });
    }

    users.push({ email, password, role: persona.role, userId });
  }

  return { connection, users };
}

/**
 * Delete personas for this demonstration. Lookup by email is immediately consistent
 * (user search is not), so a detach straight after attach still finds them; the tagged
 * search catches personas created with different settings.
 */
export async function removePersonas(client, settings, demoName) {
  const ids = new Set();
  for (const persona of settings.personas.list) {
    const email = personaEmail(persona, demoName, settings.personas.emailDomain);
    const matches = (await client.get('/users-by-email', { query: { email } })) || [];
    matches.filter((u) => u.app_metadata?.demo_component === COMPONENT_TAG).forEach((u) => ids.add(u.user_id));
  }

  const found = await client.get('/users', {
    query: {
      q: `app_metadata.demo_component:"${COMPONENT_TAG}" AND app_metadata.demonstration:"${demoName}"`,
      search_engine: 'v3',
      per_page: '100',
    },
  });
  (Array.isArray(found) ? found : found?.users || []).forEach((u) => ids.add(u.user_id));

  for (const id of ids) await client.delete(`/users/${encodeURIComponent(id)}`);
  return { removed: ids.size };
}
