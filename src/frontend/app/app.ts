import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatToolbarModule } from '@angular/material/toolbar';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth/auth.service';
import { I18nService } from './core/i18n';
import { Notifier } from './core/notifier';

@Component({
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatToolbarModule,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
  ],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  readonly auth = inject(AuthService);
  readonly i18n = inject(I18nService);
  private readonly notifier = inject(Notifier);

  constructor() {
    // Public routes have no guard that does it, but the toolbar shows who is signed in there too.
    void this.auth.restore();
  }

  async logout() {
    try {
      await this.auth.logout();
    } catch (error) {
      this.notifier.apiError(error, 'app.logoutFailed');
      return;
    }
    // Reload to clear instances
    location.reload();
  }
}
