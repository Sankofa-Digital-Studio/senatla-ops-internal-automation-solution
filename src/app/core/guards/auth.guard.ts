import { inject } from '@angular/core';
import { CanActivateFn, CanMatchFn, Route, Router, UrlSegment, UrlTree } from '@angular/router';
import { AppRole } from '../models/app.models';
import { UatFeedbackService } from '../uat/uat-feedback.service';
import { currentUatRole } from '../uat/uat-feedback';
import { AuthService } from '../services/auth.service';

type RoleRequirement = AppRole | AppRole[] | undefined;

function sanitizeRequestedUrl(url: string) {
  if (!url || !url.startsWith('/')) return '/';
  if (url.startsWith('//') || url.startsWith('/login')) return '/';
  return url;
}

function loginRole(requirement: RoleRequirement): AppRole | undefined {
  return Array.isArray(requirement) ? undefined : requirement;
}

function getLoginTree(router: Router, expectedRole: RoleRequirement, requestedUrl: string, preferredLoginRole?: AppRole): UrlTree {
  const role = preferredLoginRole ?? loginRole(expectedRole);
  return router.createUrlTree(role ? ['/login', role] : ['/login'], {
    queryParams: { redirect: sanitizeRequestedUrl(requestedUrl) },
  });
}

function roleAllowed(actualRole: AppRole | null, requirement: RoleRequirement) {
  if (!actualRole) return false;
  if (!requirement) return true;
  return Array.isArray(requirement) ? requirement.includes(actualRole) : actualRole === requirement;
}

async function hasAccess(expectedRole?: RoleRequirement, requestedUrl: string = '/', preferredLoginRole?: AppRole) {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.ensureReady();

  if (auth.requiresPasswordChange()) {
    return router.createUrlTree(['/login/recovery'], { queryParams: { forced: '1' } });
  }

  if (!auth.canAccess()) {
    return getLoginTree(router, expectedRole, requestedUrl, preferredLoginRole);
  }

  if (auth.isDeveloper() && expectedRole) {
    const targetRole = Array.isArray(expectedRole) ? expectedRole[0] : expectedRole;
    if (targetRole && auth.role() !== targetRole) {
      auth.switchWorkspace(targetRole);
    }
    return true;
  }

  if (!roleAllowed(auth.role(), expectedRole)) {
    void auth.logout();
    return getLoginTree(router, expectedRole, requestedUrl, preferredLoginRole);
  }

  return true;
}

async function hasAdminWorkspaceAccess(requestedUrl: string) {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.ensureReady();
  if (auth.requiresPasswordChange()) return router.createUrlTree(['/login/recovery'], { queryParams: { forced: '1' } });
  if (!auth.canAccess()) return getLoginTree(router, ['office', 'director'], requestedUrl);
  if (auth.role() === 'office' || auth.isDeveloperDirector()) return true;
  if (auth.role() === 'director') return router.createUrlTree(['/office-admin/review']);
  void auth.logout();
  return getLoginTree(router, 'office', requestedUrl);
}

export function roleCanMatch(expectedRole?: RoleRequirement, preferredLoginRole?: AppRole): CanMatchFn {
  return async (_route: Route, segments: UrlSegment[]) => {
    const requestedUrl = '/' + segments.map((segment) => segment.path).join('/');
    return await hasAccess(expectedRole, requestedUrl, preferredLoginRole);
  };
}

export function roleCanActivate(expectedRole?: RoleRequirement, preferredLoginRole?: AppRole): CanActivateFn {
  return async (_route, state) => await hasAccess(expectedRole, state.url || '/', preferredLoginRole);
}

export function adminWorkspaceCanMatch(): CanMatchFn {
  return async (_route, segments) => await hasAdminWorkspaceAccess('/' + segments.map((segment) => segment.path).join('/'));
}

export function adminWorkspaceCanActivate(): CanActivateFn {
  return async (_route, state) => await hasAdminWorkspaceAccess(state.url || '/office-admin');
}

export const uatFeedbackCanActivate: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const feedback = inject(UatFeedbackService);
  await auth.ensureReady();
  if (auth.requiresPasswordChange()) return router.createUrlTree(['/login/recovery'], { queryParams: { forced: '1' } });
  const session = auth.currentSession();
  if (!session) return getLoginTree(router, undefined, state.url);
  const allowed = !!currentUatRole(session) && await feedback.canSubmit().catch(() => false);
  return allowed || router.createUrlTree([session.role === 'director' ? '/director' : session.role === 'office' ? '/office-admin' : '/site-manager']);
};
