import { describe, it, expect } from 'vitest';
import { nextSqlTableName, sqlTableProblem } from './sqlTables';

describe('nextSqlTableName', () => {
  it('takes the first free number', () => {
    expect(nextSqlTableName([])).toBe('sql_table_1');
    expect(nextSqlTableName([{ name: 'sql_table_1' }, { name: 'SQL_TABLE_2' }])).toBe('sql_table_3');
  });
});

describe('sqlTableProblem', () => {
  it('a named read query passes, its trailing semicolon too', () => {
    expect(sqlTableProblem({ name: 'sales', sql: 'SELECT 1;' })).toBeNull();
    expect(sqlTableProblem({ name: 'cte', sql: "WITH x AS (SELECT ';' AS a) SELECT * FROM x" })).toBeNull();
  });
  it('says what stops the others', () => {
    expect(sqlTableProblem({ name: '1x', sql: 'SELECT 1' })).toMatch(/starts with a letter/);
    expect(sqlTableProblem({ name: 'a', sql: 'SELECT 1' }, [{ name: 'a' }, { name: 'A' }])).toMatch(/Another SQL table/);
    expect(sqlTableProblem({ name: 'a', sql: ' ' })).toMatch(/Write the query/);
    expect(sqlTableProblem({ name: 'a', sql: 'SELECT 1; DROP TABLE t' })).toMatch(/One query only/);
    expect(sqlTableProblem({ name: 'a', sql: 'DELETE FROM t' })).toMatch(/starts with SELECT or WITH/);
  });
});
