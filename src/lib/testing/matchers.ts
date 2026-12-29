import { expect } from 'vitest';

// Vitest's asymmetric matchers return `any` for Jest compatibility; narrow them once here so tests keep strict lint.

export function expectAny(constructor: unknown): unknown {
  return expect.any(constructor) as unknown;
}

export function expectStringContaining(expected: string): unknown {
  return expect.stringContaining(expected) as unknown;
}

export function expectObjectContaining(expected: Record<string, unknown>): unknown {
  return expect.objectContaining(expected) as unknown;
}
