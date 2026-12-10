/**
 * Policy Configuration (tenant level): "secure by default" for a CIAM demo.
 *  - Enable MFA factors (OTP + passkey/biometrics via WebAuthn platform)
 *  - Tenant MFA policy: "always" sets all-applications; "step-up" leaves it to the Action
 *  - Attack protection: breached password detection, brute-force, suspicious IP throttling
 *
 * Each sub-setting is best effort: some features depend on the tenant's plan, so a
 * failure is recorded as a warning rather than aborting the whole demo build.
 */
export async function applySecurity(client, settings) {
  const applied = [];
  const warnings = [];

  const attempt = async (label, fn) => {
    try {
      await fn();
      applied.push(label);
    } catch (err) {
      warnings.push(`${label}: ${err.message}`);
    }
  };

  await attempt('mfa-factor:otp', () => client.put('/guardian/factors/otp', { enabled: true }));
  await attempt('mfa-factor:webauthn-platform', () =>
    client.put('/guardian/factors/webauthn-platform', { enabled: true }),
  );

  if (settings.mfa.mode === 'always') {
    await attempt('mfa-policy:all-applications', () => client.put('/guardian/policies', ['all-applications']));
  } else {
    // A tenant-wide policy would challenge everyone and defeat the step-up story.
    await attempt('mfa-policy:step-up-only', () => client.put('/guardian/policies', []));
  }

  await attempt('attack-protection:breached-passwords', () =>
    client.patch('/attack-protection/breached-password-detection', {
      enabled: true,
      shields: ['block', 'user_notification'],
      method: 'standard',
      stage: { 'pre-user-registration': { shields: ['block'] } },
    }),
  );
  await attempt('attack-protection:brute-force', () =>
    client.patch('/attack-protection/brute-force-protection', {
      enabled: true,
      shields: ['block', 'user_notification'],
      mode: 'count_per_identifier_and_ip',
      max_attempts: 5,
    }),
  );
  await attempt('attack-protection:suspicious-ip-throttling', () =>
    client.patch('/attack-protection/suspicious-ip-throttling', { enabled: true, shields: ['block'] }),
  );

  if (applied.length === 0) throw new Error(`no security settings could be applied (${warnings.join('; ')})`);
  return { mfaMode: settings.mfa.mode, applied, warnings };
}
