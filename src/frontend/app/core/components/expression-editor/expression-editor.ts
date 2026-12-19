import {
  Component,
  computed,
  effect,
  forwardRef,
  inject,
  input,
  output,
  signal,
  viewChild,
  type ElementRef,
  type Signal,
} from '@angular/core';
import { NgControl } from '@angular/forms';
import { MatFormFieldControl } from '@angular/material/form-field';
import { MatTooltip } from '@angular/material/tooltip';
import { FUNCTION_NAMES } from '@shared/engine';
import { tokenize } from '@shared/engine/expression/lexer';
import { isQuestion } from '@shared/helper';
import { type FormDefinition } from '@shared/model';
import { type Observable } from 'rxjs';
import { I18nService } from '../../i18n';

/** A name being typed directly before the caret: a question or a function. */
const OPEN_NAME_PATTERN = /(?:^|[^\w.'"])([A-Za-z_]\w*)$/;
const FUNCTIONS = new Set(FUNCTION_NAMES.map((name) => name.toLowerCase()));
const MAX_SUGGESTIONS = 8;

type Token = { kind: 'text' | 'fn'; text: string } | { kind: 'var'; text: string; source: string };

interface Suggest {
  /** The name typed so far. */
  query: string;
  top: number;
  left: number;
}

interface Suggestion {
  kind: 'question' | 'function';
  /** Question id or function name, inserted on pick (a function with its parentheses). */
  key: string;
  label: string;
  tooltip: string;
}

@Component({
  selector: 'fm-expression-editor',
  styleUrl: './expression-editor.scss',
  templateUrl: './expression-editor.html',
  providers: [
    {
      provide: MatFormFieldControl,
      useExisting: ExpressionEditor,
    },
    { provide: NgControl, useExisting: forwardRef(() => ExpressionEditor) },
  ],
  imports: [MatTooltip],
  host: { '(document:selectionchange)': 'updateReference()' },
})
export class ExpressionEditor implements MatFormFieldControl<string> {
  ngControl = null;
  static nextId = 0;
  readonly id = `custom-control-${ExpressionEditor.nextId++}`;
  readonly focused = signal<boolean>(false);
  readonly empty = computed(() => !this.value().length);
  readonly shouldLabelFloat = computed(() => this.focused() || !this.empty());
  readonly required = input(false);
  readonly errorState = signal(false);
  readonly disabled = input(false);
  readonly value = input<string>('');
  readonly valueChange = output<string>();
  /** Id of the question the caret is on, or `null`: e.g. to light it up on the canvas. */
  readonly referenceChange = output<string | null>();
  private reference: string | null = null;

  readonly form = input.required<FormDefinition>();
  readonly fields = computed(() => this.form().elements);

  protected readonly listboxId = `${this.id}-suggestions`;
  protected readonly suggest = signal<Suggest | null>(null);
  protected readonly activeIndex = signal(0);
  protected readonly suggestions = computed<Suggestion[]>(() => {
    const suggest = this.suggest();
    if (!suggest) return [];
    const query = suggest.query.toLowerCase();
    // A question matches by any word of its label, or by its id once the query gets past the
    // `q_` every generated id starts with.
    const questions = Object.values(this.fields())
      .filter(isQuestion)
      .filter(
        (q) =>
          (query.length > 2 && q.id.toLowerCase().startsWith(query)) ||
          q.label
            .toLowerCase()
            .split(/\s+/)
            .some((word) => word.startsWith(query)),
      )
      .map((q): Suggestion => ({ kind: 'question', key: q.id, label: q.label, tooltip: q.id }));
    const functions = FUNCTION_NAMES.filter((name) => name.toLowerCase().startsWith(query)).map(
      (name): Suggestion => ({ kind: 'function', key: name, label: `${name}()`, tooltip: name }),
    );
    return [...questions, ...functions].slice(0, MAX_SUGGESTIONS);
  });

  controlType?: string | undefined;
  autofilled?: boolean | Signal<boolean> | undefined;
  userAriaDescribedBy?: string | Signal<string> | undefined;
  disableAutomaticLabeling?: boolean | undefined;
  stateChanges?: Observable<void> | null | undefined;

  get describedByIds() {
    return this.describedByIdsS();
  }

  readonly textContainer = viewChild<ElementRef<HTMLElement>>('text');
  protected readonly describedByIdsS = signal<string[]>([]);

  constructor() {
    // Re-render on external value / field changes. The text the user is typing already matches
    // the DOM, so it's skipped to keep the caret where it is.
    effect(() => {
      const host = this.textContainer()?.nativeElement;
      const value = this.value();
      this.fields();
      if (host && serialize(host) !== value) this.render(host, value);
    });
  }

  setDescribedByIds(ids: string[]): void {
    this.describedByIdsS.set(ids);
  }
  onContainerClick(_event: MouseEvent): void {
    this.textContainer()?.nativeElement.focus();
  }

  protected onInput(): void {
    const host = this.textContainer()?.nativeElement;
    if (!host) return;
    const value = serialize(host);
    // Re-render only when chips or function highlights no longer match the text.
    if (this.needsRender(host, value)) {
      const caret = caretOffset(host);
      this.render(host, value);
      if (caret !== null) placeCaret(host, caret);
    }
    this.valueChange.emit(value);
    this.updateSuggest(host);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const count = this.suggestions().length;
    if (!count) return;
    switch (event.key) {
      case 'ArrowDown':
        this.activeIndex.update((i) => (i + 1) % count);
        break;
      case 'ArrowUp':
        this.activeIndex.update((i) => (i - 1 + count) % count);
        break;
      case 'Enter':
      case 'Tab':
        this.pick(this.suggestions()[this.activeIndex()]);
        break;
      case 'Escape':
        this.suggest.set(null);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  protected onBlur(): void {
    this.focused.set(false);
    //this.suggest.set(null);
    this.textContainer()
      ?.nativeElement.querySelectorAll('.var.active')
      .forEach((chip) => chip.classList.remove('active'));
    this.setReference(null);
  }

  /**
   * Replace the name typed before the caret with the picked question's id (shown as a chip),
   * or with a call of the picked function, leaving the caret between its parentheses.
   */
  protected pick({ kind, key }: Suggestion): void {
    const host = this.textContainer()?.nativeElement;
    const suggest = this.suggest();
    const caret = host && caretOffset(host);
    if (!host || !suggest || caret == null) return;
    const value = serialize(host);
    const isQuestion = kind === 'question';
    const token = isQuestion ? key : `${key}()`;
    const start = caret - suggest.query.length;
    const next = value.slice(0, start) + token + value.slice(caret);
    this.render(host, next);
    placeCaret(host, start + token.length - (isQuestion ? 0 : 1));
    this.suggest.set(null);
    this.valueChange.emit(next);
  }

  /**
   * A click on a chip puts the caret right after it: chips are not editable, and browsers place
   * the caret around them inconsistently. The caret then marks it as the current reference.
   */
  protected onClick(event: MouseEvent): void {
    const host = this.textContainer()?.nativeElement;
    const chip = event.target instanceof Element ? event.target.closest('.var') : null;
    if (!host || !chip || !host.contains(chip)) return;
    const range = host.ownerDocument.createRange();
    range.setStartAfter(chip);
    const selection = host.ownerDocument.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    this.updateReference();
  }

  /**
   * Mark the question chip the caret is on (right before or after it, as chips are atomic) or
   * the first one the selection covers, and report its id so the question lights up elsewhere.
   */
  protected updateReference(): void {
    const host = this.textContainer()?.nativeElement;
    if (!host) return;
    const selection = host.ownerDocument.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    const inHost = !!range && host.contains(range.commonAncestorContainer);
    const touching = new Set<Node | null>();
    if (inHost && range.collapsed) {
      const { endContainer: node, endOffset: offset } = range;
      if (node === host) {
        touching.add(host.childNodes[offset - 1]).add(host.childNodes[offset]);
      } else if (node.parentNode === host) {
        if (offset === 0) touching.add(node.previousSibling);
        if (offset === (node.textContent ?? '').length) touching.add(node.nextSibling);
      }
    }
    let active: HTMLElement | undefined;
    for (const chip of host.querySelectorAll<HTMLElement>('.var')) {
      const hit = inHost && (range.collapsed ? touching.has(chip) : range.intersectsNode(chip));
      if (hit) active ??= chip;
      chip.classList.toggle('active', chip === active);
    }
    this.setReference(active?.dataset['source'] ?? null);
  }

  private setReference(id: string | null): void {
    if (id === this.reference) return;
    this.reference = id;
    this.referenceChange.emit(id);
  }

  private updateSuggest(host: HTMLElement): void {
    const selection = host.ownerDocument.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    const node = range?.endContainer;
    const before =
      range?.collapsed && node?.nodeType === Node.TEXT_NODE && host.contains(node)
        ? (node.textContent ?? '').slice(0, range.endOffset)
        : null;
    const match = before && !inStringLiteral(before) ? before.match(OPEN_NAME_PATTERN) : null;
    if (!range || !match) {
      this.suggest.set(null);
      return;
    }
    // A collapsed range has no box in some browsers right after a line break; fall back to the host.
    const caretRect = range.getBoundingClientRect?.();
    const rect = caretRect?.height ? caretRect : host.getBoundingClientRect();
    this.suggest.set({
      // The pattern may include the preceding delimiter, which stays in place.
      query: match[1],
      top: rect.bottom,
      left: rect.left,
    });
    this.activeIndex.set(0);
  }

  private needsRender(host: HTMLElement, value: string): boolean {
    const tokens = this.tokenize(value);
    const nodes = host.childNodes;
    return (
      tokens.length !== nodes.length ||
      tokens.some((token, i) => {
        const node = nodes[i];
        if (token.kind === 'text') return node.nodeType !== Node.TEXT_NODE;
        if (!(node instanceof HTMLElement) || !node.classList.contains(token.kind)) return true;
        return token.kind === 'fn' && node.textContent !== token.text;
      })
    );
  }

  /**
   * Split `value` into plain text, question chips and highlighted function names, using the
   * expression lexer: an identifier followed by `(` is a call, any other one a field reference.
   */
  private tokenize(value: string): Token[] {
    const fields = this.fields();
    const tokens: Token[] = [];
    const lexed = tokenize(value, { tolerant: true });
    let last = 0;
    lexed.forEach((lexToken, index) => {
      if (lexToken.type !== 'ident') return;
      const name = lexToken.value;
      let token: Token;
      if (lexed[index + 1].type === 'lparen') {
        if (!FUNCTIONS.has(name.toLowerCase())) return;
        token = { kind: 'fn', text: name };
      } else {
        if (!Object.hasOwn(fields, name)) return;
        token = { kind: 'var', text: fields[name].label, source: name };
      }
      if (lexToken.start > last) {
        tokens.push({ kind: 'text', text: value.slice(last, lexToken.start) });
      }
      tokens.push(token);
      last = lexToken.end;
    });
    if (last < value.length) tokens.push({ kind: 'text', text: value.slice(last) });
    return tokens;
  }

  private render(host: HTMLElement, value: string): void {
    const nodes = this.tokenize(value).map((token) => {
      if (token.kind === 'text') return document.createTextNode(token.text);
      const span = document.createElement('span');
      span.className = token.kind;
      span.textContent = token.text;
      if (token.kind === 'var') {
        span.contentEditable = 'false';
        span.dataset['source'] = token.source;
      }
      return span;
    });
    host.replaceChildren(...nodes);
  }

  protected readonly i18n = inject(I18nService);
}

/** Model text of a node: chips contribute their id, everything else its text. */
function serialize(node: Node): string {
  if (node instanceof HTMLElement && node.classList.contains('var')) {
    return node.dataset['source'] ?? '';
  }
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (node instanceof HTMLBRElement) return '';
  let text = '';
  for (const child of node.childNodes) text += serialize(child);
  return text;
}

/** Whether the end of `text` sits inside an unterminated '…' or "…" literal. */
function inStringLiteral(text: string): boolean {
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote && ch === '\\') i++;
    else if (ch === quote) quote = null;
    else if (!quote && (ch === "'" || ch === '"')) quote = ch;
  }
  return quote !== null;
}

/** Caret position within `host`, measured in serialized (model) characters. */
function caretOffset(host: HTMLElement): number | null {
  const selection = host.ownerDocument.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!host.contains(range.endContainer)) return null;
  const before = host.ownerDocument.createRange();
  before.selectNodeContents(host);
  before.setEnd(range.endContainer, range.endOffset);
  return serialize(before.cloneContents()).length;
}

/** Put the caret at a serialized offset; an offset inside or at the end of a chip lands after it. */
function placeCaret(host: HTMLElement, offset: number): void {
  const range = host.ownerDocument.createRange();
  let remaining = offset;
  let placed = false;
  for (const child of host.childNodes) {
    const length = serialize(child).length;
    if (remaining <= length) {
      const isChip = child instanceof HTMLElement && child.classList.contains('var');
      // Function highlights are editable text; the caret goes into their text node.
      const text = child.nodeType === Node.TEXT_NODE ? child : isChip ? null : child.firstChild;
      if (text) range.setStart(text, remaining);
      else if (remaining === 0) range.setStartBefore(child);
      else range.setStartAfter(child);
      placed = true;
      break;
    }
    remaining -= length;
  }
  if (!placed) {
    range.selectNodeContents(host);
    range.collapse(false);
  }
  range.collapse(true);
  const selection = host.ownerDocument.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
