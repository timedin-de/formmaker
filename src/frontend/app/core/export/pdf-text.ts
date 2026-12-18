import type { jsPDF } from 'jspdf';

/**
 * Text helpers for jsPDF that keep emojis. The standard PDF fonts only cover
 * Latin-1, so an emoji written with `doc.text` comes out as garbage. Emojis are
 * drawn as images instead, rendered by the browser's own emoji font.
 */

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Pictographs, flags and keycaps; ©, ® and ™ alone are plain text the fonts have. */
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u;
const TEXT_SYMBOL = /^[\u00A9\u00AE\u2122]$/u;

/** Private-use characters stand in for emojis while wrapping: fonts size them as 1 em. */
const PLACEHOLDER_START = 0xe000;
const PLACEHOLDER_END = 0xf8ff;

/** Emoji image size and baseline offset, in em of the current font size. */
const EMOJI_EM = 1;
const EMOJI_RISE = 0.85;

function isEmoji(grapheme: string): boolean {
  return EMOJI.test(grapheme) && !TEXT_SYMBOL.test(grapheme);
}

interface Run {
  text: string;
  emoji: boolean;
}

/** Splits text into plain runs and single emojis. */
function runs(text: string): Run[] {
  const out: Run[] = [];
  for (const { segment } of segmenter.segment(text)) {
    if (isEmoji(segment)) {
      out.push({ text: segment, emoji: true });
    } else if (out.length && !out[out.length - 1].emoji) {
      out[out.length - 1].text += segment;
    } else {
      out.push({ text: segment, emoji: false });
    }
  }
  return out;
}

/**
 * Wraps text to `width` like `doc.splitTextToSize`, counting each emoji as wide
 * as it is drawn. Each emoji is masked by a unique private-use character, padded
 * with a shared filler character up to the emoji's width.
 */
export function wrapText(doc: jsPDF, text: string, width: number): string[] {
  if (!EMOJI.test(text)) return doc.splitTextToSize(text, width) as string[];
  let code = PLACEHOLDER_START;
  const nextUnused = (): string => {
    let ch = String.fromCharCode(code++);
    while (text.includes(ch) && code <= PLACEHOLDER_END) ch = String.fromCharCode(code++);
    return ch;
  };
  const filler = nextUnused();
  const padding = filler.repeat(
    Math.max(0, Math.round((doc.getFontSize() * EMOJI_EM) / doc.getTextWidth(filler)) - 1),
  );
  const emojis = new Map<string, string>([[filler, '']]);
  const masked = runs(text)
    .map((run) => {
      if (!run.emoji) return run.text;
      const placeholder = nextUnused();
      emojis.set(placeholder, run.text);
      return placeholder + padding;
    })
    .join('');
  return (doc.splitTextToSize(masked, width) as string[]).map((line) =>
    [...line].map((ch) => emojis.get(ch) ?? ch).join(''),
  );
}

/** Draws one line of text at baseline `y`, with its emojis as images. */
export function drawText(doc: jsPDF, text: string, x: number, y: number): void {
  if (!EMOJI.test(text)) {
    doc.text(text, x, y);
    return;
  }
  const size = doc.getFontSize() * EMOJI_EM;
  let cx = x;
  for (const run of runs(text)) {
    if (!run.emoji) {
      doc.text(run.text, cx, y);
      cx += doc.getTextWidth(run.text);
      continue;
    }
    const image = emojiImage(run.text);
    if (image) {
      doc.addImage(image, 'PNG', cx, y - size * EMOJI_RISE, size, size, `emoji-${run.text}`);
    }
    cx += size;
  }
}

/** Draws lines below each other with jsPDF's own line spacing, as `doc.text(lines)` would. */
export function drawLines(doc: jsPDF, lines: string[], x: number, y: number): void {
  const step = doc.getFontSize() * doc.getLineHeightFactor();
  lines.forEach((line, i) => drawText(doc, line, x, y + i * step));
}

const EMOJI_PX = 64;
const images = new Map<string, string>();

/** A PNG data URL of the emoji, or null where no canvas is available (it is then left out). */
function emojiImage(emoji: string): string | null {
  const cached = images.get(emoji);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = EMOJI_PX;
  canvas.height = EMOJI_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.font = `${EMOJI_PX * 0.85}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, EMOJI_PX / 2, EMOJI_PX / 2 + EMOJI_PX * 0.05);
  const image = canvas.toDataURL('image/png');
  images.set(emoji, image);
  return image;
}
