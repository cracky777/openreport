// "Detect with AI" in the model editor (utils/ai/joinAssistant.js): the
// assistant names the joins from the draft's names and types; what it gives
// goes through the rules of the name detection before the editor applies it.
jest.mock('../utils/ai/providers', () => ({
  ...jest.requireActual('../utils/ai/providers'),
  chat: jest.fn(),
}));

const request = require('supertest');
const providers = require('../utils/ai/providers');
const { setAiConfig } = require('../utils/settingsHelper');
const { buildApp, seedUser, seedDatasource, seedModel } = require('./helpers/testApp');

const app = buildApp();
const call = (name, args) => ({ text: '', toolCalls: [{ id: `c_${name}`, name, args, argsError: null }], usage: null });

const DRAFT = {
  tables: ['ventes', 'referentiel', 'regions'],
  columns: {
    ventes: [{ name: 'date', type: 'DATE' }, { name: 'NUMCLI', type: 'INTEGER' }, { name: 'montant', type: 'DOUBLE' }],
    referentiel: [{ name: 'CLIENT_NO', type: 'INTEGER' }, { name: 'nom', type: 'VARCHAR' }, { name: 'zone', type: 'VARCHAR' }],
    regions: [{ name: 'zone', type: 'VARCHAR' }, { name: 'pays', type: 'VARCHAR' }],
  },
  joins: [],
  roles: {},
};

describe('Detect with AI', () => {
  let owner, model;
  beforeAll(() => {
    owner = seedUser({ role: 'editor' });
    model = seedModel({ userId: owner, datasourceId: seedDatasource({ userId: owner }) });
  });
  beforeEach(() => {
    providers.chat.mockReset();
    setAiConfig({ provider: 'openai-compat', baseUrl: 'http://llm.test/v1', model: 'm', enabled: true, dataSharing: 'schema' });
  });
  const ask = (body, uid = owner) => request(app).post(`/api/ai/models/${model}/joins`).set('x-test-user', uid).send(body);

  test('joins the names do not tell, and keeps only what passes the rules', async () => {
    providers.chat.mockResolvedValueOnce(call('propose_joins', {
      joins: [
        { from_table: 'ventes', from_column: 'NUMCLI', to_table: 'referentiel', to_column: 'CLIENT_NO', reason: 'customer number' },
        { from_table: 'referentiel', from_column: 'zone', to_table: 'regions', to_column: 'zone' },
        // Into the fact: refused.
        { from_table: 'regions', from_column: 'pays', to_table: 'ventes', to_column: 'montant' },
        // A column that does not exist: refused.
        { from_table: 'ventes', from_column: 'ghost', to_table: 'regions', to_column: 'zone' },
      ],
      roles: { ventes: 'fact', referentiel: 'dimension', regions: 'dimension', nowhere: 'fact' },
    }));
    const res = await ask(DRAFT);
    expect(res.status).toBe(200);
    expect(res.body.joins.map((j) => `${j.from_table}.${j.from_column}>${j.to_table}.${j.to_column}`))
      .toEqual(['ventes.NUMCLI>referentiel.CLIENT_NO', 'referentiel.zone>regions.zone']);
    expect(res.body.joins[0]).toMatchObject({ cardinality: { from: '*', to: '1' }, reason: 'customer number' });
    expect(res.body.roles).toEqual({ ventes: 'fact', referentiel: 'dimension', regions: 'dimension' });
    expect(res.body.skipped.map((s) => s.why)).toEqual(['it would point at a fact table', 'a column it names does not exist']);

    // It read names and types, never a row.
    const sent = providers.chat.mock.calls[0][0];
    expect(sent.tools.map((t) => t.name)).toEqual(['propose_joins']);
    expect(sent.messages[0].text).toContain('- ventes: date (DATE), NUMCLI (INTEGER), montant (DOUBLE)');
  });

  test('a join already drawn is not given again', async () => {
    providers.chat.mockResolvedValueOnce(call('propose_joins', {
      joins: [{ from_table: 'ventes', from_column: 'NUMCLI', to_table: 'referentiel', to_column: 'CLIENT_NO' }],
    }));
    const joins = [{ from_table: 'ventes', from_column: 'NUMCLI', to_table: 'referentiel', to_column: 'CLIENT_NO', cardinality: { from: '*', to: '1' } }];
    const res = await ask({ ...DRAFT, joins });
    expect(res.body.joins).toEqual([]);
    expect(providers.chat.mock.calls[0][0].messages[0].text).toContain('- ventes.NUMCLI → referentiel.CLIENT_NO');
  });

  test('without an AI configured, nothing is asked', async () => {
    setAiConfig({ provider: 'openai-compat', baseUrl: 'http://llm.test/v1', model: 'm', enabled: false, dataSharing: 'schema' });
    const res = await ask(DRAFT);
    expect(res.status).toBe(409);
    expect(providers.chat).not.toHaveBeenCalled();
  });

  test('only who may change the model asks; a malformed draft is refused', async () => {
    const stranger = seedUser({ role: 'editor' });
    expect((await ask(DRAFT, stranger)).status).toBe(403);
    expect((await ask({ ...DRAFT, tables: ['ventes'] })).status).toBe(400);
    expect((await ask({ ...DRAFT, columns: { ventes: ['x'] } })).status).toBe(400);
    expect(providers.chat).not.toHaveBeenCalled();
  });
});
