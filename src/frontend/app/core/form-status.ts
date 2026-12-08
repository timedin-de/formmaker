import type { FormStatus } from '@shared/model/form.model';
import type { IconName } from './icon-names';

/** The icon shown next to a form's status, in the builder and on the landing page. */
export const FORM_STATUS_ICONS: Record<FormStatus, IconName> = {
  draft: 'edit_note',
  published: 'check_circle',
};
