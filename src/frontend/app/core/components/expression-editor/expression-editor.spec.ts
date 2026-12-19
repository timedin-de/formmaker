import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type FormDefinition } from '@shared/model';
import { createElement } from '@shared/model/form-factory';
import { ExpressionEditor } from './expression-editor';

describe('ExpressionEditor', () => {
  let component: ExpressionEditor;
  let fixture: ComponentFixture<ExpressionEditor>;
  let host: HTMLElement;
  const emitted: string[] = [];

  const name = { ...createElement('text', 'Name'), id: 'q1' };
  const age = { ...createElement('number', 'Age <b>'), id: 'q2' };
  const form = { elements: { q1: name, q2: age } } as unknown as FormDefinition;

  function type(text: string): void {
    const node = host.lastChild?.nodeType === Node.TEXT_NODE ? host.lastChild : null;
    const textNode = node ?? host.appendChild(document.createTextNode(''));
    textNode.textContent += text;
    const range = document.createRange();
    range.setStart(textNode, textNode.textContent?.length ?? 0);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    host.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    emitted.length = 0;
    await TestBed.configureTestingModule({ imports: [ExpressionEditor] }).compileComponents();
    fixture = TestBed.createComponent(ExpressionEditor);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('form', form);
    component.valueChange.subscribe((v) => emitted.push(v));
    await fixture.whenStable();
    host = fixture.nativeElement.querySelector('.textInput');
  });

  it('renders known variables as chips and keeps other text verbatim', async () => {
    fixture.componentRef.setInput('value', 'a < q1 && x');
    await fixture.whenStable();
    expect(host.querySelectorAll('.var')).toHaveLength(1);
    expect(host.querySelector('.var')?.textContent).toBe('Name');
    expect(host.textContent).toBe('a < Name && x');
  });

  it('reads variables like the lexer: not in strings, calls or longer names', async () => {
    fixture.componentRef.setInput('value', `'q1' + "q1" + q1 (1) + q1x + xq1 + 2q1`);
    await fixture.whenStable();
    // Only the trailing `2q1` is a reference: the lexer reads it as `2` then `q1`.
    expect(host.querySelectorAll('.var')).toHaveLength(1);
    expect(host.textContent).toBe(`'q1' + "q1" + q1 (1) + q1x + xq1 + 2Name`);
  });

  it('turns a typed variable into a chip and keeps existing chips', async () => {
    fixture.componentRef.setInput('value', 'q2 + ');
    await fixture.whenStable();
    type('q1');
    expect(emitted.at(-1)).toBe('q2 + q1');
    expect(host.querySelectorAll('.var')).toHaveLength(2);
    expect(host.querySelector('.var')?.textContent).toBe('Age <b>');
  });

  describe('current reference', () => {
    const references: (string | null)[] = [];
    let first: Element;
    let second: Element;
    const moveCaret = (node: Node, offset: number) => {
      const range = document.createRange();
      range.setStart(node, offset);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    };

    beforeEach(async () => {
      references.length = 0;
      component.referenceChange.subscribe((id) => references.push(id));
      fixture.componentRef.setInput('value', 'q1 + q2');
      await fixture.whenStable();
      [first, second] = host.querySelectorAll('.var');
    });

    it('reports and marks the question the caret touches', () => {
      moveCaret(host, 1); // right after the first chip
      expect(references).toEqual(['q1']);
      expect(first.classList).toContain('active');

      const between = first.nextSibling as Text;
      moveCaret(between, 1); // inside ' + ', touching neither
      moveCaret(between, between.length); // right before the second chip
      expect(references).toEqual(['q1', null, 'q2']);
      expect(first.classList).not.toContain('active');
      expect(second.classList).toContain('active');
    });

    it('reports a clicked chip and clears on blur', () => {
      second.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(references).toEqual(['q2']);

      host.dispatchEvent(new FocusEvent('blur'));
      expect(references).toEqual(['q2', null]);
      expect(host.querySelectorAll('.var.active')).toHaveLength(0);
    });
  });

  const optionLabels = (): string[] =>
    [...fixture.nativeElement.querySelectorAll('[role="option"] .label')].map(
      (option: Element) => option.textContent?.trim() ?? '',
    );

  it('suggests questions for a typed word and inserts the picked one as a bare id', () => {
    type('1 + ag');
    expect(optionLabels()[0]).toBe('Age <b>');
    fixture.nativeElement
      .querySelector('[role="option"]')
      .dispatchEvent(new MouseEvent('mousedown'));
    fixture.detectChanges();
    expect(emitted.at(-1)).toBe('1 + q2');
    expect(host.querySelector('.var')?.textContent).toBe('Age <b>');
    expect(fixture.nativeElement.querySelector('[role="listbox"]')).toBeNull();
  });

  it('lists matching questions before matching functions', () => {
    type('n');
    const labels = optionLabels();
    expect(labels[0]).toBe('Name');
    expect(labels).toContain('now()');
  });

  it('matches a question by its id only past the shared q_ prefix', async () => {
    const byId = { ...createElement('text', 'Email'), id: 'q_abc' };
    fixture.componentRef.setInput('form', {
      elements: { q1: name, q_abc: byId },
    } as unknown as FormDefinition);
    await fixture.whenStable();
    type('q_');
    expect(optionLabels()).not.toContain('Email');
    type('a');
    expect(optionLabels()).toContain('Email');
  });

  it('suggests nothing inside a string', () => {
    type("'na");
    expect(fixture.nativeElement.querySelector('[role="listbox"]')).toBeNull();
  });
});
