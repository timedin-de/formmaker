import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { MatInputModule } from '@angular/material/input';
import { beforeEach, describe, expect, it } from 'vitest';
import { TextLimit, TooLongError } from './text-limit';

@Component({
  imports: [FormsModule, MatInputModule, TextLimit, TooLongError],
  template: `
    <mat-form-field>
      <input
        matInput
        [ngModel]="text()"
        [fmTextLimit]="5"
        [fmTextOf]="id()"
        (textChange)="changes.push($event)"
        (textCommit)="commits.push($event)"
      />
      <mat-error [fmTooLong]="5" />
    </mat-form-field>
  `,
})
class Host {
  readonly text = signal('saved');
  readonly id = signal('a');
  readonly changes: string[] = [];
  readonly commits: string[] = [];
}

describe('TextLimit', () => {
  let fixture: ComponentFixture<Host>;
  let host: Host;

  const field = () => fixture.nativeElement.querySelector('input') as HTMLInputElement;
  const error = () => fixture.nativeElement.querySelector('mat-error') as HTMLElement | null;

  async function enter(value: string): Promise<void> {
    field().value = value;
    field().dispatchEvent(new Event('input'));
    field().dispatchEvent(new Event('change'));
    await fixture.whenStable();
  }

  beforeEach(async () => {
    fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('passes on text up to the limit', async () => {
    await enter('12345');
    expect(host.changes).toEqual(['12345']);
    expect(host.commits).toEqual(['12345']);
    expect(error()).toBeNull();
  });

  it('keeps longer text to itself, uncut and with a message, until it is shortened', async () => {
    await enter('123456');
    expect(host.changes).toEqual([]);
    expect(host.commits).toEqual([]);
    expect(field().value).toBe('123456');
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(error()?.textContent).toContain('panel.tooLong');

    await enter('1234');
    expect(host.changes).toEqual(['1234']);
    expect(error()).toBeNull();
  });

  it('drops longer text once the field shows another target with the same text', async () => {
    await enter('123456');
    host.id.set('b');
    await fixture.whenStable();
    expect(field().value).toBe('saved');
    expect(error()).toBeNull();
    expect(host.changes).toEqual([]);
  });

  it('marks saved text that is too long already', async () => {
    host.text.set('123456');
    await fixture.whenStable();
    expect(error()).not.toBeNull();
  });
});
