import type { FormDefinition } from '@shared/model/form.model';
import type { I18nService } from './translation.service';

/** The form's name, or "Untitled" with its creation date. */
export function formName(form: FormDefinition, i18n: I18nService): string {
  return (
    form.name ??
    i18n.t('builder.untitled', {
      date: form.createdAt ? new Date(form.createdAt).toLocaleDateString(i18n.lang()) : '',
    })
  );
}
