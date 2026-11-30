import { buildDataSourceOptions } from '../../src/db/typeorm.options';

// TC-M1-163 failed queries (logged with their parameters) are logged only outside production
describe('buildDataSourceOptions logging', () => {
  const url = 'postgres://u:p@localhost:5432/db';

  it('does not log query errors in production, but keeps warnings and migrations', () => {
    const options = buildDataSourceOptions({ DATABASE_URL: url, NODE_ENV: 'production' });
    expect(options.logging).toEqual(['warn', 'migration']);
  });

  it('logs query errors in development and tests', () => {
    for (const NODE_ENV of ['development', 'test', undefined]) {
      const options = buildDataSourceOptions({ DATABASE_URL: url, NODE_ENV });
      expect(options.logging).toEqual(['error', 'warn', 'migration']);
    }
  });

  it('still needs DATABASE_URL', () => {
    expect(() => buildDataSourceOptions({})).toThrow('DATABASE_URL is not set');
  });
});
