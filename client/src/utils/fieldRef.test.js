import { describe, it, expect } from 'vitest';
import { fieldRef } from './fieldRef';

describe('fieldRef', () => {
  it('BigQuery and the other backtick engines: no double quotes, which they read as text', () => {
    expect(fieldRef('orders', 'amount', 'bigquery')).toBe('`orders`.`amount`');
    expect(fieldRef('sales.orders', 'amount', 'mysql')).toBe('`sales`.`orders`.`amount`');
    expect(fieldRef('t', 'we`ird', 'bigquery')).toBe('`t`.`we``ird`');
  });
  it('the others: double quotes', () => {
    expect(fieldRef('sales.orders', 'amount', 'postgres')).toBe('"sales"."orders"."amount"');
    expect(fieldRef('t', 'c', 'duckdb')).toBe('"t"."c"');
    expect(fieldRef('t', 'c', undefined)).toBe('"t"."c"');
  });
});
