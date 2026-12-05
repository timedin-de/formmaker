import { readFileSync } from 'node:fs';
import { parseFormData } from '@shared/schemas';
import { describe, expect, it } from 'vitest';

describe('example.json', () => {
  it('imports as a valid form, as form-schema.md documents it', () => {
    const { error } = parseFormData(readFileSync('example.json', 'utf8'));
    expect(error).toBeNull();
  });
});
