import { describe, expect, it } from 'vitest';
import { fieldValueSchema, isBase64DataUrl, storedFieldValueSchema } from './fieldValue';

describe('isBase64DataUrl', () => {
  it('takes base64 data URLs, also of an empty file or one without a type', () => {
    for (const url of [
      'data:text/plain;base64,aGk=',
      'data:text/plain;charset=utf-8;base64,aGk=',
      'data:;base64,AAAA',
      'data:application/octet-stream;base64,',
      'data:',
    ]) {
      expect(isBase64DataUrl(url), url).toBe(true);
    }
  });

  it('rejects other URLs and broken content', () => {
    for (const url of [
      '',
      'https://example.com/a;base64,AAAA',
      'data:text/plain,hello',
      'data:text/plain;base64',
      'data:text/plain;base64,aGk',
      'data:text/plain;base64,a===',
      'data:text/plain;base64,aG k',
      'data:text/plain;base64,aGk=\n',
    ]) {
      expect(isBase64DataUrl(url), url).toBe(false);
    }
  });

  it('reads content of many MB', () => {
    expect(isBase64DataUrl(`data:;base64,${'A'.repeat(40_000_000)}`)).toBe(true);
  });
});

describe('file answers', () => {
  const info = { name: 'a.txt', size: 2, mimeType: 'text/plain' };
  const upload = [{ ...info, dataUrl: 'data:text/plain;base64,aGk=' }];
  const stored = [{ ...info, id: 'file-1' }];

  it('are uploaded with their content and stored with an id instead', () => {
    expect(fieldValueSchema.safeParse(upload).success).toBe(true);
    expect(fieldValueSchema.safeParse(stored).success).toBe(false);
    expect(storedFieldValueSchema.safeParse(stored).success).toBe(true);
    expect(storedFieldValueSchema.safeParse(upload).success).toBe(false);
  });
});
