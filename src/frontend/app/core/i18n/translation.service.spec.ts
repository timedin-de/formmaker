import { TestBed } from '@angular/core/testing';
import { I18nService } from './translation.service';

describe('I18nService', () => {
  let i18n: I18nService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    i18n = TestBed.inject(I18nService);
  });

  it('returns the key until a dictionary is loaded', () => {
    expect(i18n.t('app.forms')).toBe('app.forms');
  });

  it('loads the requested language on demand', async () => {
    await i18n.setLang('de');
    expect(i18n.lang()).toBe('de');
    expect(i18n.t('app.forms')).toBe('Formulare');
    expect(localStorage.getItem('formmaker.lang')).toBe('de');

    await i18n.setLang('en');
    expect(i18n.t('app.forms')).toBe('Forms');
  });

  it('interpolates params', async () => {
    await i18n.setLang('en');
    expect(i18n.t('pdf.receipt', { name: 'Demo' })).toBe('Demo-receipt');
  });

  it.each([
    ['en', 0, '0 pages'],
    ['en', 1, '1 page'],
    ['en', 2, '2 pages'],
    ['de', 0, '0 Seiten'],
    ['de', 1, '1 Seite'],
    ['de', 2, '2 Seiten'],
  ] as const)('picks the plural form (%s, %i)', async (lang, n, expected) => {
    await i18n.setLang(lang);
    expect(i18n.t('landing.pages', { n })).toBe(expected);
  });

  it('picks the plural form for numeric and placeholder text params', async () => {
    await i18n.setLang('en');
    expect(i18n.t('errors.maxFiles', { detail: '1' })).toBe('Select at most 1 file');
    expect(i18n.t('errors.maxFiles', { detail: '…' })).toBe('Select at most … files');
  });

  it('keeps the last requested language when switches overlap', async () => {
    await Promise.all([i18n.setLang('de'), i18n.setLang('en')]);
    expect(i18n.lang()).toBe('en');
    expect(i18n.t('app.forms')).toBe('Forms');
  });

  it('init does not persist the language', async () => {
    await i18n.init();
    expect(localStorage.getItem('formmaker.lang')).toBeNull();
    expect(i18n.t('app.forms')).not.toBe('app.forms');
  });
});
