import { describe, expect, test } from 'vitest';
import { missingRequired, dbNameLabel, missingMessage } from './datasourceRequired';

describe('the fields a connection cannot be saved or tested without', () => {
  test('BigQuery: a name and a project, no host', () => {
    expect(missingRequired({ dbType: 'bigquery', name: '', host: '', dbName: '' })).toEqual(['Name', 'Project ID']);
  });
  test('engines reached by host need one, as the server does', () => {
    for (const dbType of ['postgres', 'mysql', 'mssql', 'clickhouse', 'redshift']) {
      expect(missingRequired({ dbType, name: 'x', host: '', dbName: '' })).toEqual(['Host', 'Database name']);
    }
    expect(missingRequired({ dbType: 'postgres', name: 'x', host: 'h', dbName: 'db' })).toEqual([]);
  });
  test('each engine\'s own essentials, under its own labels', () => {
    expect(missingRequired({ dbType: 'snowflake', name: 'x', dbName: ' ', extraConfig: {} })).toEqual(['Account identifier', 'Database']);
    expect(missingRequired({ dbType: 'databricks', name: 'x', host: 'h', dbName: 'd', extraConfig: {} })).toEqual(['HTTP path']);
    expect(missingRequired({ dbType: 'oracle', name: 'x', host: 'h', dbName: '' })).toEqual(['Service name']);
    expect(dbNameLabel('mysql')).toBe('Database name');
  });
  test('a test needs no name; a database file needs neither host nor database', () => {
    expect(missingRequired({ dbType: 'postgres', name: '', host: 'h', dbName: 'd' }, { forTest: true })).toEqual([]);
    expect(missingRequired({ dbType: 'duckdb', name: 'x', dbName: '' }, { isFileSource: true })).toEqual([]);
  });
  test('the message lists them', () => {
    expect(missingMessage(['Name'])).toBe('Fill in Name to save.');
    expect(missingMessage(['Name', 'Host', 'Project ID'], 'test the connection')).toBe('Fill in Name, Host and Project ID to test the connection.');
  });
});
