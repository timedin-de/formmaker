import { describe, expect, it } from 'vitest';
import { submissionCreateSchema } from './submission';

const create = (clientData: unknown) =>
  submissionCreateSchema.safeParse({ formId: 'f', durationMs: 1, values: {}, clientData });

describe('submissionCreateSchema clientData', () => {
  it('takes a known language and time zone, or none', () => {
    expect(create({ lang: 'de', timeZone: 'Europe/Berlin' }).success).toBe(true);
    expect(create({}).success).toBe(true);
    expect(create(undefined).success).toBe(true);
  });

  it('rejects unknown keys, languages and time zones', () => {
    expect(create({ userAgent: 'x' }).success).toBe(false);
    expect(create({ lang: 'fr' }).success).toBe(false);
    expect(create({ timeZone: 'Mars/Olympus' }).success).toBe(false);
    expect(create({ timeZone: 'x'.repeat(65) }).success).toBe(false);
  });
});
