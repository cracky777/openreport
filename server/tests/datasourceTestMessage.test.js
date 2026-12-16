const { explainConnectionError } = require('../routes/datasources');

describe('what a failed connection test says', () => {
  test('BigQuery without credentials says to paste a key', () => {
    const msg = explainConnectionError('bigquery', new Error('Could not load the default credentials. Browse to https://cloud.google.com/docs/authentication/getting-started for more information.'));
    expect(msg).toMatch(/Service Account Key/);
    expect(msg).not.toMatch(/Browse to/);
  });
  test('any other error is passed on as is', () => {
    expect(explainConnectionError('postgres', new Error('password authentication failed'))).toBe('password authentication failed');
    expect(explainConnectionError('bigquery', new Error('Not found: Dataset x'))).toBe('Not found: Dataset x');
  });
});
