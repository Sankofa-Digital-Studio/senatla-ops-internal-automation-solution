import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { Subscription, combineLatest } from 'rxjs';
import { AppRole, AuthSession } from 'src/app/core/models/app.models';
import { AuthService } from 'src/app/core/services/auth.service';
import { AuthRequestError } from 'src/app/core/gateways/auth.gateway';
import { OnboardingFeature, OnboardingService } from 'src/app/core/services/onboarding.service';
import { evaluatePassword, PasswordValidationResult } from 'src/app/core/auth/password-policy';
import {
  isUatEmail,
  isUatEmailAllowedOnOrigin,
  UAT_LANDING_URL,
} from 'src/app/core/auth/access-email-policy';

const LOGIN_PREF_KEY = 'senatla_ops_login_pref_v1';

@Component({
  selector: 'app-login',
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.scss'],
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
})
export class LoginComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly onboarding = inject(OnboardingService);
  readonly auth = inject(AuthService);
  private routeSubscription?: Subscription;

  get activating(): boolean {
    return !this.recoveryMode && this.route.snapshot?.routeConfig?.path === 'register';
  }

  username = '';
  password = '';
  recoveryPassword = '';
  confirmRecoveryPassword = '';
  recoveryCode = '';
  showPassword = false;
  showRecoveryPassword = false;
  showConfirmRecoveryPassword = false;
  rememberLogin = false;
  errorMsg = '';
  recoveryMsg = '';
  requestedRole: AppRole | null = null;
  redirectUrl = '';
  isSubmitting = false;
  isFetchingResources = false;
  isRecoveringPassword = false;
  recoveryMode = false;
  forcedPasswordChange = false;
  recoveryUsernameHint = '';
  useRecoveryCode = false;

  readonly passwordStrength = signal<PasswordValidationResult>({
    valid: false,
    score: 0,
    tier: 'weak',
    acceptable: false,
    errors: [],
  });

  readonly uatLandingUrl = UAT_LANDING_URL;

  get isUatUser(): boolean {
    return isUatEmail(this.username);
  }

  get requiresUatRedirect(): boolean {
    if (!this.isUatUser) return false;
    if (typeof window === 'undefined') return false;
    return !isUatEmailAllowedOnOrigin(this.username, window.location.origin);
  }

  // Onboarding wizard state
  showWizard = false;
  activeStep = 0;
  authenticatedRole: AppRole | null = null;
  private authenticatedUserId = '';
  private authenticatedRedirect = '';

  get usernameLabel() {
    return 'Work Email';
  }

  get usernamePlaceholder() {
    return 'manager@senatlatrading.com';
  }

  get passwordPlaceholder() {
    return 'Enter account password';
  }

  get modeHint() {
    return this.activating ? 'Set up your work account' : 'Use the work email assigned by your office.';
  }

  get wizardFeatures(): OnboardingFeature[] {
    return this.onboarding.featuresFor(this.authenticatedRole);
  }

  get currentWizardFeature(): OnboardingFeature | null {
    return this.wizardFeatures[this.activeStep] ?? null;
  }

  get isLastWizardStep() {
    return this.activeStep >= this.wizardFeatures.length - 1;
  }

  onPasswordChange(val: string) {
    this.passwordStrength.set(evaluatePassword(val));
  }

  ngOnInit() {
    this.restoreLoginPreference();
    this.routeSubscription = combineLatest([this.route.paramMap, this.route.queryParamMap]).subscribe(([params, query]) => {
      this.requestedRole = this.normalizeRole(params.get('role') ?? '');
      this.redirectUrl = this.sanitizeRedirect(query.get('redirect'));
      this.errorMsg = '';
      this.forcedPasswordChange = query.get('forced') === '1';
      if (this.forcedPasswordChange) this.useRecoveryCode = false;
      this.recoveryMode = this.useRecoveryCode || this.isRecoveryRoute(query);
      this.recoveryUsernameHint = query.get('mock_user')?.trim().toLowerCase() || '';
      this.recoveryMsg = '';
      if (this.recoveryUsernameHint) this.username = this.recoveryUsernameHint;
      if (this.requiresUatRedirect) {
        if (typeof window !== 'undefined') {
          window.location.href = this.uatLandingUrl;
        }
        return;
      }
      if (this.forcedPasswordChange) {
        void this.prepareForcedPasswordChange();
      } else if (this.recoveryMode && this.isRecoveryRoute(query)) {
        this.useRecoveryCode = true;
        if (query.get('method') !== 'code') void this.prepareVerifiedEmailRecovery();
      }

      if (query.get('onboarding') === '1') {
        void this.openAuthenticatedWizard();
      }
    });
  }

  ngOnDestroy() {
    this.routeSubscription?.unsubscribe();
  }

  /**
   * Skip wizard and enter workspace immediately.
   */
  skipToWorkspace() {
    this.showWizard = false;
    const target = this.authenticatedRedirect || this.getRolePath(this.authenticatedRole || this.auth.role() || 'site');
    void this.router.navigateByUrl(target);
  }

  async handleLogin() {
    if (this.recoveryMode) {
      await this.handlePasswordUpdate();
      return;
    }
    if (this.requiresUatRedirect) {
      if (typeof window !== 'undefined') {
        window.location.href = this.uatLandingUrl;
      }
      return;
    }
    if (this.isSubmitting) return;

    this.errorMsg = '';
    this.username = this.username.trim();
    if (!this.username || !this.password) {
      this.errorMsg = !this.username ? 'Please enter your work email.' : 'Enter your password.';
      return;
    }
    this.isSubmitting = true;
    this.isFetchingResources = true;

    try {
      const session = await this.auth.login(this.username, this.password);

      if (session?.mustChangePassword) {
        this.recoveryUsernameHint = session.username;
        await this.router.navigate(['/login/recovery'], { queryParams: { forced: '1' } });
        return;
      }

      // If user came to a role-gated URL (e.g. /login/office) and session role is different, reject
      if (session && this.requestedRole && session.role !== this.requestedRole) {
        await this.auth.logout();
        this.errorMsg = 'Invalid credentials for the selected role.';
        return;
      }

      if (session) {
        this.persistLoginPreference();
        if (session.role !== 'director') this.onboarding.complete(session.userId, session.role);
        await this.fetchRoleResources(session);
        const targetPath = this.redirectUrl || this.getRolePath(session.role);
        await this.router.navigateByUrl(targetPath);
        return;
      }

      // If credentials did not match a known account but username was entered:
      if (!this.username.trim()) {
        this.errorMsg = 'Please enter your work email.';
        return;
      }

      this.errorMsg = 'Check your work email and password. If you need access, contact your office administrator.';
    } catch (error) {
      const authError = error as AuthRequestError;
      const reference = authError?.status ? ` Reference: AUTH-${authError.status}.` : '';
      this.errorMsg = `${authError?.message || 'We could not complete sign in. Check your connection and try again.'}${reference}`;
    } finally {
      this.isFetchingResources = false;
      this.isSubmitting = false;
    }
  }

  previousWizardStep() {
    this.activeStep = Math.max(0, this.activeStep - 1);
  }

  nextWizardStep() {
    if (!this.isLastWizardStep) {
      this.activeStep += 1;
      return;
    }
    this.completeWizard();
  }

  async completeWizard() {
    if (!this.authenticatedUserId || !this.authenticatedRole) return;
    this.onboarding.complete(this.authenticatedUserId, this.authenticatedRole);
    this.showWizard = false;
    await this.router.navigateByUrl(this.authenticatedRedirect || this.getRolePath(this.authenticatedRole));
  }

  private restoreLoginPreference() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LOGIN_PREF_KEY) || 'null') as { username?: string } | null;
      if (!parsed?.username) return;
      this.username = parsed.username;
      this.rememberLogin = true;
    } catch {
      localStorage.removeItem(LOGIN_PREF_KEY);
    }
  }

  private persistLoginPreference() {
    if (!this.rememberLogin) {
      localStorage.removeItem(LOGIN_PREF_KEY);
      return;
    }

    localStorage.setItem(LOGIN_PREF_KEY, JSON.stringify({ username: this.username.trim() }));
  }

  initiatePasswordReset() {
    this.errorMsg = '';
    this.recoveryMsg = '';
    this.password = '';
    this.useRecoveryCode = true;
    this.recoveryMode = true;
  }

  cancelPasswordReset() {
    this.useRecoveryCode = false;
    this.recoveryMode = false;
    this.clearPasswordFields();
    this.errorMsg = '';
    if (this.router.url.split(/[?#]/)[0] === '/login/recovery') {
      void this.router.navigate(['/login'], { replaceUrl: true });
    }
  }

  async handlePasswordUpdate() {
    if (this.isRecoveringPassword || this.showWizard || this.requiresUatRedirect) return;
    if (this.forcedPasswordChange && !this.auth.currentSession()) {
      this.errorMsg = 'Sign in with the temporary password before choosing a new password.';
      return;
    }

    const strength = evaluatePassword(this.recoveryPassword);
    this.passwordStrength.set(strength);
    if (!strength.acceptable || new TextEncoder().encode(this.recoveryPassword).length > 72) {
      this.errorMsg = strength.errors[0] || 'Choose a strong password of no more than 72 bytes.';
      return;
    }
    if (this.recoveryPassword !== this.confirmRecoveryPassword) {
      this.errorMsg = 'Password confirmation does not match.';
      return;
    }
    const code = this.recoveryCode.trim();
    if (this.useRecoveryCode && (!this.username.trim() || !/^[a-f0-9]{56}$/i.test(code))) {
      this.errorMsg = 'Enter your work email and the one-time recovery code from your administrator.';
      return;
    }

    this.errorMsg = '';
    this.recoveryMsg = '';
    this.isRecoveringPassword = true;

    try {
      if (this.useRecoveryCode) {
        await this.auth.recoverPassword(this.username, code, this.recoveryPassword);
        if (this.auth.currentSession()) await this.auth.logout();
      } else {
        await this.auth.updatePassword(this.recoveryPassword, this.recoveryUsernameHint || this.username);
        await this.auth.logout();
      }
      this.useRecoveryCode = false;
      this.clearPasswordFields();
      await this.router.navigate(['/login'], { replaceUrl: true });
      this.recoveryMode = false;
      this.recoveryMsg = 'Password updated. Sign in with the new password.';
    } catch (error) {
      this.errorMsg = error instanceof Error ? error.message : 'Password update failed.';
    } finally {
      this.isRecoveringPassword = false;
    }
  }

  private clearPasswordFields() {
    this.password = '';
    this.recoveryPassword = '';
    this.confirmRecoveryPassword = '';
    this.recoveryCode = '';
    this.onPasswordChange('');
  }

  private async openAuthenticatedWizard() {
    await this.auth.ensureReady();
    const session = this.auth.currentSession();
    if (!session) return;
    this.authenticatedRole = session.role;
    this.authenticatedUserId = session.userId;
    this.authenticatedRedirect = this.redirectUrl || this.getRolePath(session.role);
    this.activeStep = 0;
    this.showWizard = true;
  }

  private fetchRoleResources(_session: AuthSession) {
    return Promise.resolve();
  }

  private normalizeRole(input: string): AppRole | null {
    if (input === 'site' || input === 'office' || input === 'director') {
      return input;
    }
    return null;
  }

  private getRolePath(role: AppRole) {
    if (role === 'site') return '/site-manager';
    if (role === 'office') return '/office-admin';
    return '/director';
  }

  private sanitizeRedirect(redirect: string | null): string {
    if (!redirect || !redirect.startsWith('/')) return '';
    if (redirect.startsWith('//')) return '';
    if (redirect.startsWith('/login')) return '';
    return redirect;
  }

  private isRecoveryRoute(query: import('@angular/router').ParamMap) {
    if (this.route.snapshot.routeConfig?.path === 'login/recovery' || query.get('method') === 'code') return true;
    if (this.router.url.split(/[?#]/)[0].endsWith('/recovery')) return true;
    if (query.get('forced') === '1') return true;
    if (query.get('type') === 'recovery') return true;
    if (typeof window === 'undefined') return false;
    const hash = window.location.hash || '';
    return hash.includes('type=recovery') || hash.includes('access_token=');
  }

  private async prepareVerifiedEmailRecovery() {
    if (!await this.auth.hasVerifiedRecoverySession().catch(() => false)) return;
    if (!this.recoveryMode || this.forcedPasswordChange || this.route.snapshot.queryParamMap.get('method') === 'code') return;
    this.useRecoveryCode = false;
  }

  private async prepareForcedPasswordChange() {
    await this.auth.ensureReady();
    const session = this.auth.currentSession();
    if (!session?.mustChangePassword) {
      await this.router.navigate(['/login']);
      return;
    }
    this.recoveryUsernameHint = session.username;
    this.username = session.username;
  }
}
