import { NAME_PART_RE } from '@shared/model';

type TokenKind =
  | { type: 'num'; value: number }
  | { type: 'str'; value: string }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' }
  | { type: 'eof' };

/** A token and where it stands in the source: `src.slice(start, end)` is its text. */
export type Token = TokenKind & { start: number; end: number };

const TWO_CHAR_OPS = ['==', '!=', '~=', '<=', '>=', '&&', '||'] as const;

const KEYWORD_OPS: Record<string, string> = {
  and: '&&',
  or: '||',
  not: '!',
};

export class ExpressionSyntaxError extends Error {
  constructor(
    message: string,
    readonly position: number,
  ) {
    super(`${message} (at position ${position})`);
    this.name = 'ExpressionSyntaxError';
  }
}

/**
 * Splits `src` into tokens. Throws an `ExpressionSyntaxError` on malformed input, unless
 * `tolerant` is set (e.g. for text still being typed): then an unterminated string runs to the
 * end, malformed numbers are kept, and unexpected characters are skipped.
 */
export function tokenize(src: string, { tolerant = false } = {}): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = src.length;

  const fail = (msg: string, pos = i): void => {
    if (!tolerant) throw new ExpressionSyntaxError(msg, pos);
  };
  /** Adds the token from `i` to `end` and moves past it. */
  const emit = (kind: TokenKind, end: number): void => {
    end = Math.min(end, n);
    tokens.push({ ...kind, start: i, end });
    i = end;
  };

  while (i < n) {
    const ch = src[i];

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }

    // numbers (integer and decimal, optional leading '-')
    if ((ch >= '0' && ch <= '9') || (ch === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      let j = i;
      let seenDot = false;
      while (j < n && ((src[j] >= '0' && src[j] <= '9') || src[j] === '.')) {
        if (src[j] === '.') {
          if (seenDot) fail('Unexpected second decimal point', j);
          seenDot = true;
        }
        j += 1;
      }
      const text = src.slice(i, j);
      if (text.endsWith('.')) fail('Malformed number', i);
      const value = Number(text);
      if (!Number.isFinite(value)) fail('Number overflow', i);
      emit({ type: 'num', value }, j);
      continue;
    }

    // strings
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let value = '';
      let closed = false;
      while (j < n) {
        const c = src[j];
        if (c === '\\') {
          const next = src[j + 1];
          if (next === undefined) fail('Unterminated string escape', j);
          value +=
            next === 'n'
              ? '\n'
              : next === 't'
                ? '\t'
                : next === 'r'
                  ? '\r'
                  : next === quote || next === '\\'
                    ? next
                    : '\\' + next;
          j += 2;
        } else if (c === quote) {
          closed = true;
          j += 1;
          break;
        } else {
          value += c;
          j += 1;
        }
      }
      if (!closed) fail('Unterminated string literal', i);
      emit({ type: 'str', value }, j);
      continue;
    }

    // identifiers / keywords
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && NAME_PART_RE.test(src[j])) j += 1;
      const word = src.slice(i, j);
      const lower = word.toLowerCase();
      const kw = Object.hasOwn(KEYWORD_OPS, lower) ? KEYWORD_OPS[lower] : undefined;
      if (kw) {
        emit({ type: 'op', value: kw }, j);
      } else if (word === 'true' || word === 'false' || word === 'null') {
        emit({ type: 'op', value: word }, j);
      } else {
        emit({ type: 'ident', value: word }, j);
      }
      continue;
    }

    // two-char operators
    const two = src.slice(i, i + 2);
    if ((TWO_CHAR_OPS as readonly string[]).includes(two)) {
      emit({ type: 'op', value: two }, i + 2);
      continue;
    }

    if (ch === '(') {
      emit({ type: 'lparen' }, i + 1);
      continue;
    }
    if (ch === ')') {
      emit({ type: 'rparen' }, i + 1);
      continue;
    }
    if (ch === ',') {
      emit({ type: 'comma' }, i + 1);
      continue;
    }
    if ('+-*/%^<>=!~&|'.includes(ch)) {
      emit({ type: 'op', value: ch }, i + 1);
      continue;
    }

    fail(`Unexpected character '${ch}'`);
    i += 1;
  }

  tokens.push({ type: 'eof', start: n, end: n });
  return tokens;
}

/**
 * Replaces the field references of `src` found in `names` (old → new) and keeps
 * everything else as written. Only names the expression reads as a field are
 * replaced: not strings, keywords or the names of called functions.
 * Throws an `ExpressionSyntaxError` when `src` cannot be tokenized.
 */
export function renameReferences(src: string, names: Readonly<Record<string, string>>): string {
  const tokens = tokenize(src);
  let out = '';
  let last = 0;
  tokens.forEach((token, index) => {
    if (token.type !== 'ident' || !Object.hasOwn(names, token.value)) return;
    if (tokens[index + 1].type === 'lparen') return;
    out += src.slice(last, token.start) + names[token.value];
    last = token.end;
  });
  return out + src.slice(last);
}
