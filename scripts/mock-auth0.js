// Local stand-in Auth0 tenant + demo platform callback, for running the demo without real credentials.
// GET /__state shows what the component configured; callbacks are printed as they arrive.
import { createMockAuth0 } from '../test/mockAuth0.js';

const port = Number(process.env.MOCK_PORT) || 4000;
const mock = createMockAuth0();

mock.app.get('/__state', (_req, res) => {
  const { actions, users, clients, enabledClients, requests, ...rest } = mock.state;
  res.json({
    ...rest,
    actions: [...actions.values()].map(({ code, ...a }) => a),
    users: [...users.values()].map(({ password, ...u }) => u),
    clients: [...clients.values()],
    enabledClients: Object.fromEntries(Object.entries(enabledClients).map(([k, v]) => [k, [...v]])),
  });
});

const origPush = mock.state.callbacks.push.bind(mock.state.callbacks);
mock.state.callbacks.push = (cb) => {
  console.log(`[callback] ${cb.state.padEnd(6)} ${cb.message}`);
  if (cb.deploymentData) console.log(JSON.stringify(cb.deploymentData, null, 2));
  return origPush(cb);
};

await mock.listen(port);
console.log(`Mock Auth0 tenant on http://127.0.0.1:${port}  (client: test-client / test-secret, state: /__state)`);
console.log('Mock Universal Login enabled: open demoApp.loginUrl from the attach output; any 6-digit code passes MFA.');
