import { describe, expect, it } from 'vitest';
import { pickerAccept } from './question-input';

describe('pickerAccept', () => {
  it('gives extensions a leading dot and keeps MIME types', () => {
    expect(pickerAccept('pdf, .docx ,image/png')).toBe('.pdf,.docx,image/png');
  });

  it('is null without any type', () => {
    expect(pickerAccept(undefined)).toBeNull();
    expect(pickerAccept(' , ')).toBeNull();
  });
});
