// Snowflake ne se joint ni par hôte ni par port : l'identifiant de compte porte
// la région et le cloud, et l'entrepôt (le calcul) est distinct de la base (les
// données) — sans entrepôt assigné, toute requête est refusée.
//
// Rien ici ne remplace un essai contre un vrai compte ; ce test fige la
// plomberie que le SDK ne montrera qu'à la connexion : la forme de la config,
// et les deux requêtes d'introspection. La seconde compte double, parce que
// Snowflake plie les noms non cités en MAJUSCULES : sans alias cités en
// minuscules, l'application lirait `table_name` sur des lignes qui portent
// TABLE_NAME, et l'écran resterait vide sans erreur.
const created = [];
const executed = [];

const fakeConnection = () => ({
  connect: (cb) => cb(null),
  destroy: (cb) => cb && cb(),
  execute: ({ sqlText, binds, complete }) => {
    executed.push({ sqlText, binds });
    complete(null, {}, []);
    return { cancel: (cb) => cb && cb() };
  },
});

jest.mock('snowflake-sdk', () => ({
  configure: () => {},
  // Le test de connexion ouvre sa propre connexion ; le reste passe par le pool.
  createConnection: (opts) => { created.push(opts); return fakeConnection(); },
  createPool: (opts) => {
    created.push(opts);
    return {
      use: (fn) => Promise.resolve().then(() => fn(fakeConnection())),
      drain: () => Promise.resolve(),
      clear: () => Promise.resolve(),
    };
  },
}), { virtual: true });

const { createConnection, snowflakeAccount, snowflakeError } = require('../utils/dbConnector');

const connect = (extra) => createConnection({
  db_type: 'snowflake', host: '', port: 0, db_name: 'ANALYTICS',
  db_user: 'u', db_password: 'p',
  extra_config: JSON.stringify({ account: 'myorg-myaccount', warehouse: 'COMPUTE_WH', ...extra }),
});

beforeEach(() => { created.length = 0; executed.length = 0; });

describe('configuration de connexion', () => {
  test('compte, entrepôt et base atteignent le SDK', async () => {
    await connect().testConnection();
    expect(created[0]).toMatchObject({
      account: 'myorg-myaccount', warehouse: 'COMPUTE_WH',
      database: 'ANALYTICS', username: 'u', password: 'p',
    });
  });

  test('schéma et rôle ne sont transmis que s’ils sont renseignés', async () => {
    await connect().testConnection();
    expect('schema' in created[0]).toBe(false);
    expect('role' in created[0]).toBe(false);
    created.length = 0;
    await connect({ schema: 'PUBLIC', role: 'ANALYST' }).testConnection();
    expect(created[0].schema).toBe('PUBLIC');
    expect(created[0].role).toBe('ANALYST');
  });

  test('la requête est étiquetée pour être reconnaissable dans QUERY_HISTORY', async () => {
    await connect().testConnection();
    expect(created[0].application).toBe('OpenReport');
  });
});

describe('introspection', () => {
  test('les colonnes du catalogue sont ré-aliasées en minuscules', async () => {
    await connect().getTables();
    const sql = executed[0].sqlText;
    expect(sql).toContain('AS "table_schema"');
    expect(sql).toContain('AS "table_name"');
    expect(sql).toContain("table_schema <> 'INFORMATION_SCHEMA'");
  });

  test('getColumns paramètre schéma et table au lieu de les interpoler', async () => {
    const c = connect();
    await c.getColumns('SALES.ORDERS');
    expect(executed[0].binds).toEqual(['SALES', 'ORDERS']);
    expect(executed[0].sqlText).not.toContain('SALES');
    await c.getColumns('ORDERS');
    expect(executed[1].binds).toEqual(['PUBLIC', 'ORDERS']);
  });
});

describe('délai maximum', () => {
  // Best-effort, comme le SET statement_timeout de PostgreSQL : un rôle
  // restreint peut refuser l'ALTER SESSION, et le garde-fou JS reste la limite.
  test('le délai est posé en secondes avant la requête', async () => {
    await connect().queryCancellable('SELECT 1', { timeoutMs: 45000 }).promise;
    expect(executed[0].sqlText).toBe('ALTER SESSION SET STATEMENT_TIMEOUT_IN_SECONDS = 45');
    expect(executed[1].sqlText).toBe('SELECT 1');
  });

  test('sans délai, aucune session n’est modifiée', async () => {
    await connect().queryCancellable('SELECT 1').promise;
    expect(executed).toHaveLength(1);
    expect(executed[0].sqlText).toBe('SELECT 1');
  });
});

describe('identifiant de compte', () => {
  // On colle souvent l'URL entière de Snowsight : le SDK n'en veut que
  // l'identifiant, et refuse le reste avec un message sibyllin.
  test.each([
    ['myorg-myaccount', 'myorg-myaccount'],
    ['  myorg-myaccount  ', 'myorg-myaccount'],
    ['https://myorg-myaccount.snowflakecomputing.com', 'myorg-myaccount'],
    ['https://xy12345.eu-west-1.aws.snowflakecomputing.com/console/login#/', 'xy12345.eu-west-1.aws'],
    ['xy12345.eu-west-1.aws.snowflakecomputing.com', 'xy12345.eu-west-1.aws'],
  ])('%s → %s', (input, expected) => {
    expect(snowflakeAccount(input)).toBe(expected);
  });

  test('l’URL collée atteint le SDK réduite à l’identifiant', async () => {
    await connect({ account: 'https://myorg-myaccount.snowflakecomputing.com/' }).testConnection();
    expect(created[0].account).toBe('myorg-myaccount');
  });
});

describe('erreurs de connexion', () => {
  // Un compte inconnu revient en « Request to Snowflake failed. » et HTTP 404 ;
  // un compte qui ne répond pas fait patienter le SDK cinq minutes en silence.
  test('un compte inconnu le dit', () => {
    const err = snowflakeError({ name: 'RequestFailedError', message: 'Request to Snowflake failed.', response: { status: 404 } });
    expect(err.message).toMatch(/does not know this account identifier/);
  });

  test('le délai du pool devient un message qui dit quoi vérifier', () => {
    const err = snowflakeError(Object.assign(new Error('ResourceRequest timed out'), { name: 'TimeoutError' }));
    expect(err.code).toBe('TIMEOUT');
    expect(err.message).toMatch(/did not answer within 30s/);
  });

  test('une autre erreur reste celle du SDK', () => {
    const original = new Error('Incorrect username or password was specified.');
    expect(snowflakeError(original)).toBe(original);
  });
});
