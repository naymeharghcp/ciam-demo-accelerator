import { ManagementClient } from './auth0/managementClient.js';
import { createReporter } from './callback.js';
import { logger as rootLogger } from './logger.js';
import { resolveSettings } from './settings.js';
import { applyBranding } from './steps/branding.js';
import { applySecurity } from './steps/security.js';
import { applyStepUpAction, removeStepUpAction } from './steps/stepUpAction.js';
import { applyPersonas, removePersonas } from './steps/personas.js';

function demoScript(settings, personas) {
  const byRole = (role) => personas?.users.find((u) => u.role === role)?.email;
  const lines = [];
  if (byRole('customer')) lines.push(`Log in as ${byRole('customer')} - frictionless login, no MFA.`);
  if (byRole('vip')) lines.push(`Log in as ${byRole('vip')} - high-value user, stepped up to MFA (OTP or passkey).`);
  lines.push(
    `Request a sensitive scope (${settings.mfa.stepUpScopes.join(' / ')}) as any user - step-up MFA on demand.`,
    'Show the ID token claim https://demo.okta.com/mfa_reasons to explain why MFA was (or was not) required.',
    'Try a known-breached password at sign-up - blocked by breached password detection.',
  );
  return lines;
}

async function runSteps(steps, reporter, log) {
  const results = {};
  const errors = [];
  for (const [i, [name, fn]] of steps.entries()) {
    try {
      results[name] = await fn();
      await reporter.update(`${name} complete (${i + 1}/${steps.length})`);
    } catch (err) {
      log.error('step failed', { step: name, error: err.message });
      errors.push({ step: name, error: err.message });
      await reporter.update(`${name} failed: ${err.message} (${i + 1}/${steps.length})`);
    }
  }
  return { results, errors };
}

/**
 * Execute the component for a validated webhook payload.
 * Never throws: the outcome is reported via the callback and returned to the caller.
 */
export async function runComponent(payload, { fetchImpl = fetch, logger = rootLogger, pollIntervalMs } = {}) {
  const demo = payload.demonstration.name;
  const log = logger.child({ demonstration: demo, event: payload.event.type });
  const reporter = createReporter(payload.event.callback, { fetchImpl, logger: log });
  const creds = payload.idp.management_credentials;
  const client = new ManagementClient({ ...creds, fetchImpl });

  try {
    await client.getToken();
  } catch (err) {
    const message = `Could not authenticate to Auth0 Management API: ${err.message}`;
    await reporter.fail(message);
    return { state: 'fail', message };
  }

  if (payload.event.type === 'detach') {
    const { results, errors } = await runSteps(
      [
        ['Remove step-up MFA Action', () => removeStepUpAction(client)],
        ['Remove demo personas', () => removePersonas(client, resolveSettings(payload), demo)],
      ],
      reporter,
      log,
    );
    const state = errors.length ? 'fail' : 'finish';
    const message = errors.length ? 'Detach completed with errors' : 'Demo component detached';
    await reporter[state](message, { results, errors });
    return { state, message, results, errors };
  }

  const settings = resolveSettings(payload);
  await reporter.update(`Building "${settings.preset}" CIAM demo for ${settings.brand.name}`);

  const steps = [
    settings.features.branding && ['Branding', () => applyBranding(client, settings)],
    settings.features.security && ['Security policy', () => applySecurity(client, settings)],
    settings.features.stepUpMfa && ['Step-up MFA Action', () => applyStepUpAction(client, settings, { pollIntervalMs })],
    settings.features.personas && ['Demo personas', () => applyPersonas(client, settings, demo)],
  ].filter(Boolean);

  const { results, errors } = await runSteps(steps, reporter, log);
  const state = steps.length > 0 && errors.length === steps.length ? 'fail' : 'finish';
  const deploymentData = {
    tenant: client.domain,
    preset: settings.preset,
    branding: results.Branding,
    security: results['Security policy'],
    stepUpMfa: results['Step-up MFA Action'],
    personas: results['Demo personas'],
    demoScript: demoScript(settings, results['Demo personas']),
    errors,
  };
  const message =
    state === 'fail'
      ? 'Demo component failed to apply'
      : `Demo ready${errors.length ? ` with ${errors.length} warning(s)` : ''}`;
  await reporter[state](message, deploymentData);
  return { state, message, deploymentData };
}
