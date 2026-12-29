import { describe, expect, it } from 'vitest';
import { expectObjectContaining } from '#lib/testing/matchers.js';
import { getConfig } from './config';

const env = {
  GITHUB_CLIENT_ID: 'client',
  GITHUB_CLIENT_SECRET: '',
  GOOGLE_CLIENT_ID: 'google-client',
  GOOGLE_CLIENT_SECRET: 'google-secret',
  TELEGRAM_CLIENT_ID: '123456789',
  TELEGRAM_CLIENT_SECRET: 'telegram-secret',
  APP_URL: 'https://exodus.test',
  PGHOST: 'localhost',
  PGPORT: '5432',
  PGUSER: 'exodus',
  PGPASSWORD: 'secret',
  PGDATABASE: 'exodus',
};

describe('getConfig', () => {
  it('reads every variable, accepting an empty string and converting the port', () => {
    expect(getConfig(env)).toEqual({
      githubClientId: 'client',
      githubClientSecret: '',
      googleClientId: 'google-client',
      googleClientSecret: 'google-secret',
      telegramClientId: '123456789',
      telegramClientSecret: 'telegram-secret',
      appUrl: 'https://exodus.test',
      database: {
        host: 'localhost',
        port: 5432,
        user: 'exodus',
        password: 'secret',
        database: 'exodus',
        channelBinding: 'disable',
      },
    });
  });

  it.each(['PGHOST', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'TELEGRAM_CLIENT_ID', 'TELEGRAM_CLIENT_SECRET'])(
    'throws MISSING_CONFIG naming a missing %s',
    (item) => {
      expect(() => getConfig({ ...env, [item]: undefined })).toThrow(
        expect.objectContaining({
          body: expectObjectContaining({ detail: { tag: 'MISSING_CONFIG', value: { item } } }),
        }),
      );
    },
  );

  it.each(['', 'abc', '5432.5', '0', '65536', '0x1538', '5e3', ' 5432 '])(
    'throws MISSING_CONFIG on PGPORT for port %j',
    (PGPORT) => {
      expect(() => getConfig({ ...env, PGPORT })).toThrow(
        expect.objectContaining({
          body: expectObjectContaining({ detail: { tag: 'MISSING_CONFIG', value: { item: 'PGPORT' } } }),
        }),
      );
    },
  );

  it.each([
    ['prefer', 'prefer'],
    ['require', 'require'],
    ['disable', 'disable'],
    [undefined, 'disable'],
  ])('maps PGCHANNELBINDING %j to channel binding %j', (PGCHANNELBINDING, channelBinding) => {
    expect(getConfig({ ...env, PGCHANNELBINDING }).database.channelBinding).toBe(channelBinding);
  });
});
