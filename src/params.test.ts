import { describe, expect, it } from 'vitest';
import { params } from './params';

describe('params', () => {
  it.each(['github', 'google'])('lets identity_provider match %s', (value) => {
    expect(params.identity_provider['~standard'].validate(value)).toEqual({ value });
  });

  it.each(['gitlab', 'GitHub', '', 'constructor', 'toString', '__proto__'])(
    'keeps identity_provider from matching %j',
    (value) => {
      expect(params.identity_provider['~standard'].validate(value)).toHaveProperty('issues');
    },
  );
});
