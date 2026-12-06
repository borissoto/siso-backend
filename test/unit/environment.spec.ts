import { validateEnvironment } from '../../src/config/environment';

const requiredConfig = {
  DATABASE_URL: 'postgresql://user:password@localhost:5432/siso',
  JWT_SECRET: 'a-local-test-secret-that-is-at-least-32-characters',
};

describe('validateEnvironment', () => {
  it('parses false as a boolean false', () => {
    expect(validateEnvironment({ ...requiredConfig, MINIO_USE_SSL: 'false' }).MINIO_USE_SSL).toBe(false);
  });

  it('parses true as a boolean true', () => {
    expect(validateEnvironment({ ...requiredConfig, MINIO_USE_SSL: 'true' }).MINIO_USE_SSL).toBe(true);
  });

  it('rejects a missing JWT secret', () => {
    expect(() => validateEnvironment({ DATABASE_URL: requiredConfig.DATABASE_URL })).toThrow(
      'Invalid environment configuration',
    );
  });

  it('accepts a comma-separated list of valid CORS origins', () => {
    expect(
      validateEnvironment({
        ...requiredConfig,
        CORS_ORIGINS: 'https://siso.example, http://localhost:3001',
      }).CORS_ORIGINS,
    ).toBe('https://siso.example, http://localhost:3001');
  });

  it('rejects malformed CORS origins', () => {
    expect(() =>
      validateEnvironment({ ...requiredConfig, CORS_ORIGINS: 'https://siso.example/path' }),
    ).toThrow('Invalid environment configuration');
  });
});
