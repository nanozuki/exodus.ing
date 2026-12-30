import { describe, expect, it } from 'vitest';
import { expectObjectContaining } from '#lib/testing/matchers.js';
import { createConfig } from './config';

const fullEnv = {
  GITHUB_CLIENT_ID: 'client',
  GITHUB_CLIENT_SECRET: '',
  GOOGLE_CLIENT_ID: 'google-client',
  GOOGLE_CLIENT_SECRET: 'google-secret',
  TELEGRAM_CLIENT_ID: '123456789',
  TELEGRAM_CLIENT_SECRET: 'telegram-secret',
  APP_URL: 'https://exodus.test',
  DATABASE_URL: 'postgresql://exodus:secret@localhost:5432/exodus?sslmode=disable',
  PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: '/usr/bin/chromium',
};

describe('createConfig', () => {
  it('reads every configured value, accepting empty strings for required secrets', () => {
    const cfg = createConfig(fullEnv);
    expect(cfg.githubClientId).toBe('client');
    expect(cfg.githubClientSecret).toBe('');
    expect(cfg.googleClientId).toBe('google-client');
    expect(cfg.googleClientSecret).toBe('google-secret');
    expect(cfg.telegramClientId).toBe('123456789');
    expect(cfg.telegramClientSecret).toBe('telegram-secret');
    expect(cfg.appUrl).toBe('https://exodus.test');
    expect(cfg.playwrightChromiumExecutablePath).toBe('/usr/bin/chromium');
    expect(cfg.getDatabaseUrl()).toBe('postgresql://exodus:secret@localhost:5432/exodus?sslmode=disable');
  });

  it('validates each key lazily so missing unrelated variables do not fail', () => {
    const cfg = createConfig({ APP_URL: 'https://exodus.test' });
    expect(cfg.appUrl).toBe('https://exodus.test');
    expect(cfg.playwrightChromiumExecutablePath).toBeUndefined();
  });

  it('caches parsed values for the lifetime of the config instance', () => {
    const mutableEnv: Record<string, string | undefined> = {
      APP_URL: 'https://first.test',
      DATABASE_URL: 'postgresql://exodus:secret@localhost:5432/first',
      PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: undefined,
    };
    const cfg = createConfig(mutableEnv);
    expect(cfg.appUrl).toBe('https://first.test');
    expect(cfg.getDatabaseUrl()).toBe('postgresql://exodus:secret@localhost:5432/first');
    expect(cfg.playwrightChromiumExecutablePath).toBeUndefined();

    mutableEnv.APP_URL = 'https://second.test';
    mutableEnv.DATABASE_URL = 'postgresql://exodus:secret@localhost:5432/second';
    mutableEnv.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = '/usr/bin/chromium';

    expect(cfg.appUrl).toBe('https://first.test');
    expect(cfg.getDatabaseUrl()).toBe('postgresql://exodus:secret@localhost:5432/first');
    expect(cfg.playwrightChromiumExecutablePath).toBeUndefined();
  });

  it.each([
    ['githubClientId', 'GITHUB_CLIENT_ID'],
    ['githubClientSecret', 'GITHUB_CLIENT_SECRET'],
    ['googleClientId', 'GOOGLE_CLIENT_ID'],
    ['googleClientSecret', 'GOOGLE_CLIENT_SECRET'],
    ['telegramClientId', 'TELEGRAM_CLIENT_ID'],
    ['telegramClientSecret', 'TELEGRAM_CLIENT_SECRET'],
    ['appUrl', 'APP_URL'],
  ] as const)('throws MISSING_CONFIG naming %s when %s is missing', (property, item) => {
    const cfg = createConfig({});
    expect(() => cfg[property]).toThrow(
      expect.objectContaining({
        body: expectObjectContaining({ detail: { tag: 'MISSING_CONFIG', value: { item } } }),
      }),
    );
  });

  it.each(['', 'not-a-url', '/relative'])('throws MISSING_CONFIG on APP_URL for invalid URL %j', (APP_URL) => {
    const cfg = createConfig({ APP_URL });
    expect(() => cfg.appUrl).toThrow(
      expect.objectContaining({
        body: expectObjectContaining({ detail: { tag: 'MISSING_CONFIG', value: { item: 'APP_URL' } } }),
      }),
    );
  });
});

describe('cookieDomain', () => {
  it.each([
    [undefined, undefined],
    ['', undefined],
    ['exodus.test', 'exodus.test'],
  ])('reads COOKIE_DOMAIN %j as %j', (COOKIE_DOMAIN, expected) => {
    expect(createConfig({ COOKIE_DOMAIN }).cookieDomain).toBe(expected);
  });
});

describe('trustedNextOrigins', () => {
  it.each([
    [undefined, []],
    ['', []],
    ['https://ema.exodus.test', ['https://ema.exodus.test']],
    ['https://ema.exodus.test/path?query', ['https://ema.exodus.test']],
    [' https://a.test , http://localhost:5174,', ['https://a.test', 'http://localhost:5174']],
  ])('reads TRUSTED_NEXT_ORIGINS %j as origins %j', (TRUSTED_NEXT_ORIGINS, expected) => {
    expect(createConfig({ TRUSTED_NEXT_ORIGINS }).trustedNextOrigins).toEqual(expected);
  });

  it.each(['ema.exodus.test', 'https://a.test,not-a-url', 'javascript:alert(1)', 'ftp://a.test'])(
    'throws MISSING_CONFIG on TRUSTED_NEXT_ORIGINS for %j',
    (TRUSTED_NEXT_ORIGINS) => {
      const cfg = createConfig({ TRUSTED_NEXT_ORIGINS });
      expect(() => cfg.trustedNextOrigins).toThrow(
        expect.objectContaining({
          body: expectObjectContaining({ detail: { tag: 'MISSING_CONFIG', value: { item: 'TRUSTED_NEXT_ORIGINS' } } }),
        }),
      );
    },
  );
});

describe('getDatabaseUrl', () => {
  it('returns DATABASE_URL unchanged by default and does not mutate cached URL across calls', () => {
    const cfg = createConfig({
      DATABASE_URL:
        'postgresql://exodus:secret@ep-demo-pooler.eu-central-1.aws.neon.tech:5432/exodus?sslmode=require&channel_binding=require',
    });

    expect(cfg.getDatabaseUrl({ database: 'postgres', direct: true })).toBe(
      'postgresql://exodus:secret@ep-demo.eu-central-1.aws.neon.tech:5432/postgres?sslmode=require&channel_binding=require',
    );
    expect(cfg.getDatabaseUrl()).toBe(
      'postgresql://exodus:secret@ep-demo-pooler.eu-central-1.aws.neon.tech:5432/exodus?sslmode=require&channel_binding=require',
    );
  });

  it('strips -pooler only from the hostname when direct is true', () => {
    const cfg = createConfig({
      DATABASE_URL: 'postgres://user-pooler:pass-pooler@ep-demo-pooler.neon.tech/db-pooler?sslmode=require',
    });

    expect(cfg.getDatabaseUrl({ direct: true })).toBe(
      'postgres://user-pooler:pass-pooler@ep-demo.neon.tech/db-pooler?sslmode=require',
    );
  });

  it('replaces the database path while preserving credentials, host, port, and query parameters', () => {
    const cfg = createConfig({
      DATABASE_URL: 'postgresql://exodus:exodus@127.0.0.1:62545/exodus-dev?sslmode=disable',
    });

    expect(cfg.getDatabaseUrl({ database: 'exodus-test-1' })).toBe(
      'postgresql://exodus:exodus@127.0.0.1:62545/exodus-test-1?sslmode=disable',
    );
  });

  it.each([undefined, '', 'not-a-url', 'https://localhost:5432/exodus', 'postgresql:///exodus'])(
    'throws MISSING_CONFIG on DATABASE_URL for %j',
    (DATABASE_URL) => {
      const cfg = createConfig({ DATABASE_URL });
      expect(() => cfg.getDatabaseUrl()).toThrow(
        expect.objectContaining({
          body: expectObjectContaining({ detail: { tag: 'MISSING_CONFIG', value: { item: 'DATABASE_URL' } } }),
        }),
      );
    },
  );
});
