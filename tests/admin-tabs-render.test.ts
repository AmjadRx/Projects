/**
 * The site tabs as the admin draws them: every value of content/site.json has its control in the
 * tab lib/admin/locate.ts sends the owner to. What the tabs' edits store is tested in
 * tests/admin-site-tabs.test.ts, whose lists are written by hand; this renders the real tabs, so a
 * field that leaves a tab is missed here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SITE_FILE, type ContentResponse } from '../lib/admin/contract';
import { fieldId, rootKeyOf, SITE_KEY_TAB } from '../lib/admin/locate';
import { formatPath } from '../lib/lint';
import { AdminProvider } from '../components/admin/state/hooks';
import { createAdminStore } from '../components/admin/state/store';
import { SiteTabPanel, type SiteTabId } from '../components/admin/tabs';
import { ConfirmProvider } from '../components/admin/ui';

vi.mock('next/navigation', () => ({ usePathname: () => '/admin', useRouter: () => ({ push: () => {}, prefetch: () => {} }) }));

const ROOT = path.resolve(__dirname, '..');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

/** The seed's site file with a value in the optional fields the owner may leave out. */
function fullSite() {
  const site = read(SITE_FILE);
  site.personal.focusLine ??= 'A focus line';
  site.honors[0].evidence ??= [
    { kind: 'image', src: '/media/site/a.webp', alt: 'A test certificate', caption: 'A test caption' },
    { kind: 'embed', src: 'https://youtu.be/abcdefghijk' },
  ];
  site.log = [...(site.log ?? []), { date: '2026-12', title: 'A test entry', md: 'Test words.', project: 'raven' }];
  return site;
}

/**
 * The field path of each control a value needs: its own path, or, for what lies inside a media
 * reference, the reference's, since the media field edits it whole.
 */
function controlPaths(value: unknown, at: PropertyKey[] = []): string[] {
  if (Array.isArray(value)) return value.flatMap((item, i) => controlPaths(item, [...at, i]));
  if (value === null || typeof value !== 'object' || 'src' in value) return [formatPath(at)];
  return Object.entries(value).flatMap(([key, item]) => controlPaths(item, [...at, key]));
}

function drawnIds(tab: SiteTabId): Set<string> {
  const store = createAdminStore();
  const projects = fs.readdirSync(path.join(ROOT, 'content/projects')).map((name) => `content/projects/${name}`);
  const content: ContentResponse = {
    ok: true,
    source: 'disk',
    ref: null,
    head: null,
    liveHead: null,
    draftExists: false,
    draftAhead: 0,
    liveBranch: null,
    draftBranch: null,
    site: { file: SITE_FILE, data: fullSite() },
    projects: projects.map((file) => ({ file, data: read(file) })),
    findings: [],
    preview: null,
  };
  store.load(content);
  const html = renderToStaticMarkup(h(AdminProvider, { store, children: h(ConfirmProvider, null, h(SiteTabPanel, { tab })) }));
  return new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
}

describe('the site tabs as drawn', () => {
  it('have a control for every value of content/site.json, each in its own tab', () => {
    const wanted = controlPaths(fullSite()).filter((at) => at !== 'schemaVersion');
    const ids = new Map<string, Set<string>>();
    const missing = wanted.filter((at) => {
      const tab = SITE_KEY_TAB[rootKeyOf(at)] as SiteTabId;
      if (!ids.has(tab)) ids.set(tab, drawnIds(tab));
      return !ids.get(tab)!.has(fieldId(SITE_FILE, at));
    });
    expect(missing).toEqual([]);
  });
});
