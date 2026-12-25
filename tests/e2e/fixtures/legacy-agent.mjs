// Store the pre-connections profile before the first navigation. A running
// page can consume the one-time migration between a storage write and reload.
export function legacyAgentStorage(port, preferences = []) {
  const origin = `http://127.0.0.1:${port}`;
  const value = JSON.stringify({ apiKey: 'sk-ant-test', model: 'claude-opus-5-5', effort: 'medium', baseURL: 'https://stub.wubl.test' });
  return { cookies: [], origins: [{ origin, localStorage: [{ name: 'wubl.agent', value }, ...preferences] }] };
}
