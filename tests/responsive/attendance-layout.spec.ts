import { createClient } from '@supabase/supabase-js';
import { expect, Locator, Page, test } from 'playwright/test';
import { OFFICE_WORKSPACE_QUERIES } from '../../src/app/core/workspace/office-workspace-loader';
import { RESPONSIVE_TEST_ACCOUNTS, RESPONSIVE_TEST_PASSWORD } from './accounts';

const credentials = {
  office: { email: RESPONSIVE_TEST_ACCOUNTS.office.email, password: RESPONSIVE_TEST_PASSWORD },
  site: { email: RESPONSIVE_TEST_ACCOUNTS.site.email, password: RESPONSIVE_TEST_PASSWORD },
  director: { email: RESPONSIVE_TEST_ACCOUNTS.director.email, password: RESPONSIVE_TEST_PASSWORD },
};

test('Office startup hydrates through one workspace snapshot request', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Request contract is viewport independent.');
  const snapshots: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/rest/v1/rpc/office_workspace_snapshot_v2')) snapshots.push(request.url());
  });
  await seedAuthenticatedPage(page, 'office');
  await expect(page.getByRole('heading', { name: 'Control Centre' })).toBeVisible({ timeout: 120000 });
  expect(snapshots).toHaveLength(1);
  await expect(page.getByText('Workspace data is unavailable.')).toHaveCount(0);
});

test('Office Admin attendance queue renders without responsive regressions', async ({ page }, testInfo) => {
  await seedAuthenticatedPage(page, 'office');
  const recovery = page.getByRole('button', { name: 'Recovery' });
  await expect(recovery).toBeVisible({ timeout: 120000 });
  await recovery.click();
  await expect(page.getByRole('heading', { name: 'Attendance delivery queue' })).toBeVisible();
  const visibleQueue = page.locator('.delivery-table:visible, .delivery-cards:visible');
  await expect(visibleQueue.getByText('Responsive Test Site').first()).toBeVisible();
  await expect(visibleQueue.getByText('pending', { exact: true }).first()).toBeVisible();
  await expect(visibleQueue.getByText('retryable', { exact: true }).first()).toBeVisible();
  await expect(visibleQueue.getByText('rejected', { exact: true }).first()).toBeVisible();
  await expect(visibleQueue.getByText('accepted', { exact: true }).first()).toBeVisible();
  await assertResponsiveSurface(page);

  const wide = testInfo.project.use.viewport!.width >= 1024;
  if (wide) {
    await expect(page.locator('.delivery-table')).toBeVisible();
    await expect(page.locator('.delivery-cards')).toBeHidden();
  } else {
    await expect(page.locator('.delivery-table')).toBeHidden();
    await expect(page.locator('.delivery-cards')).toBeVisible();
  }
  await page.screenshot({ path: `output/playwright/${testInfo.project.name}-office-attendance.png`, fullPage: true });
});

test('Site Manager delivery status renders without exposing other sites', async ({ page }, testInfo) => {
  await seedAuthenticatedPage(page, 'site');
  await expect(page.getByRole('heading', { name: 'Timesheet Register' })).toBeVisible();
  await expect(page.getByText('Current site')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Current authorized site' })).toHaveValue('Responsive Test Site');
  await expect(page.getByText('Attendance delivery')).toBeVisible();
  await expect(page.getByText('accepted').first()).toBeVisible();
  await expect(page.getByText('Forbidden Test Site')).toHaveCount(0);
  const summary = page.getByRole('group', { name: 'Crew attendance summary' });
  const cards = summary.locator('app-erp-stat-card');
  await expect(cards).toHaveCount(4);
  const positions = await cards.evaluateAll((nodes) => nodes.map((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x, y, width, height };
  }));
  if (testInfo.project.name.startsWith('mobile')) {
    for (const [index, card] of positions.entries()) {
      expect(card.x).toBe(positions[0].x);
      expect(card.width).toBe(positions[0].width);
      expect(card.height).toBeLessThan(96);
      if (index) expect(card.y).toBeGreaterThan(positions[index - 1].y);
    }
  } else {
    expect(positions[1].x).toBeGreaterThan(positions[0].x);
    expect(positions[1].y).toBe(positions[0].y);
  }
  await assertResponsiveSurface(page);
  await page.screenshot({ path: `output/playwright/${testInfo.project.name}-site-attendance.png`, fullPage: true });
});

test('Director review is actual-only, keyboard reachable, and uses document scrolling', async ({ page }, testInfo) => {
  await seedAuthenticatedPage(page, 'director');
  await expect(page.getByRole('heading', { name: 'Director operations review' })).toBeVisible({ timeout: 120000 });
  await expect(page.getByRole('heading', { name: 'Director review queue' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Period and actuals' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recognized operating costs' })).toBeVisible();
  await expect(page.getByText('Margin Target')).toHaveCount(0);
  await expect(page.getByText('Time Saved')).toHaveCount(0);

  const day = page.getByRole('button', { name: 'day' });
  await day.focus();
  await expect(day).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'month' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'year' })).toBeFocused();

  const nestedVerticalScrollers = await page.locator('body *').evaluateAll((nodes) => nodes.filter((node) => {
    const element = node as HTMLElement;
    const overflowY = getComputedStyle(element).overflowY;
    return (overflowY === 'auto' || overflowY === 'scroll') && element.scrollHeight > element.clientHeight + 1;
  }).map((node) => (node as HTMLElement).className).slice(0, 10));
  expect(nestedVerticalScrollers, `Unexpected nested vertical scrollers: ${nestedVerticalScrollers.join(', ')}`).toEqual([]);
  await assertResponsiveSurface(page);
  await page.screenshot({ path: `output/playwright/${testInfo.project.name}-director-review.png`, fullPage: true });
});

test('Director can page to an older pending approval without horizontal scrolling', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'Focused mobile queue coverage at 360px and 390px.');
  const pending = (id: string, name: string) => ({
    id, request_type: 'asset_disposal', status: 'pending', payload: {},
    requested_by: 'fixture-office', requested_by_name: name, created_at: '2026-11-30T12:00:00Z',
  });
  await page.route('**/rest/v1/rpc/office_workspace_snapshot_v2', (route) => route.fulfill({
    json: {
      collections: Object.fromEntries(OFFICE_WORKSPACE_QUERIES.map(({ table }) => [table, []])),
      completeness: Object.fromEntries(OFFICE_WORKSPACE_QUERIES.map(({ table }) =>
        [table, table === 'approval_requests' ? 'on-demand' : table === 'assets' ? 'truncated' : 'complete'])),
      pendingApprovals: { rows: [pending('new', 'Newer request')], count: 2, nextCursor: 'fixture-cursor' },
    },
  }));
  let reads = 0;
  await page.route('**/rest/v1/rpc/workspace_pending_approvals_v1', (route) => {
    expect(route.request().postDataJSON().p_cursor).toBe('fixture-cursor');
    if (++reads === 1) return route.fulfill({ status: 503, json: { code: '57014', message: 'Fixture timeout' } });
    return route.fulfill({ json: { rows: [pending('old', 'Older request')], count: 2, nextCursor: null } });
  });
  const historyRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/rest/v1/approval_requests')) historyRequests.push(request.url());
  });

  await seedAuthenticatedPage(page, 'director', true);
  await page.getByRole('tab', { name: 'Review Queue' }).click();
  await expect(page.getByText('Partial collections: assets.')).toBeVisible();
  await expect(page.getByText('1 of 2 pending approvals loaded.')).toBeVisible();
  await page.getByRole('button', { name: 'Load older pending approvals' }).click();
  await expect(page.getByText('1 of 2 pending approvals loaded (last loaded count).')).toBeVisible();
  await page.getByRole('button', { name: 'Retry pending approvals' }).click();
  await expect(page.getByText('2 of 2 pending approvals loaded.')).toBeVisible();
  const queue = page.getByTestId('director-decision-queue-items');
  const newer = queue.locator('article').filter({ hasText: 'Newer request' });
  const older = queue.locator('article').filter({ hasText: 'Older request' });
  await older.getByRole('button', { name: 'Reject' }).scrollIntoViewIfNeeded();
  await expect(older.getByRole('button', { name: 'Reject' })).toBeEnabled();
  const newerBox = (await newer.boundingBox())!;
  const olderBox = (await older.boundingBox())!;
  expect(olderBox.x).toBe(newerBox.x);
  expect(olderBox.y).toBeGreaterThan(newerBox.y);
  await assertResponsiveSurface(page);
  expect(historyRequests).toEqual([]);
});

async function seedAuthenticatedPage(page: Page, role: 'office' | 'site' | 'director', skipDirectorGuide = false) {
  const supabaseUrl = process.env.SENATLA_SUPABASE_URL || 'http://127.0.0.1:54321';
  const supabaseAnonKey = process.env.SENATLA_SUPABASE_ANON_KEY;
  if (!supabaseAnonKey) throw new Error('SENATLA_SUPABASE_ANON_KEY is required for responsive browser fixtures.');

  const storageKey = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
  const client = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({
    email: credentials[role].email,
    password: credentials[role].password,
  });
  if (error || !data.session) {
    throw new Error(error?.message || 'Failed to create a deterministic Supabase browser session.');
  }

  await page.addInitScript(({ key, session, skipDirectorGuide }) => {
    localStorage.setItem(key, JSON.stringify(session));
    if (skipDirectorGuide) {
      localStorage.setItem('senatla_ops_onboarding_preferences_v2', JSON.stringify([session.user.id + ':director']));
    }
  }, { key: storageKey, session: data.session, skipDirectorGuide });

  const path = role === 'office' ? '/office-admin' : role === 'director' ? '/director' : '/site-manager';
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

async function assertResponsiveSurface(page: Page) {
  const dimensions = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
  const primarySurface = page.locator('main, [role="main"], [role="banner"], header').first();
  await expect(primarySurface).toBeVisible();
  const controls = primarySurface.locator('button:visible, a:visible, input:visible, select:visible');
  const controlTargets = await controls.evaluateAll((nodes) => nodes.slice(0, 80).map((node) => {
    const isCheckControl = node.matches('input[type="checkbox"], input[type="radio"]');
    const target = isCheckControl ? node.closest('label') || node : node;
    const { width, height } = target.getBoundingClientRect();
    return { width, height, control: node.outerHTML.slice(0, 160) };
  }));
  for (const target of controlTargets) {
    expect(target.width, `Narrow control target: ${target.control}`).toBeGreaterThanOrEqual(11);
    expect(target.height, `Short control target: ${target.control}`).toBeGreaterThanOrEqual(20);
  }
  const clipped = await page.locator('h1:visible, h2:visible, h3:visible, button:visible, a:visible').evaluateAll((nodes) => nodes
    .filter((node) => node.textContent?.trim())
    .filter((node) => !node.matches('a[href="#main-content"]'))
    .filter((node) => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX !== 'auto')
    .map((node) => node.textContent?.trim()).slice(0, 10));
  expect(clipped, `Clipped labels: ${clipped.join(', ')}`).toEqual([]);
}

async function expectModalFitsViewport(page: Page, heading: Locator) {
  const modal = heading.locator('xpath=ancestor::div[contains(@class,"fixed")][1]');
  await expect(modal).toBeVisible();
  const box = await modal.locator('> div').first().boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height + 1);
}
