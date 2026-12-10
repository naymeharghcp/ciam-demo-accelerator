/**
 * Industry presets let a technical seller pick one value ("finserv", "retail", ...)
 * in the demo platform and get a coherent, story-ready tenant: colours, login copy,
 * personas that map to the demo narrative, and which actions trigger step-up MFA.
 */
export const PRESETS = {
  generic: {
    tagline: 'Secure, seamless sign-in',
    colors: { primary: '#4f46e5', background: '#0f172a' },
    stepUpScopes: ['admin:all'],
    personas: [
      { given_name: 'Casey', family_name: 'Customer', role: 'customer' },
      { given_name: 'Vic', family_name: 'Premium', role: 'vip' },
      { given_name: 'Ada', family_name: 'Admin', role: 'admin' },
    ],
  },
  finserv: {
    tagline: 'Banking you can trust',
    colors: { primary: '#0b4f9c', background: '#06203f' },
    stepUpScopes: ['transfer:funds', 'update:payees'],
    personas: [
      { given_name: 'Riley', family_name: 'Retail', role: 'customer' },
      { given_name: 'Priya', family_name: 'Private', role: 'vip' },
      { given_name: 'Alex', family_name: 'Advisor', role: 'admin' },
    ],
  },
  retail: {
    tagline: 'Your favourite store, one login away',
    colors: { primary: '#e4572e', background: '#2b1d16' },
    stepUpScopes: ['update:payment_methods', 'redeem:points'],
    personas: [
      { given_name: 'Sam', family_name: 'Shopper', role: 'customer' },
      { given_name: 'Gina', family_name: 'Gold', role: 'vip' },
      { given_name: 'Mo', family_name: 'Manager', role: 'admin' },
    ],
  },
  healthcare: {
    tagline: 'Your health, securely in your hands',
    colors: { primary: '#0f9d8a', background: '#083b36' },
    stepUpScopes: ['read:health_records', 'share:health_records'],
    personas: [
      { given_name: 'Pat', family_name: 'Patient', role: 'customer' },
      { given_name: 'Cara', family_name: 'Caregiver', role: 'vip' },
      { given_name: 'Dr Lee', family_name: 'Clinician', role: 'admin' },
    ],
  },
};

/** Roles that always trigger step-up MFA in the post-login Action. */
export const STEP_UP_ROLES = ['vip', 'admin'];
