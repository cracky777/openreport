jest.mock('../utils/ai/providers', () => ({
  ...jest.requireActual('../utils/ai/providers'),
  chat: jest.fn(),
}));

const request = require('supertest');
const providers = require('../utils/ai/providers');
const { setAiConfig } = require('../utils/settingsHelper');
const conversations = require('../utils/ai/conversations');
const { buildApp, seedUser, seedDatasource, seedModel, seedReport, db } = require('./helpers/testApp');

const app = buildApp();
const say = (text) => ({ text, toolCalls: [], usage: null });
const call = (name, args) => ({ text: '', toolCalls: [{ id: `c_${name}`, name, args, argsError: null }], usage: null });

const ID_A = '11111111-aaaa-4aaa-8aaa-000000000001';
const ID_B = '11111111-aaaa-4aaa-8aaa-000000000002';
const ID_C = '11111111-aaaa-4aaa-8aaa-000000000003';

describe("the assistants' conversations, kept per user", () => {
  let alice, bob, admin, model, report;
  beforeAll(() => {
    alice = seedUser({ role: 'editor' });
    bob = seedUser({ role: 'editor' });
    admin = seedUser({ role: 'admin' });
    model = seedModel({ userId: alice, datasourceId: seedDatasource({ userId: alice }) });
    report = seedReport({ userId: alice, modelId: model });
  });
  beforeEach(() => {
    providers.chat.mockReset();
    setAiConfig({ provider: 'openai-compat', baseUrl: 'http://llm.test/v1', model: 'm', enabled: true, dataSharing: 'schema' });
  });

  const as = (uid) => ({
    put: (id, body) => request(app).put(`/api/ai/conversations/${id}`).set('x-test-user', uid).send(body),
    get: (id) => request(app).get(`/api/ai/conversations/${id}`).set('x-test-user', uid),
    list: (q) => request(app).get('/api/ai/conversations').query(q).set('x-test-user', uid),
    archive: (id) => request(app).post(`/api/ai/conversations/${id}/archive`).set('x-test-user', uid),
    del: (id) => request(app).delete(`/api/ai/conversations/${id}`).set('x-test-user', uid),
  });

  test('saved with the words and the cards, never what was read from the data', async () => {
    const res = await as(alice).put(ID_A, {
      surface: 'talk',
      contextId: model,
      messages: [
        { role: 'user', text: 'Sales by country for the Q3 budget review', at: 1 },
        { role: 'assistant', text: 'Here is a bar chart.', proposals: [{ kind: 'widgets', widgets: [{ type: 'bar', data: { rows: [{ secret: 42 }] } }] }], reads: [{ rows: [{ secret: 42 }] }], images: ['data:x'], at: 2 },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.title).toBe('Sales by country for the Q3 budget review');
    const got = (await as(alice).get(ID_A)).body;
    expect(got.messages[1].proposals[0].widgets[0].type).toBe('bar');
    expect(JSON.stringify(got)).not.toMatch(/secret|data:x/);
  });

  test("another user never reads, lists, overwrites, files or deletes it — an admin included", async () => {
    for (const uid of [bob, admin]) {
      expect((await as(uid).get(ID_A)).status).toBe(404);
      expect((await as(uid).list({ surface: 'talk', contextId: model })).body.conversations).toEqual([]);
      expect((await as(uid).put(ID_A, { surface: 'talk', contextId: model, messages: [{ role: 'user', text: 'mine now' }] })).status).toBe(404);
      expect((await as(uid).archive(ID_A)).body.ok).toBe(false);
      expect((await as(uid).del(ID_A)).status).toBe(404);
    }
    expect((await as(alice).get(ID_A)).body.messages[0].text).toMatch(/Q3 budget/);
  });

  test('one open conversation per assistant and subject: a new one files the previous in the history', async () => {
    await as(alice).put(ID_B, { surface: 'talk', contextId: model, messages: [{ role: 'user', text: 'Margin by product' }] });
    const listed = (await as(alice).list({ surface: 'talk', contextId: model })).body;
    expect(listed.current.id).toBe(ID_B);
    expect(listed.conversations.map((c) => [c.id, c.archived])).toEqual([[ID_B, false], [ID_A, true]]);
    expect(listed.keptDays).toBe(90);
    // Picked again from the history, the old one is the open one again.
    await as(alice).put(ID_A, { surface: 'talk', contextId: model, messages: (await as(alice).get(ID_A)).body.messages });
    expect((await as(alice).list({ surface: 'talk', contextId: model })).body.current.id).toBe(ID_A);
    // Filed, none is open.
    await as(alice).archive(ID_A);
    expect((await as(alice).list({ surface: 'talk', contextId: model })).body.current).toBeNull();
  });

  test('every assistant can look back through the same user\'s conversations, and only theirs', async () => {
    await as(bob).put(ID_C, { surface: 'help', messages: [{ role: 'user', text: 'Q3 budget of Bob, confidential' }, { role: 'assistant', text: 'Noted.' }] });
    providers.chat
      .mockResolvedValueOnce(call('recall_conversations', { query: 'Q3 budget' }))
      .mockResolvedValueOnce(say('In Let\'s Talk you asked for sales by country.'));
    const res = await request(app).post('/api/ai/help/chat').set('x-test-user', alice)
      .send({ messages: [{ role: 'user', text: 'What did we say about the Q3 budget?' }], conversationId: 'not-saved-yet-1234' });
    expect(res.status).toBe(200);
    const first = providers.chat.mock.calls[0][0];
    expect(first.tools.map((t) => t.name)).toContain('recall_conversations');
    expect(first.system).toContain('recall_conversations');
    const result = JSON.parse(providers.chat.mock.calls[1][0].messages.find((m) => m.role === 'tool').content);
    expect(result.conversations[0]).toMatchObject({ assistant: "Let's Talk", title: 'Sales by country for the Q3 budget review' });
    expect(result.conversations[0].about).toMatch(/^model /);
    expect(JSON.stringify(result)).not.toMatch(/Bob|confidential/);
  });

  test('the conversation asking is left out, and so is one about something the user can no longer open', () => {
    expect(conversations.recall(alice, { query: 'budget', excludeId: ID_A, nameOf: () => 'M' })).toEqual([]);
    expect(conversations.recall(alice, { query: 'budget', nameOf: () => null })).toEqual([]);
  });

  test('the assistant of the report editor and of the model editor get the same tool', async () => {
    providers.chat.mockResolvedValueOnce(say('ok'));
    await request(app).post(`/api/ai/reports/${report}/chat`).set('x-test-user', alice).send({ messages: [{ role: 'user', text: 'hi' }], pageContext: { widgets: [] } });
    expect(providers.chat.mock.calls[0][0].tools.map((t) => t.name)).toContain('recall_conversations');
  });

  test('kept as many days as the admin says after their last message', async () => {
    expect((await request(app).put('/api/admin/settings/ai-history').set('x-test-user', alice).send({ days: 5 })).status).toBe(403);
    expect((await request(app).put('/api/admin/settings/ai-history').set('x-test-user', admin).send({ days: 30 })).body.days).toBe(30);
    db.prepare("UPDATE ai_conversations SET updated_at = datetime('now', '-31 days') WHERE id = ?").run(ID_B);
    conversations.purgeExpired({ force: true });
    expect((await as(alice).get(ID_B)).status).toBe(404);
    expect((await as(alice).get(ID_A)).status).toBe(200);
    expect((await request(app).put('/api/admin/settings/ai-history').set('x-test-user', admin).send({ days: 0 })).body.days).toBe(1);
    await request(app).put('/api/admin/settings/ai-history').set('x-test-user', admin).send({ days: 90 });
  });

  test('a user can delete one conversation, or all of theirs', async () => {
    expect((await as(alice).del(ID_A)).status).toBe(200);
    expect((await as(alice).get(ID_A)).status).toBe(404);
    expect((await request(app).delete('/api/ai/conversations').set('x-test-user', bob)).body.removed).toBe(1);
  });
});
