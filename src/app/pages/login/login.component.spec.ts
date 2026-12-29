import { RouterTestingHarness } from '@angular/router/testing';
import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { Router } from '@angular/router';
import { resetTestStorage, TEST_APP_PROVIDERS } from '../../test-providers';
import { LoginComponent } from './login.component';

describe('LoginComponent', () => {
  let component: LoginComponent;
  let fixture: ComponentFixture<LoginComponent>;

  beforeEach(waitForAsync(() => {
    resetTestStorage();
    TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: TEST_APP_PROVIDERS,
    }).compileComponents();

    fixture = TestBed.createComponent(LoginComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }));

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('rejects a valid account when the selected role is wrong', async () => {
    component.requestedRole = 'office';
    component.username = 'thosontula+director@gmail.com';
    component.password = 'test-password';

    await component.handleLogin();

    expect(component.errorMsg).toBe('Invalid credentials for the selected role.');
  });

  it('uses the production login hint', () => {
    expect(component.modeHint).toContain('work email');
  });

  it('rejects legacy recovery PINs without calling the authentication provider', async () => {
    const redeem = spyOn(component.auth, 'recoverPassword');
    component.username = 'thosontula+office@gmail.com';
    component.initiatePasswordReset();
    component.recoveryCode = '4829';
    component.recoveryPassword = component.confirmRecoveryPassword = 'FreshPassword!2026';
    await component.handlePasswordUpdate();
    expect(redeem).not.toHaveBeenCalled();
    expect(component.errorMsg).toContain('one-time recovery code');
  });

  it('redeems an administrator-issued recovery code without requesting email', async () => {
    const redeem = spyOn(component.auth, 'recoverPassword').and.resolveTo();
    const emailReset = spyOn(component.auth, 'requestPasswordReset');
    component.username = 'thosontula+office@gmail.com';
    component.initiatePasswordReset();
    component.recoveryCode = 'a'.repeat(56);
    component.recoveryPassword = component.confirmRecoveryPassword = 'FreshPassword!2026';
    await component.handlePasswordUpdate();
    expect(redeem).toHaveBeenCalledOnceWith(component.username, 'a'.repeat(56), 'FreshPassword!2026');
    expect(emailReset).not.toHaveBeenCalled();
    expect(component.recoveryCode).toBe('');
    expect(component.recoveryMsg).toContain('Password updated');
  });

  it('requires a code when entering recovery without a verified recovery session', async () => {
    const router = TestBed.inject(Router);
    const passwordUpdate = spyOn(component.auth, 'updatePassword').and.resolveTo();
    await router.navigateByUrl('/login/recovery');
    const recoveryFixture = TestBed.createComponent(LoginComponent);
    recoveryFixture.detectChanges();
    component = recoveryFixture.componentInstance;
    expect(component.useRecoveryCode).toBeTrue();
    component.username = 'thosontula+office@gmail.com';
    component.recoveryPassword = component.confirmRecoveryPassword = 'FreshPassword!2026';

    await component.handlePasswordUpdate();

    expect(passwordUpdate).not.toHaveBeenCalled();
    expect(component.errorMsg).toContain('one-time recovery code');
  });

  it('activates a provisioned account without offering role selection', async () => {
    const harness = await RouterTestingHarness.create();
    const setup = await harness.navigateByUrl('/register', LoginComponent);
    expect(harness.routeNativeElement?.textContent).toContain('Temporary password');
    expect(harness.routeNativeElement?.textContent).toContain('Continue setup');
    expect(harness.routeNativeElement?.querySelector('select')).toBeNull();
    setup.username = 'thosontula+temporary@gmail.com';
    setup.password = 'temporary-password';
    await setup.handleLogin();
    harness.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/login/recovery?forced=1');
    expect(harness.routeNativeElement?.querySelector('#recovery-password')).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('.access-nav')).toBeNull();
  });

  it('routes temporary-password users into the forced password form', async () => {
    component.username = 'thosontula+temporary@gmail.com';
    component.password = 'temporary-password';

    await component.handleLogin();

    expect(TestBed.inject(Router).url).toBe('/login/recovery?forced=1');
    expect(component.auth.requiresPasswordChange()).toBeTrue();
    await TestBed.inject(Router).navigateByUrl('/login');
  });

  it('completes the named Director alias forced-password journey before workspace access', async () => {
    component.username = 'thosontula+tag@gmail.com';
    component.password = 'temporary-password';

    await component.handleLogin();

    expect(TestBed.inject(Router).url).toBe('/login/recovery?forced=1');
    expect(component.auth.requiresPasswordChange()).toBeTrue();

    component.recoveryPassword = 'NewAliasPassword_2026!';
    component.confirmRecoveryPassword = 'NewAliasPassword_2026!';
    component.onPasswordChange(component.recoveryPassword);
    await component.handlePasswordUpdate();

    expect(component.errorMsg).toBe('');
    expect(component.recoveryMsg).toContain('Password updated');

    component.password = 'NewAliasPassword_2026!';
    await component.handleLogin();

    expect(TestBed.inject(Router).url).toBe('/director');
    expect(component.auth.isDeveloperDirector()).toBeTrue();
    expect(component.auth.isDeveloper()).toBeFalse();
  });

  it('renders the password strength meter and lets password managers fill confirmation', () => {
    const recoveryFixture = TestBed.createComponent(LoginComponent);
    recoveryFixture.componentInstance.initiatePasswordReset();
    recoveryFixture.componentInstance.onPasswordChange('theSusp3k_t#');
    recoveryFixture.detectChanges();
    const page = recoveryFixture.nativeElement as HTMLElement;
    expect(page.querySelector('[role=progressbar]')).not.toBeNull();
    expect(page.querySelector('#recovery-code')).not.toBeNull();
    expect(page.querySelector('#recovery-password-confirmation')?.getAttribute('autocomplete')).toBe('new-password');
    expect(recoveryFixture.componentInstance.passwordStrength().acceptable).toBeTrue();
  });

  it('renders instructions on distinct separate lines in forced recovery mode', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/login/recovery?forced=1');
    const fix = TestBed.createComponent(LoginComponent);
    fix.detectChanges();
    await fix.whenStable();
    fix.detectChanges();

    const page = fix.nativeElement as HTMLElement;
    const paragraphs = page.querySelectorAll('.recovery-instructions p');
    expect(paragraphs.length).toBeGreaterThanOrEqual(2);
    expect(paragraphs[0].textContent).toContain('temporary password must be replaced');
    expect(paragraphs[1].textContent).toContain('Choose a new password for future sign-ins.');
    await router.navigateByUrl('/login');
  });

  it('renders only email and password authentication controls on primary form', () => {
    const page = fixture.nativeElement as HTMLElement;
    const links = Array.from(page.querySelectorAll('a')).map((link) => link.getAttribute('href'));

    expect(page.querySelector('input[type="email"]')).not.toBeNull();
    expect(page.querySelector('input[type="password"]')).not.toBeNull();
    expect(page.textContent).not.toContain('Google');
    expect(page.textContent).not.toContain('One-Click Demo');
    expect(page.textContent).not.toContain('Choose Your Operational Role');
    expect(links).toContain('/register');
    expect(page.querySelector('input[autocomplete="current-password"]')).not.toBeNull();
  });

  it('stops incomplete submissions before loading the workspace', async () => {
    component.username = 'example@senatlatrading.com';
    await component.handleLogin();
    expect(component.errorMsg).toBe('Enter your password.');
    expect(component.isFetchingResources).toBeFalse();
  });
});
