// Synthetic local audit, never installed in product or real verification.
const original = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url) !== 'https://www.hejuapi.com/api/log/token' || options?.method !== 'GET') throw new Error('FIXTURE_UNEXPECTED_TARGET');
  return original(process.env.EVERYONECODE_LOG_FIXTURE_URL, options);
};
