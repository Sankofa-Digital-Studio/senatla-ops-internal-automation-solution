import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { RUNTIME_CONFIG } from '../../core/config/runtime-config';
import { injectSupabaseClient } from '../../core/gateways/supabase.client';
import { AuthService } from '../../core/services/auth.service';

interface ManagedSite {
  id: string;
  name: string;
  location: string;
  manager_profile_id: string | null;
  is_active: boolean;
}

interface SiteDraft {
  id: string;
  name: string;
  location: string;
  existing: boolean;
}

type SiteAction = 'create' | 'update' | 'archive';

@Component({
  selector: 'app-manage-sites',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './manage-sites.component.html',
})
export class ManageSitesComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly client = inject(RUNTIME_CONFIG).api.mode === 'supabase' ? injectSupabaseClient() : null;
  readonly sites = signal<ManagedSite[]>([]);
  readonly activeSites = computed(() => this.sites().filter(site => site.is_active));
  readonly archivedSites = computed(() => this.sites().filter(site => !site.is_active));
  readonly draft = signal<SiteDraft | null>(null);
  readonly archiveTarget = signal<ManagedSite | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly available = this.client !== null;

  ngOnInit() {
    if (this.available) void this.load();
  }

  canOfferArchive(site: ManagedSite) {
    return site.manager_profile_id === this.auth.currentSession()?.userId;
  }

  start(site?: ManagedSite) {
    this.error.set('');
    this.notice.set('');
    this.archiveTarget.set(null);
    this.draft.set(site ? { id: site.id, name: site.name, location: site.location, existing: true }
      : { id: crypto.randomUUID(), name: '', location: '', existing: false });
  }

  confirmArchive(site: ManagedSite) {
    this.draft.set(null);
    this.error.set('');
    this.notice.set('');
    this.archiveTarget.set(site);
  }

  save() {
    const draft = this.draft();
    if (!draft) return;
    return this.mutate(draft.existing ? 'update' : 'create', draft.id, draft.name, draft.location);
  }

  async archive(): Promise<void> {
    const target = this.archiveTarget();
    if (target) await this.mutate('archive', target.id, '', '');
  }

  async load() {
    if (this.busy()) return;
    this.error.set('');
    this.busy.set(true);
    try {
      await this.readSites();
    } catch {
      this.error.set('Could not load your assigned sites. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  private async readSites() {
    const session = this.auth.currentSession();
    if (!this.client || !session?.organizationId) throw new Error('Sign in to view your sites.');
    const { data, error } = await this.client.from('sites')
      .select('id, name, location, manager_profile_id, is_active')
      .eq('organization_id', session.organizationId).order('name');
    if (error) throw error;
    this.sites.set(data);
  }

  private async mutate(action: SiteAction, id: string, name: string, location: string) {
    if (!this.client || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const { data, error } = await this.client.rpc('manage_assigned_site', {
        p_action: action, p_site_id: id, p_name: name.trim(), p_location: location.trim(),
      });
      if (error || data !== id) {
        this.error.set(error && ['42501', '22023', '55000'].includes(error.code) ? error.message
          : 'Could not confirm the site change. Try again.');
        return;
      }
      this.draft.set(null);
      this.archiveTarget.set(null);
      this.notice.set(action === 'archive' ? 'Site archived. Its history is retained.' : 'Site saved.');
      const refreshed = await Promise.allSettled([
        this.readSites(),
        action === 'create' ? this.auth.refreshSiteAssignments() : Promise.resolve(),
      ]);
      if (refreshed.some(result => result.status === 'rejected')) {
        this.error.set('The site change was saved. Refresh to see the latest list or sign in again if the site is missing from your shift.');
      }
    } catch {
      this.error.set('Could not confirm the site change. Try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
