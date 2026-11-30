// The cost of each request to an assistant: all its provider calls on ONE
// ai_usage row, failed requests included, nothing counted outside a request.
const { db } = require('./helpers/testApp');
const meter = require('../utils/ai/meter');
const { chat, runTurn } = require('../utils/ai/providers');

const config = { provider: 'openai-compat', baseUrl: 'http://llm.test/v1', model: 'm1', apiKey: 'k' };
const TOOLS = [{ name: 'ping', description: 'd', parameters: { type: 'object', properties: {} } }];
const answer = (message, usage) => ({ ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message }], usage }) });
const rows = (assistant) => db.prepare('SELECT * FROM ai_usage WHERE assistant = ? ORDER BY id').all(assistant);

test('the steps of a turn add up on one row', async () => {
  const fetch = jest.fn()
    .mockResolvedValueOnce(answer({ content: '', tool_calls: [{ id: 'c1', function: { name: 'ping', arguments: '{}' } }] },
      { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 800 } }))
    .mockResolvedValueOnce(answer({ content: 'done' }, { prompt_tokens: 1200, completion_tokens: 30 }));
  const ctx = { assistant: 'talk', config, source: 'instance', userId: 'u1', organizationId: 'o1', modelId: 'm' };
  const out = await meter.measure(ctx, () => runTurn({
    config, system: 'S', messages: [{ role: 'user', text: 'q' }], tools: TOOLS, maxSteps: 3,
    execute: () => ({ result: { ok: true }, end: false }),
  }, { chat: (req) => chat(req, { fetch }) }));
  expect(out.text).toBe('done');
  const [r] = rows('talk');
  expect(r).toMatchObject({
    calls: 2, input_tokens: 200 + 1200, cache_read_tokens: 800, output_tokens: 80,
    user_id: 'u1', organization_id: 'o1', model_id: 'm', source: 'instance', provider: 'openai-compat', model: 'm1', ok: 1,
  });
});

test('a failed request still counts what it spent', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(answer({ content: 'x' }, { prompt_tokens: 10, completion_tokens: 2 }));
  const run = async () => { await chat({ config, system: 'S', messages: [] }, { fetch }); throw new Error('boom'); };
  await expect(meter.measure({ assistant: 'failing', config }, run)).rejects.toThrow('boom');
  expect(rows('failing')).toMatchObject([{ calls: 1, input_tokens: 10, output_tokens: 2, ok: 0 }]);
});

test('no provider call, no row; a call outside a request counts nothing', async () => {
  await meter.measure({ assistant: 'idle', config }, async () => 'nothing');
  expect(rows('idle')).toHaveLength(0);
  const before = db.prepare('SELECT COUNT(*) n FROM ai_usage').get().n;
  await chat({ config, system: 'S', messages: [] }, { fetch: jest.fn().mockResolvedValueOnce(answer({ content: 'x' }, { prompt_tokens: 1 })) });
  expect(db.prepare('SELECT COUNT(*) n FROM ai_usage').get().n).toBe(before);
});

test('the Claude subscription reports its own cost', () => {
  const t = meter.measure({ assistant: 'sdk', config: { provider: 'claude-subscription' } }, async () => {
    meter.add({ inputTokens: 5, outputTokens: 1, costUsd: 0.012 });
    meter.add({ inputTokens: 5, outputTokens: 1, costUsd: 0.008 });
  });
  return t.then(() => expect(rows('sdk')[0].cost_usd).toBeCloseTo(0.02));
});
