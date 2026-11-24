import { inject } from '@angular/core';
import { type ActivatedRouteSnapshot, type CanActivateFn, Router } from '@angular/router';
import { canManage } from '@shared/helper';
import { AuthService } from '../auth';
import { Notifier } from '../notifier';
import { FormsRepository } from '../state/forms.repository';

/**
 * Lets only users who may manage the form `formId` names (its owner or an admin) open the
 * route; others go to the landing page with a snackbar message, or to the login when signed out.
 */
export const canManageGuard =
  (formId: (route: ActivatedRouteSnapshot) => string | null): CanActivateFn =>
  async (route) => {
    // Everything is injected before the first `await`, where the injection context ends.
    const auth = inject(AuthService);
    const router = inject(Router);
    const repo = inject(FormsRepository);
    const notifier = inject(Notifier);

    const id = formId(route);
    if (!id) return router.createUrlTree(['/']);

    if (!auth.user()) await auth.loadUser();
    const user = auth.user();
    if (!user) return router.createUrlTree(['/login']);

    let form;
    try {
      // Fresh, so access granted or revoked since the form was cached counts.
      form = await repo.getForm(id, { fresh: true });
    } catch (error) {
      notifier.apiError(error, 'builder.loadFailed');
      return router.createUrlTree(['/']);
    }
    if (form && canManage(form, user)) return true;
    notifier.error(form ? 'builder.notManaged' : 'builder.loadFailed');
    return router.createUrlTree(['/']);
  };
