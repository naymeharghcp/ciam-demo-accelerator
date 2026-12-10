/**
 * Validate the demo platform webhook payload. Returns a list of human-readable errors
 * (empty when valid) so the caller gets a useful 400 instead of a stack trace.
 */
export const SUPPORTED_EVENTS = ['attach', 'detach'];

export function validatePayload(p) {
  const errors = [];
  const need = (cond, msg) => !cond && errors.push(msg);
  const isStr = (v) => typeof v === 'string' && v.trim().length > 0;

  if (!p || typeof p !== 'object') return ['body must be a JSON object'];

  need(SUPPORTED_EVENTS.includes(p.event?.type), `event.type must be one of: ${SUPPORTED_EVENTS.join(', ')}`);
  if (p.event?.callback !== undefined) {
    need(isStr(p.event.callback) && /^https?:\/\//i.test(p.event.callback), 'event.callback must be an http(s) URL');
  }
  need(isStr(p.demonstration?.name), 'demonstration.name is required');
  need(p.idp?.type === 'customer-identity', 'idp.type must be "customer-identity" (Auth0)');

  const creds = p.idp?.management_credentials;
  need(isStr(creds?.tokenEndpoint), 'idp.management_credentials.tokenEndpoint is required');
  need(isStr(creds?.clientId), 'idp.management_credentials.clientId is required');
  need(isStr(creds?.clientSecret), 'idp.management_credentials.clientSecret is required');

  const settings = p.component?.settings;
  need(settings === undefined || (settings && typeof settings === 'object' && !Array.isArray(settings)),
    'component.settings must be an object');

  return errors;
}
