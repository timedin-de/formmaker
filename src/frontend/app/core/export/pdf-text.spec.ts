import { jsPDF } from 'jspdf';
import { describe, expect, it } from 'vitest';
import { wrapText } from './pdf-text';

describe('wrapText', () => {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  doc.setFontSize(10);

  it('wraps plain text like jsPDF', () => {
    expect(wrapText(doc, 'one two three', 30)).toEqual(doc.splitTextToSize('one two three', 30));
  });

  it('keeps emoji sequences whole and counts them as one em', () => {
    const family = '👩‍👩‍👧';
    const flag = '🇳🇴';
    expect(wrapText(doc, `${family} and ${flag} ok`, 1000)).toEqual([`${family} and ${flag} ok`]);
    // "and" is about 17pt at 10pt; an emoji is 10pt, so the two do not share a 25pt line
    expect(wrapText(doc, `${family} and`, 25)).toEqual([family, 'and']);
  });

  it('keeps text symbols that the fonts have as text', () => {
    expect(wrapText(doc, '© 2026 ™', 1000)).toEqual(['© 2026 ™']);
  });
});
