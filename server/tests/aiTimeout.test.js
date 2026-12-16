process.env.DATASOURCE_ENC_KEY = process.env.DATASOURCE_ENC_KEY || 'a'.repeat(64);

require('./helpers/testApp');
const { setQueryTimeoutMs, getAiTimeoutMs, AI_TIMEOUT_MARGIN_MS } = require('../utils/settingsHelper');
const { aiTimeoutMs } = require('../utils/ai/providers');

// The assistant waits on its provider as long as a query may run, plus a
// margin to think and write the request: raising the query timeout in Admin
// must not leave the AI giving up at one minute.
describe('AI timeout follows the query timeout', () => {
  afterAll(() => setQueryTimeoutMs(60_000));

  test('query timeout + margin, above the floor', () => {
    setQueryTimeoutMs(300_000);
    expect(getAiTimeoutMs(60_000)).toBe(300_000 + AI_TIMEOUT_MARGIN_MS);
    expect(aiTimeoutMs(60_000)).toBe(300_000 + AI_TIMEOUT_MARGIN_MS);
  });

  test('never below the floor', () => {
    setQueryTimeoutMs(5_000);
    expect(getAiTimeoutMs(60_000)).toBe(60_000);
    expect(getAiTimeoutMs(180_000)).toBe(180_000);
  });
});
