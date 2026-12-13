/**
 * Converts a public Google Form into a FormMaker form document.
 *
 * A Google Form's `viewform` page embeds the whole form as a JS array literal in
 * `FB_PUBLIC_LOAD_DATA_`. Its layout is undocumented, so every access below is guarded and
 * anything that cannot be mapped is skipped with a warning instead of failing the import.
 *
 * Layout (positions in the arrays):
 * - data[1][0] description, data[1][1] items, data[1][8] title, data[3] file name
 * - item: [itemId, title, description, typeCode, entries, navigation, ...]
 * - entry: [entryId, options, required, extra, validations, ..., 6: timeFlags, 7: dateFlags,
 *   11: gridFlags]
 * - option: [label, null, gotoSectionId, null, isOther]
 */
import { dict } from '../helper';
import {
  type ChoiceElement,
  type ChoiceOption,
  type Condition,
  type ConditionGroup,
  DEFAULT_TIME_INTERVAL,
  type ElementDefinition,
  FORM_SCHEMA_VERSION,
  type FormDefinition,
  type GroupElement,
  MAX_SCALE_STEPS,
  type PageDefinition,
  type QuestionDefinition,
  type TextElement,
  type ValidationRule,
} from '../model';

/** Google's item type codes. */
const G = {
  shortAnswer: 0,
  paragraph: 1,
  multipleChoice: 2,
  dropdown: 3,
  checkboxes: 4,
  linearScale: 5,
  titleAndDescription: 6,
  grid: 7,
  pageBreak: 8,
  date: 9,
  time: 10,
  image: 11,
  video: 12,
  fileUpload: 13,
  rating: 18,
} as const;

export interface GoogleFormConversion {
  form: FormDefinition;
  /** Things of the Google Form that could not be converted, or only approximately. */
  warnings: string[];
}

export interface GoogleFormOptions {
  /** Label of the option that stands for Google's "Other" choice. */
  otherLabel?: string;
  /** Timestamp for `createdAt` / `updatedAt`; now by default. */
  now?: Date;
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

const LOAD_DATA_RE = /FB_PUBLIC_LOAD_DATA_\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/;

/**
 * The form data embedded in the HTML of a Google Form's `viewform` page. Throws when the page
 * holds none, e.g. a sign-in page for a form restricted to an organization.
 */
export function extractGoogleFormData(html: string): unknown[] {
  const match = LOAD_DATA_RE.exec(html);
  if (!match) {
    throw new Error(
      'No FB_PUBLIC_LOAD_DATA_ found. Is this the public "viewform" page of a Google Form? ' +
        'Forms that require a sign-in cannot be read.',
    );
  }
  // The literal is plain JSON (strings, numbers, null and arrays only).
  const data: unknown = JSON.parse(match[1]);
  if (!Array.isArray(data)) throw new Error('FB_PUBLIC_LOAD_DATA_ is not an array');
  return data;
}

// ---------------------------------------------------------------------------
// Guards for the untyped data
// ---------------------------------------------------------------------------

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function at(value: unknown, ...path: number[]): unknown {
  let current = value;
  for (const index of path) current = arr(current)[index];
  return current;
}

function finiteNumber(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

function emptyGroup(): ConditionGroup {
  return { logic: 'all', conditions: [], groups: [] };
}

function questionBase(id: string, label: string, description: string, required: boolean) {
  return {
    id,
    label,
    description,
    width: 1,
    enabledWhen: emptyGroup(),
    required,
    readonly: false,
    validations: [] as ValidationRule[],
    defaultValue: null,
  };
}

class Converter {
  readonly warnings: string[] = [];
  readonly elements = dict<ElementDefinition>();
  readonly pages: PageDefinition[] = [];
  /** Navigation data, one per page. */
  readonly nav: PageNav[] = [];
  private ruleCount = 0;

  constructor(private readonly otherLabel: string) {}

  warn(label: string, message: string): void {
    const warning = label ? `"${label}": ${message}` : message;
    if (!this.warnings.includes(warning)) this.warnings.push(warning);
  }

  addPage(id: string, title: string, subtitle: string, breakId: unknown): PageDefinition {
    const page: PageDefinition = { id, title, subtitle, children: [], enabledWhen: emptyGroup() };
    this.pages.push(page);
    this.nav.push({ breakId, after: null });
    return page;
  }

  private add(parent: { children: string[] }, element: ElementDefinition): void {
    this.elements[element.id] = element;
    parent.children.push(element.id);
  }

  private rule(rule: Omit<ValidationRule, 'id'>, message: string): ValidationRule {
    return { id: `v_g${++this.ruleCount}`, ...rule, ...(message ? { message } : {}) };
  }

  /** Adds the elements converted from one Google item to `page`. */
  convertItem(page: PageDefinition, item: unknown): void {
    const itemId = String(at(item, 0) ?? '');
    const label = str(at(item, 1));
    const description = str(at(item, 2));
    const type = at(item, 3);
    const entries = arr(at(item, 4));
    const entry = entries[0];
    const id = `q_g${itemId}`;
    const required = at(entry, 2) === 1;
    const base = questionBase(id, label, description, required);

    switch (type) {
      case G.shortAnswer: {
        const el: QuestionDefinition = {
          ...base,
          type: 'text',
          inputType: 'text',
          placeholder: '',
        };
        this.add(page, this.applyTextValidations(el, entry));
        return;
      }
      case G.paragraph: {
        const el: QuestionDefinition = { ...base, type: 'longText', rows: 4, placeholder: '' };
        this.add(page, this.applyTextValidations(el, entry));
        return;
      }
      case G.multipleChoice:
      case G.dropdown:
      case G.checkboxes: {
        const kind =
          type === G.multipleChoice ? 'choice' : type === G.dropdown ? 'dropdown' : 'multiChoice';
        const choice: ChoiceElement = { ...base, type: kind, options: [] };
        const hasOther = this.fillOptions(choice, entry);
        if (kind === 'multiChoice') this.applyCheckboxValidations(choice, entry);
        this.add(page, choice);
        if (hasOther) this.addOtherText(page, choice);
        return;
      }
      case G.linearScale: {
        const values = arr(at(entry, 1))
          .map((o) => finiteNumber(at(o, 0)))
          .filter((n) => n !== null);
        const min = values.length ? Math.min(...values) : 1;
        const max = values.length ? Math.max(...values) : 5;
        this.add(page, {
          ...base,
          type: 'scale',
          min,
          max,
          step: 1,
          minLabel: str(at(entry, 3, 0)),
          maxLabel: str(at(entry, 3, 1)),
        });
        return;
      }
      case G.rating: {
        const count = arr(at(entry, 1)).length || 5;
        const max = Math.min(Math.max(count, 1), MAX_SCALE_STEPS);
        this.warn(label, `rating converted to a 1–${max} scale`);
        this.add(page, {
          ...base,
          type: 'scale',
          min: 1,
          max,
          step: 1,
          minLabel: '',
          maxLabel: '',
        });
        return;
      }
      case G.date: {
        const withTime = at(entry, 7, 0) === 1;
        if (at(entry, 7, 1) === 0) this.warn(label, 'date without year converted to a full date');
        this.add(
          page,
          withTime
            ? { ...base, type: 'dateTime', timeInterval: { ...DEFAULT_TIME_INTERVAL } }
            : { ...base, type: 'date' },
        );
        return;
      }
      case G.time: {
        if (at(entry, 6, 0) === 1) {
          this.warn(label, 'duration converted to a time of day');
        }
        this.add(page, { ...base, type: 'time', timeInterval: { ...DEFAULT_TIME_INTERVAL } });
        return;
      }
      case G.fileUpload: {
        this.warn(label, 'file upload limits are not in the public data; set to 1 file');
        this.add(page, {
          ...base,
          type: 'file',
          validations: [this.rule({ rule: 'maxFiles', value: 1 }, '')],
        });
        return;
      }
      case G.grid:
        this.addGrid(page, item, base);
        return;
      case G.titleAndDescription:
        this.add(page, {
          id,
          type: 'section',
          label,
          description,
          width: 1,
          enabledWhen: emptyGroup(),
        });
        return;
      case G.image:
      case G.video:
        this.warn(label, `${type === G.image ? 'image' : 'video'} replaced by its caption`);
        if (label || description) {
          this.add(page, {
            id,
            type: 'textdisplay',
            label,
            description,
            width: 1,
            enabledWhen: emptyGroup(),
          });
        }
        return;
      default:
        this.warn(label, `unknown item type ${String(type)} skipped`);
    }
  }

  /**
   * Copies the options and records "go to section based on answer" targets for the current
   * page. Returns whether the question has Google's "Other" option.
   */
  private fillOptions(choice: ChoiceElement, entry: unknown): boolean {
    let hasOther = false;
    const targets = new Map<string, unknown>();
    arr(at(entry, 1)).forEach((option, i) => {
      const isOther = at(option, 4) === 1;
      const id = isOther ? otherOptionId(choice.id) : `${choice.id}_o${i + 1}`;
      hasOther ||= isOther;
      choice.options.push({ id, label: isOther ? this.otherLabel : str(at(option, 0)) });
      if (at(option, 2) != null) targets.set(id, at(option, 2));
    });
    if (!choice.options.length) this.warn(choice.label, 'question has no options');
    if (targets.size && choice.type !== 'multiChoice') {
      const nav = this.nav[this.nav.length - 1];
      if (nav.branch) {
        this.warn(
          choice.label,
          `several questions branch in one section; "${choice.label}" decides`,
        );
      }
      nav.branch = { question: choice, targets };
    }
    return hasOther;
  }

  /** Google's "Other" comes with a text box; here it is a question shown once it is picked. */
  private addOtherText(page: PageDefinition, choice: ChoiceElement): void {
    const optionId = otherOptionId(choice.id);
    const condition: Condition = {
      fieldId: choice.id,
      fieldType: choice.type,
      operator: choice.type === 'multiChoice' ? 'contains' : 'eq',
      operand: {
        kind: 'literal',
        value: choice.type === 'multiChoice' ? [optionId] : optionId,
      },
    };
    const text: TextElement = {
      ...questionBase(`${choice.id}_other`, this.otherLabel, '', true),
      type: 'text',
      inputType: 'text',
      placeholder: '',
      enabledWhen: { logic: 'all', conditions: [condition], groups: [] },
    };
    this.add(page, text);
  }

  /** A grid becomes a group with one choice question per row. */
  private addGrid(page: PageDefinition, item: unknown, base: ReturnType<typeof questionBase>) {
    const group: GroupElement = {
      id: base.id,
      type: 'group',
      label: base.label,
      description: base.description,
      width: 1,
      enabledWhen: emptyGroup(),
      defaultValue: null,
      collapsible: false,
      children: [],
    };
    this.add(page, group);
    for (const entry of arr(at(item, 4))) {
      const rowId = `q_g${String(at(entry, 0) ?? '')}`;
      const multi = at(entry, 11, 0) === 1;
      const row: ChoiceElement = {
        ...questionBase(rowId, str(at(entry, 3, 0)), '', at(entry, 2) === 1),
        type: multi ? 'multiChoice' : 'choice',
        options: arr(at(entry, 1)).map((o, i): ChoiceOption => ({
          id: `${rowId}_o${i + 1}`,
          label: str(at(o, 0)),
        })),
      };
      this.add(group, row);
    }
    if (at(item, 4, 0, 8, 0) === 1) {
      this.warn(base.label, '"one response per column" is not supported');
    }
  }

  /**
   * Turns Google's section navigation into page conditions. The runner walks the pages in
   * order and skips disabled ones, so each page gets the condition "an earlier page that is
   * reached leads here". Every condition carries the conditions of the pages before it, so
   * answers left on a page that is skipped later cannot open a page. Only jumps forward can be
   * expressed this way; a jump back is treated as submitting.
   */
  applyNavigation(): void {
    const count = this.pages.length;
    const pageOf = new Map<unknown, number>();
    this.nav.forEach((nav, i) => nav.breakId != null && pageOf.set(nav.breakId, i));

    /** Page index (or SUBMIT) of a raw target seen on page `from`. */
    const resolve = (raw: unknown, from: number, fallback: number, label: string): number => {
      const next = from + 1 < count ? from + 1 : SUBMIT;
      if (raw == null) return fallback;
      if (raw === -2) return next;
      if (raw === -3) return SUBMIT;
      const target = pageOf.get(raw);
      if (target === undefined) {
        this.warn(label, `jump to an unknown section ${String(raw)} treated as "next section"`);
        return next;
      }
      if (target <= from) {
        this.warn(label, `jump back to "${this.pages[target].title}" treated as "submit form"`);
        return SUBMIT;
      }
      return target;
    };

    const defaults = this.nav.map((nav, q) =>
      resolve(nav.after, q, q + 1 < count ? q + 1 : SUBMIT, this.pages[q].title),
    );

    /** When page `q` leads to page `p`: null for never, an empty group for always. */
    const exit = (q: number, p: number): ConditionGroup | null => {
      const branch = this.nav[q].branch;
      if (!branch) return defaults[q] === p ? emptyGroup() : null;
      const { question, targets } = branch;
      const optionIds = question.options
        .map((o) => o.id)
        .filter((id) => resolve(targets.get(id), q, defaults[q], question.label) === p);
      const conditions: Condition[] = [];
      if (optionIds.length) {
        conditions.push({
          fieldId: question.id,
          fieldType: question.type,
          operator: 'in',
          operand: { kind: 'literal', value: optionIds },
        });
      }
      // Without an answer Google follows the section's own "after section" setting.
      if (defaults[q] === p && !question.required) {
        conditions.push({ fieldId: question.id, fieldType: question.type, operator: 'isEmpty' });
      }
      return conditions.length ? { logic: 'any', conditions, groups: [] } : null;
    };

    const reach: (ConditionGroup | null)[] = [emptyGroup()];
    for (let p = 1; p < count; p++) {
      const ways: ConditionGroup[] = [];
      for (let q = 0; q < p; q++) {
        const way = allOf(reach[q], exit(q, p));
        if (way) ways.push(way);
      }
      reach.push(anyOf(ways));
      const condition = reach[p];
      if (condition) this.pages[p].enabledWhen = structuredClone(condition);
      else this.warn(this.pages[p].title, 'section is never reached; it is kept always shown');
    }
  }

  private applyTextValidations(el: QuestionDefinition, entry: unknown): QuestionDefinition {
    for (const validation of arr(at(entry, 4))) {
      const [kind, subtype, rawArgs, rawMessage] = arr(validation);
      const args = arr(rawArgs);
      const message = str(rawMessage);
      const a = finiteNumber(args[0]);
      const b = finiteNumber(args[1]);
      const text = str(args[0]);
      const skip = (what: string) => this.warn(el.label, `${what} validation is not supported`);

      if (kind === 1) {
        // Number: the answer must be a number, optionally within bounds.
        if (el.type !== 'text' && el.type !== 'longText') continue;
        if (subtype === 1 || subtype === 2 || subtype === 3 || subtype === 4) {
          if (a === null) continue;
          if (subtype === 1 || subtype === 3) {
            this.warn(el.label, `"${subtype === 1 ? '>' : '<'} ${a}" became "≥/≤ ${a}"`);
          }
          const rule = subtype <= 2 ? 'min' : 'max';
          return this.toNumber(el, [this.rule({ rule, value: a }, message)]);
        }
        if (subtype === 7 && a !== null && b !== null) {
          return this.toNumber(el, [this.rule({ rule: 'between', value: a, valueTo: b }, message)]);
        }
        if (subtype === 9) return this.toNumber(el, []);
        if (subtype === 10) return this.toNumber(el, [this.rule({ rule: 'integer' }, message)]);
        skip(`number (${String(subtype)})`);
      } else if (kind === 2) {
        if (subtype === 100 && text) {
          el.validations.push(this.rule({ rule: 'pattern', pattern: escapeRegex(text) }, message));
        } else if (subtype === 102) {
          if (el.type === 'text') el.inputType = 'email';
          el.validations.push(this.rule({ rule: 'email' }, message));
        } else if (subtype === 103) {
          if (el.type === 'text') el.inputType = 'url';
          el.validations.push(this.rule({ rule: 'url' }, message));
        } else {
          skip(subtype === 101 ? '"does not contain"' : `text (${String(subtype)})`);
        }
      } else if (kind === 6) {
        if (a === null) continue;
        if (subtype === 202)
          el.validations.push(this.rule({ rule: 'maxLength', value: a }, message));
        else if (subtype === 203) {
          el.validations.push(this.rule({ rule: 'minLength', value: a }, message));
        } else skip(`length (${String(subtype)})`);
      } else if (kind === 4) {
        if (!text) continue;
        if (subtype === 299)
          el.validations.push(this.rule({ rule: 'pattern', pattern: text }, message));
        else if (subtype === 301) {
          el.validations.push(this.rule({ rule: 'pattern', pattern: `^(?:${text})$` }, message));
        } else skip(`negated regular expression (${String(subtype)})`);
      } else if (kind != null) {
        skip(`type ${String(kind)}`);
      }
    }
    return el;
  }

  /** Turns a text question with a number validation into a number question. */
  private toNumber(el: QuestionDefinition, rules: ValidationRule[]): QuestionDefinition {
    return {
      ...questionBase(el.id, el.label, el.description ?? '', el.required),
      type: 'number',
      placeholder: '',
      validations: rules,
    };
  }

  private applyCheckboxValidations(el: ChoiceElement, entry: unknown): void {
    for (const validation of arr(at(entry, 4))) {
      const [kind, subtype, rawArgs, rawMessage] = arr(validation);
      const n = finiteNumber(arr(rawArgs)[0]);
      const message = str(rawMessage);
      if (kind !== 7 || n === null) continue;
      if (subtype === 200 || subtype === 204) {
        el.validations.push(this.rule({ rule: 'minCount', value: n }, message));
      }
      if (subtype === 201 || subtype === 204) {
        el.validations.push(this.rule({ rule: 'maxCount', value: n }, message));
      }
    }
  }
}

function otherOptionId(questionId: string): string {
  return `${questionId}_other`;
}

/** Navigation target "submit the form" (no further page). */
const SUBMIT = -1;

/** Google's navigation data of one page. */
interface PageNav {
  /** Item id of the page break that starts the page; sections jump to pages by this id. */
  breakId: unknown;
  /** Raw "after this section, go to" target, stored on the next page break. */
  after: unknown;
  /** The question whose answer picks the next section. */
  branch?: { question: ChoiceElement; targets: Map<string, unknown> };
}

function isAlways(group: ConditionGroup): boolean {
  return group.conditions.length === 0 && group.groups.length === 0;
}

/** Both conditions; null (never) when either is null. */
function allOf(a: ConditionGroup | null, b: ConditionGroup | null): ConditionGroup | null {
  if (!a || !b) return null;
  if (isAlways(a)) return b;
  if (isAlways(b)) return a;
  return { logic: 'all', conditions: [], groups: [a, b] };
}

/** Any of the conditions; null (never) for none. */
function anyOf(groups: ConditionGroup[]): ConditionGroup | null {
  if (!groups.length) return null;
  if (groups.some(isAlways)) return emptyGroup();
  if (groups.length === 1) return groups[0];
  return { logic: 'any', conditions: [], groups };
}

/** Converts the `FB_PUBLIC_LOAD_DATA_` array of a Google Form into a FormMaker form. */
export function convertGoogleForm(
  data: unknown[],
  { otherLabel = 'Other', now = new Date() }: GoogleFormOptions = {},
): GoogleFormConversion {
  const info = data[1];
  const title = str(at(info, 8)) || str(data[3]);
  const formId = str(data[14]).replace(/^e\//, '');
  const converter = new Converter(otherLabel);

  let page = converter.addPage('page_1', title, str(at(info, 0)), null);
  for (const item of arr(at(info, 1))) {
    if (at(item, 3) === G.pageBreak) {
      // A page break holds where to go after the section before it.
      converter.nav[converter.nav.length - 1].after = at(item, 5);
      page = converter.addPage(
        `page_${converter.pages.length + 1}`,
        str(at(item, 1)),
        str(at(item, 2)),
        at(item, 0),
      );
    } else {
      converter.convertItem(page, item);
    }
  }
  converter.applyNavigation();

  const timestamp = now.toISOString();
  return {
    form: {
      id: formId ? `gform_${formId}` : 'gform',
      name: title || undefined,
      status: 'draft',
      schemaVersion: FORM_SCHEMA_VERSION,
      createdAt: timestamp,
      updatedAt: timestamp,
      pages: converter.pages,
      elements: converter.elements,
    },
    warnings: converter.warnings,
  };
}
