import { Injectable, inject } from '@angular/core';
import { AuthChangeEvent, Session, createClient } from '@supabase/supabase-js';
import { RUNTIME_CONFIG } from '../config/runtime-config';
import { AppRole, AuthSession } from '../models/app.models';
import { upstreamSessionExpiry } from '../auth/session-policy';
import { isAllowedAccessEmail, normalizeAccessEmail, requireAllowedAccessEmail } from '../auth/access-email-policy';
import { AuthGateway, AuthRequestError, PasswordResetRequestResult } from './auth.gateway';
import { injectSupabaseClient } from './supabase.client';

type ProfileRow = {
  id: string;
  display_name: string | null;
  role: AppRole | null;
  is_active: boolean;
  organization_id: string | null;
};

type SiteAccessRow = {
  site_id: string;
};

@Injectable()
export class SupabaseAuthGateway implements AuthGateway {
  private readonly supabase = injectSupabaseClient();
  private readonly config = inject(RUNTIME_CONFIG);
  private authSubscriptionStarted = false;
  private readonly listeners = new Set<(session: AuthSession | null) => void>();

  async loadSession(): Promise<AuthSession | null> {
    const { data, error } = await this.supabase.auth.getUser();
    if (error || !data.user) return null;
    if (!data.user.email || !isAllowedAccessEmail(data.user.email)) {
      await this.supabase.auth.signOut();
      return null;
    }
    const { data: sessionData } = await this.supabase.auth.getSession();
    if (!sessionData.session) return null;
    return await this.buildSession(data.user.id, data.user.email ?? '', sessionData.session);
  }

  async login(username: string, password: string): Promise<AuthSession | null> {
    const email = normalizeAccessEmail(username);
    if (!isAllowedAccessEmail(email)) return null;
    const { data, error } = await this.supabase.auth.signInWithPassword({ email, password });
    if (error) {
      const status = typeof (error as any).status === 'number' ? (error as any).status : undefined;
      throw new AuthRequestError(this.userSafeMessage(status), status, (error as any).code);
    }
    if (!data.user || !data.session) return null;

    const session = await this.buildSession(data.user.id, data.user.email ?? email, data.session);
    if (!session) return null;
    void this.recordAuthEvent('login').catch(() => undefined);
    return session;
  }

  async requestPasswordReset(email: string, redirectTo?: string): Promise<PasswordResetRequestResult> {
    const normalizedEmail = requireAllowedAccessEmail(email);
    const { error } = await this.supabase.auth.resetPasswordForEmail(
      normalizedEmail,
      redirectTo ? { redirectTo } : undefined,
    );
    if (error) {
      throw error;
    }
    return { message: `Password recovery email requested for ${normalizedEmail}.` };
  }

  async hasVerifiedRecoverySession() {
    const { data, error } = await this.supabase.auth.getClaims();
    return !error && (data?.claims.amr?.some((entry) => {
      const method = typeof entry === 'string' ? entry : entry.method;
      return method === 'recovery' || method === 'otp';
    }) ?? false);
  }

  async updatePassword(nextPassword: string, _usernameHint?: string, currentPassword?: string): Promise<void> {
    const { data: sessionData, error: sessionError } = await this.supabase.auth.getSession();
    const session = sessionData.session;
    if (sessionError || !session) throw new Error('Sign in again to change your password.');
    if (session.user.app_metadata?.['must_change_password'] === true) {
      await this.completeForcedChange(session.access_token, nextPassword);
      return;
    }
    if (currentPassword === undefined && !await this.hasVerifiedRecoverySession()) {
      throw new Error('A verified recovery session is required.');
    }
    if (currentPassword !== undefined) {
      const email = session.user.email;
      if (!email || !currentPassword) throw new Error('Enter your current password.');
      const verificationClient = this.createTransientAuthClient();
      const { data, error } = await verificationClient.auth.signInWithPassword({ email, password: currentPassword });
      if (data.session) await verificationClient.auth.signOut({ scope: 'local' });
      if (error || data.user?.id !== session.user.id) {
        throw new Error('The current password could not be verified.');
      }
    }
    const { error } = await this.supabase.auth.updateUser({ password: nextPassword, current_password: currentPassword });
    if (error) throw error;
  }

  async recoverPassword(email: string, code: string, nextPassword: string): Promise<void> {
    const client = this.createTransientAuthClient();
    const { data, error } = await client.auth.verifyOtp({ token_hash: code, type: 'recovery' });
    if (error || !data.session) throw new Error('The recovery code is invalid, expired, or already used.');

    try {
      if (normalizeAccessEmail(data.user?.email || '') !== email) {
        throw new Error('The recovery code is invalid, expired, or already used.');
      }
      if (data.user?.app_metadata?.['must_change_password'] === true) {
        await this.completeForcedChange(data.session.access_token, nextPassword);
      } else {
        const result = await client.auth.updateUser({ password: nextPassword });
        if (result.error) throw result.error;
      }
    } finally {
      await client.auth.signOut({ scope: 'local' });
    }
  }

  private createTransientAuthClient() {
    return createClient(this.config.api.supabaseUrl!, this.config.api.supabaseAnonKey!, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
  }

  private async completeForcedChange(accessToken: string, password: string) {
    const response = await fetch('/api/auth/password-change-complete', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(payload.error || 'Password could not be changed.');
    }
  }

  async updateDisplayName(displayName: string): Promise<void> {
    const normalized = displayName.trim();
    if (normalized.length < 2 || normalized.length > 80) {
      throw new Error('Display name must be between 2 and 80 characters.');
    }

    const { data, error: userError } = await this.supabase.auth.getUser();
    if (userError || !data.user) throw new Error('Your session could not be verified. Sign in again and try again.');

    const { error } = await this.supabase
      .from('profiles')
      .update({ display_name: normalized })
      .eq('id', data.user.id);
    if (error) throw error;
  }

  async logout(): Promise<void> {
    void this.recordAuthEvent('logout').catch(() => undefined);
    await this.supabase.auth.signOut();
  }

  private userSafeMessage(status?: number) {
    if (status === 400) return 'The sign-in details could not be accepted. Check your email and password and try again.';
    if (status === 401) return 'The email or password is not correct. Check both fields and try again.';
    if (status === 403) return 'This account is not allowed to enter this workspace. Contact your administrator.';
    if (status === 408) return 'The sign-in request took too long. Check your connection and try again.';
    if (status === 429) return 'There have been too many attempts. Wait a moment and try again.';
    if (status && status >= 500) return 'The sign-in service is temporarily unavailable. Try again shortly.';
    return 'We could not complete sign in. Check your connection and try again.';
  }

  subscribeToSession(listener: (session: AuthSession | null) => void): () => void {
    this.listeners.add(listener);
    this.ensureAuthSubscription();
    return () => this.listeners.delete(listener);
  }

  private async buildSession(userId: string, fallbackEmail: string, session: Session): Promise<AuthSession | null> {
    const accessEmail = normalizeAccessEmail(fallbackEmail);
    if (!isAllowedAccessEmail(accessEmail)) {
      await this.supabase.auth.signOut();
      return null;
    }
    const { data: profile, error } = await this.supabase
      .from('profiles')
      .select('id, display_name, role, is_active, organization_id')
      .eq('id', userId)
      .maybeSingle<ProfileRow>();

    if (error || !profile?.role || !profile.is_active || !profile.organization_id) {
      await this.supabase.auth.signOut();
      return null;
    }

    const { data: siteAccess, error: siteAccessError } = await this.supabase
      .from('profile_site_access')
      .select('site_id')
      .eq('profile_id', userId);

    if (siteAccessError) {
      await this.supabase.auth.signOut();
      return null;
    }

    return {
      userId,
      username: accessEmail,
      role: profile.role,
      displayName: profile.display_name || fallbackEmail || 'Unknown User',
      organizationId: profile.organization_id,
      permittedSiteIds: (siteAccess as SiteAccessRow[] | null)?.map((entry) => entry.site_id) || [],
      issuedAt: session.user.last_sign_in_at || session.user.created_at,
      // Keep Supabase's refreshable token deadline here. The application-level
      // inactivity deadline is tracked separately by AuthService; basing it on
      // last_sign_in_at makes a refreshed session look expired after 150 minutes.
      expiresAt: upstreamSessionExpiry(session.expires_at ? new Date(session.expires_at * 1000).toISOString() : undefined),
      mustChangePassword: session.user.app_metadata?.['must_change_password'] === true,
    };
  }

  private ensureAuthSubscription() {
    if (this.authSubscriptionStarted) return;
    this.authSubscriptionStarted = true;
    this.supabase.auth.onAuthStateChange((event, session) => void this.handleAuthStateChange(event, session));
  }

  private async handleAuthStateChange(event: AuthChangeEvent, session: Session | null) {
    if (event === 'SIGNED_OUT' || !session?.user) {
      this.emit(null);
      return;
    }
    if (event !== 'TOKEN_REFRESHED' && event !== 'USER_UPDATED') return;
    const authSession = await this.buildSession(session.user.id, session.user.email ?? '', session);
    this.emit(authSession);
  }

  private async recordAuthEvent(eventType: 'login' | 'logout') {
    const { data } = await this.supabase.auth.getUser();
    if (!data.user) return;
    const { error } = await this.supabase.from('auth_activity_events').insert({
      actor_id: data.user.id,
      target_profile_id: data.user.id,
      event_type: eventType,
      details: {},
    });
    if (error) throw error;
  }

  private emit(session: AuthSession | null) {
    for (const listener of this.listeners) listener(session);
  }
}
