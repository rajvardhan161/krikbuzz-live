import pg from 'pg';
import { expect, it } from 'vitest';
import { loadConfig } from '../server/config.ts';

const address = 'postgresql://postgres.ref:PASSWORD@db.example.com:5432/postgres';
const connect = (env: Record<string, string>) => new pg.Client({ connectionString: loadConfig(env).databaseUrl! });

it('passes a separate database password to Postgres exactly as typed, symbols included', () => {
  for (const password of ['simple123', 'p@ss#w/o:r?d', '100%25&[x]', "a'b!c+d=e"]) {
    const client = connect({ DATABASE_URL: address, DATABASE_PASSWORD: password });
    expect(client).toMatchObject({ password, user: 'postgres.ref', host: 'db.example.com', port: 5432, database: 'postgres' });
  }
});

it('leaves the address alone without a separate password', () => {
  expect(loadConfig({ DATABASE_URL: address }).databaseUrl).toBe(address);
  expect(loadConfig({ DATABASE_PASSWORD: 'x' }).databaseUrl).toBeNull();
});
