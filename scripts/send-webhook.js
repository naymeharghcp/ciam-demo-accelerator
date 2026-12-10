// Send a sample webhook to the component.
// Usage: node scripts/send-webhook.js sample/attach.json
// Point at a real tenant with AUTH0_TOKEN_ENDPOINT / AUTH0_CLIENT_ID / AUTH0_CLIENT_SECRET,
// and pick a vertical with PRESET=finserv|retail|healthcare|generic.
import { readFileSync } from 'node:fs';

const file = process.argv[2] || 'sample/attach.json';
const target = process.env.WEBHOOK_URL || 'http://localhost:3000/webhook';
const payload = JSON.parse(readFileSync(file, 'utf8'));

const creds = payload.idp.management_credentials;
if (process.env.AUTH0_TOKEN_ENDPOINT) creds.tokenEndpoint = process.env.AUTH0_TOKEN_ENDPOINT;
if (process.env.AUTH0_CLIENT_ID) creds.clientId = process.env.AUTH0_CLIENT_ID;
if (process.env.AUTH0_CLIENT_SECRET) creds.clientSecret = process.env.AUTH0_CLIENT_SECRET;
if (process.env.CALLBACK_URL) payload.event.callback = process.env.CALLBACK_URL;
if (process.env.PRESET) payload.component.settings = { ...payload.component.settings, preset: process.env.PRESET };

const started = Date.now();
const res = await fetch(target, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    ...(process.env.WEBHOOK_SECRET && { authorization: `Bearer ${process.env.WEBHOOK_SECRET}` }),
  },
  body: JSON.stringify(payload),
});
console.log(`${payload.event.type} -> HTTP ${res.status} in ${Date.now() - started}ms`);
const text = await res.text();
if (text) console.log(text);
