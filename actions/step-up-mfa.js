/**
 * CIAM Demo Accelerator - Adaptive step-up MFA (post-login trigger)
 *
 * Challenges for MFA only when there is a reason to, and tells the app *why*
 * via an ID token claim so the demo can narrate the decision on screen.
 *
 * Secrets (set by the component):
 *   STEP_UP_ROLES  - comma separated app_metadata.demo_role values that always need MFA
 *   STEP_UP_SCOPES - comma separated sensitive scopes that need MFA when requested
 */
exports.onExecutePostLogin = async (event, api) => {
  const NS = 'https://demo.okta.com/';
  const MFA_ACR = 'http://schemas.openid.net/pape/policies/2007/06/multi-factor';
  const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

  const stepUpRoles = list(event.secrets.STEP_UP_ROLES);
  const stepUpScopes = list(event.secrets.STEP_UP_SCOPES);
  const role = event.user.app_metadata && event.user.app_metadata.demo_role;
  const requested = new Set([
    ...String((event.request && event.request.query && event.request.query.scope) || '').split(' '),
    ...((event.transaction && event.transaction.requested_scopes) || []),
  ]);

  const reasons = [];
  if (role && stepUpRoles.includes(role)) reasons.push(`role:${role}`);
  const sensitive = stepUpScopes.filter((s) => requested.has(s));
  if (sensitive.length) reasons.push(`scope:${sensitive.join(',')}`);
  if (((event.transaction && event.transaction.acr_values) || []).includes(MFA_ACR)) reasons.push('app-requested');
  const risk = event.authentication && event.authentication.riskAssessment;
  if (risk && risk.confidence === 'low') reasons.push('risk:low-confidence');

  const alreadyDidMfa = ((event.authentication && event.authentication.methods) || []).some((m) => m.name === 'mfa');
  if (reasons.length && !alreadyDidMfa) {
    api.multifactor.enable('any', { allowRememberBrowser: false });
  }

  api.idToken.setCustomClaim(`${NS}mfa_reasons`, reasons);
  if (role) api.idToken.setCustomClaim(`${NS}demo_role`, role);
};
