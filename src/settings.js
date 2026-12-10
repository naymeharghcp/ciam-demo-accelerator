import { PRESETS, STEP_UP_ROLES } from './presets/index.js';

const HEX = /^#[0-9a-f]{6}$/i;

export function titleCase(slug) {
  return String(slug)
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Merge component.settings over the chosen industry preset. Every setting is optional,
 * so an empty `settings: {}` (as in the platform's example payload) still yields a full demo.
 */
export function resolveSettings(payload) {
  const s = payload.component?.settings || {};
  const presetName = PRESETS[s.preset] ? s.preset : 'generic';
  const preset = PRESETS[presetName];
  const brandName = s.brandName || titleCase(payload.demonstration.name);

  const pick = (value, fallback) => (HEX.test(value || '') ? value : fallback);

  return {
    preset: presetName,
    brand: {
      name: brandName,
      tagline: s.tagline || preset.tagline,
      // Auth0 only accepts https logo URLs; a bad value would fail the whole branding step.
      logoUrl: /^https:\/\/\S+$/i.test(s.logoUrl || '') ? s.logoUrl : '',
      supportEmail: s.supportEmail || payload.demonstration.owner,
      primaryColor: pick(s.primaryColor, preset.colors.primary),
      backgroundColor: pick(s.backgroundColor, preset.colors.background),
    },
    features: {
      branding: s.features?.branding !== false,
      security: s.features?.security !== false,
      stepUpMfa: s.features?.stepUpMfa !== false,
      personas: s.features?.personas !== false,
      demoApp: s.features?.demoApp !== false,
    },
    mfa: {
      // "step-up": MFA only when the Action decides it's needed (risk / role / sensitive scope).
      // "always": tenant-wide MFA policy for every login.
      mode: s.mfa?.mode === 'always' ? 'always' : 'step-up',
      stepUpRoles: s.mfa?.stepUpRoles || STEP_UP_ROLES,
      stepUpScopes: s.mfa?.stepUpScopes || preset.stepUpScopes,
    },
    personas: {
      connection: s.personas?.connection || 'Username-Password-Authentication',
      emailDomain: s.personas?.emailDomain || 'example.com',
      list: s.personas?.list || preset.personas,
    },
  };
}
