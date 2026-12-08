// The daily ping of a self-hosted instance sends exactly what the admin page
// shows, stays silent when turned off, and the collector keeps one row per
// instance without the caller's address.
const express = require('express');
const request = require('supertest');
const db = require('../db');
const telemetry = require('../utils/telemetry');
const { setSetting } = require('../utils/settingsHelper');

const okFetch = (body) => jest.fn(async () => ({ ok: true, json: async () => body }));

afterEach(() => {
  delete process.env.OPENREPORT_TELEMETRY;
  delete process.env.OPENREPORT_CLOUD;
  setSetting('telemetry_enabled', true);
});

describe('telemetry ping', () => {
  test('sends the five announced fields and nothing else', async () => {
    const fetchImpl = okFetch({ latest: '9.0.0' });
    await telemetry.ping({ fetchImpl });
    const sent = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(Object.keys(sent).sort()).toEqual(['ai', 'databases', 'install', 'instanceId', 'version']);
    expect(sent).toEqual(telemetry.payload());
    expect(sent.instanceId).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('keeps the same instance id between pings', () => {
    expect(telemetry.payload().instanceId).toBe(telemetry.payload().instanceId);
  });

  test('brings back the latest release for the update notice', async () => {
    await telemetry.ping({ fetchImpl: okFetch({ latest: '9.0.0' }) });
    expect(telemetry.status()).toMatchObject({ latest: '9.0.0', updateAvailable: true });
  });

  test('sends nothing when the admin turned it off', async () => {
    telemetry.setEnabled(false);
    const fetchImpl = okFetch({});
    expect(await telemetry.ping({ fetchImpl })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(telemetry.status()).toMatchObject({ enabled: false, updateAvailable: false, latest: null });
  });

  test.each([['OPENREPORT_TELEMETRY', '0', 'env'], ['OPENREPORT_TELEMETRY', 'off', 'env'], ['OPENREPORT_CLOUD', '1', 'hosted']])(
    '%s=%s turns it off whatever the admin chose', async (name, value, reason) => {
      process.env[name] = value;
      const fetchImpl = okFetch({});
      await telemetry.ping({ fetchImpl });
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(telemetry.forcedOff()).toBe(reason);
    });

  test('an unreachable server is ignored', async () => {
    await expect(telemetry.ping({ fetchImpl: async () => { throw new Error('offline'); } })).resolves.toBeNull();
  });

  test('compares versions', () => {
    expect(telemetry.isNewer('0.10.0', '0.9.3')).toBe(true);
    expect(telemetry.isNewer('0.6.0', '0.6.0')).toBe(false);
    expect(telemetry.isNewer('0.6.0-rc.1', '0.6.0')).toBe(false);
  });
});

describe('telemetry collector', () => {
  const { createRouter, validPing } = require('../routes/telemetry');
  const app = express();
  app.use(express.json());
  app.use('/api/telemetry', createRouter({ fetchImpl: okFetch({ tag_name: 'v0.7.0' }) }));
  const good = { instanceId: '0b7a4c1e-2f3d-4e5a-8b9c-0d1e2f3a4b5c', version: '0.6.0', install: 'docker', databases: ['postgres', 'duckdb'], ai: true };

  test('stores one row per instance and answers the latest release', async () => {
    const res = await request(app).post('/api/telemetry/ping').send(good);
    expect(res.body).toEqual({ latest: '0.7.0' });
    await request(app).post('/api/telemetry/ping').send({ ...good, version: '0.7.0' });
    const rows = db.prepare('SELECT * FROM telemetry_instances WHERE instance_id = ?').all(good.instanceId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ version: '0.7.0', install: 'docker', databases: '["duckdb","postgres"]', ai: 1 });
    expect(Object.keys(rows[0]).join(' ')).not.toMatch(/ip|addr|host/i);
  });

  test.each([
    ['an extra field', { ...good, email: 'a@b.c' }],
    ['a made-up id', { ...good, instanceId: 'me' }],
    ['a free-text database', { ...good, databases: ['prod.acme.internal:5432'] }],
    ['an unknown install', { ...good, install: 'k8s' }],
  ])('refuses %s', async (_, body) => {
    expect(validPing(body)).toBeNull();
    expect((await request(app).post('/api/telemetry/ping').send(body)).status).toBe(400);
  });
});

// Security alerts and release news: an email the admin chose to give, sent apart
// from the ping and never inside it.
describe('admin contact for security alerts', () => {
  afterEach(() => setSetting('telemetry_contact', null));

  test('sends the email with the instance id to /contact, never in the ping', async () => {
    const fetchImpl = okFetch({ ok: true });
    expect(await telemetry.subscribe(' Admin@Acme.io ', { fetchImpl })).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toMatch(/\/api\/telemetry\/contact$/);
    expect(JSON.parse(init.body)).toEqual({ instanceId: telemetry.payload().instanceId, email: 'admin@acme.io', subscribe: true });
    expect(telemetry.status().contact).toBe('admin@acme.io');
    expect(JSON.stringify(telemetry.payload())).not.toMatch(/acme/);
  });

  test('keeps nothing when openreport.io did not get it', async () => {
    expect(await telemetry.subscribe('admin@acme.io', { fetchImpl: async () => { throw new Error('offline'); } })).toBe(false);
    expect(telemetry.status().contact).toBeNull();
  });

  test('refuses a malformed email and our hosted editions', async () => {
    const fetchImpl = okFetch({});
    expect(await telemetry.subscribe('not an email', { fetchImpl })).toBe(false);
    process.env.OPENREPORT_CLOUD = '1';
    expect(await telemetry.subscribe('admin@acme.io', { fetchImpl })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('unsubscribing tells openreport.io and forgets the email', async () => {
    await telemetry.subscribe('admin@acme.io', { fetchImpl: okFetch({}) });
    const fetchImpl = okFetch({});
    expect(await telemetry.unsubscribe({ fetchImpl })).toBe(true);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({ email: 'admin@acme.io', subscribe: false });
    expect(telemetry.status().contact).toBeNull();
  });
});

describe('contact collector', () => {
  const { createRouter, validContact } = require('../routes/telemetry');
  const app = express();
  app.use(express.json());
  app.use('/api/telemetry', createRouter({ fetchImpl: okFetch({ tag_name: 'v0.7.0' }) }));
  const id = '1c8b5d2f-3e4a-4b6c-9d0e-1f2a3b4c5d6e';
  const rows = () => db.prepare('SELECT * FROM telemetry_contacts WHERE instance_id = ?').all(id);

  test('keeps one email per instance, deletes it only with the matching instance', async () => {
    await request(app).post('/api/telemetry/contact').send({ instanceId: id, email: 'a@acme.io', subscribe: true });
    await request(app).post('/api/telemetry/contact').send({ instanceId: id, email: 'b@acme.io', subscribe: true });
    expect(rows()).toEqual([expect.objectContaining({ email: 'b@acme.io' })]);
    expect(Object.keys(rows()[0]).join(' ')).not.toMatch(/ip|addr|host/i);
    await request(app).post('/api/telemetry/contact').send({ instanceId: '0b7a4c1e-2f3d-4e5a-8b9c-0d1e2f3a4b5c', email: 'b@acme.io', subscribe: false });
    expect(rows()).toHaveLength(1);
    await request(app).post('/api/telemetry/contact').send({ instanceId: id, email: 'b@acme.io', subscribe: false });
    expect(rows()).toHaveLength(0);
  });

  test.each([
    ['an extra field', { instanceId: id, email: 'a@acme.io', subscribe: true, name: 'Bob' }],
    ['a made-up id', { instanceId: 'me', email: 'a@acme.io', subscribe: true }],
    ['no email', { instanceId: id, email: 'acme', subscribe: true }],
  ])('refuses %s', async (_, body) => {
    expect(validContact(body)).toBeNull();
    expect((await request(app).post('/api/telemetry/contact').send(body)).status).toBe(400);
  });
});

describe('first account', () => {
  const { buildApp } = require('./helpers/testApp');
  const app = buildApp();

  test('only the first account is offered the alerts, and only a ticked box subscribes', async () => {
    const subscribe = jest.spyOn(telemetry, 'subscribe').mockResolvedValue(true);
    expect((await request(app).get('/api/auth/first-account')).body).toEqual({ firstAccount: true });
    await request(app).post('/api/auth/register').send({ email: 'first@acme.io', password: 'a long enough password', updates: true });
    expect(subscribe).toHaveBeenCalledWith('first@acme.io');
    expect((await request(app).get('/api/auth/first-account')).body).toEqual({ firstAccount: false });
    await request(app).post('/api/auth/register').send({ email: 'second@acme.io', password: 'a long enough password', updates: true });
    expect(subscribe).toHaveBeenCalledTimes(1);
    subscribe.mockRestore();
  });
});
