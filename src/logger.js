const SECRET_KEYS = /secret|password|token|authorization/i;

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEYS.test(k) ? '[REDACTED]' : redact(v)]),
    );
  }
  return value;
}

function write(level, msg, fields = {}) {
  if (process.env.LOG_LEVEL === 'silent') return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...redact(fields) });
  (level === 'error' ? console.error : console.log)(line);
}

export function createLogger(base = {}) {
  return {
    info: (msg, f) => write('info', msg, { ...base, ...f }),
    warn: (msg, f) => write('warn', msg, { ...base, ...f }),
    error: (msg, f) => write('error', msg, { ...base, ...f }),
    child: (extra) => createLogger({ ...base, ...extra }),
  };
}

export const logger = createLogger({ component: 'ciam-demo-accelerator' });
