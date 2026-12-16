import { describe, it, expect } from 'vitest';
import { ago, copySummary } from './sourceCopies';

const NOW = Date.parse('2026-12-16T12:00:00Z');

describe('ago', () => {
  it('says how old, in the largest unit', () => {
    expect(ago('2026-12-16T11:59:30Z', NOW)).toBe('just now');
    expect(ago('2026-12-16T11:57:00Z', NOW)).toBe('3 minutes ago');
    expect(ago('2026-12-16T11:00:00Z', NOW)).toBe('1 hour ago');
    expect(ago('2026-12-14T12:00:00Z', NOW)).toBe('2 days ago');
    expect(ago('2026-11-01T12:00:00Z', NOW)).toMatch(/^on /);
    expect(ago('nope', NOW)).toBe('');
  });
});

describe('copySummary', () => {
  const base = { tables: 2, rows: 1500, builtAt: '2026-12-16T11:00:00Z', status: 'ready' };
  it('a ready copy says rows, tables and age', () => {
    expect(copySummary(base, NOW)).toEqual({ text: '1,500 rows from 2 tables, copied 1 hour ago', tone: 'ok' });
  });
  it('a copy not made yet says when it will be', () => {
    expect(copySummary({ ...base, builtAt: null, status: 'pending', tables: 1 }, NOW).text).toMatch(/^1 table to copy/);
  });
  it('a failed refresh keeps the last copy in view', () => {
    expect(copySummary({ ...base, status: 'failed' }, NOW)).toEqual({ text: expect.stringMatching(/the last refresh failed$/), tone: 'error' });
    expect(copySummary({ ...base, status: 'failed', builtAt: null }, NOW)).toEqual({ text: 'the copy failed', tone: 'error' });
  });
  it('a copy being made says so', () => {
    expect(copySummary({ ...base, status: 'building' }, NOW)).toEqual({ text: 'copying 2 tables…', tone: 'pending' });
  });
});
