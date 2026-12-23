// @vitest-environment jsdom
/**
 * The register's filters at work (components/labs/LabRegister.tsx), rendered in a DOM: the rows and
 * the count follow the term and the words at once, the address keeps the choice without a page load
 * or a new history entry, an address someone opens or a link that clears it is followed, and neither
 * a router that reports late nor a browser that refuses the change loses what was typed.
 */
import { act, createElement as h, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import LabRegister from '../components/labs/LabRegister';
import { fold } from '../lib/labFilter';

/** The router's own idea of the query, which a test lets it learn when it chooses. */
const router = vi.hoisted(() => ({ query: '', listeners: new Set<() => void>() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        (listener) => {
          router.listeners.add(listener);
          return () => router.listeners.delete(listener);
        },
        () => router.query,
        () => '',
      ),
    ),
}));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return { default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement('a', { href, ...rest }, children) };
});

const row = (code: string, term: string, words: string) => ({ href: `/projects/${code}`, code, title: `Title ${code}`, term, line: '', evidence: '', words: fold(words) });
const GROUPS = [
  { domain: 'First group', rows: [row('a', 'Spring 2025', 'beam column'), row('b', 'Fall 2024', 'beam')] },
  { domain: 'Second group', rows: [row('c', 'Fall 2024', 'column')] },
];
const PROPS = {
  groups: GROUPS,
  terms: {
    label: 'Terms',
    all: { label: 'All', count: 3 },
    options: [{ key: 'spring-2025', label: 'Spring 2025', count: 1 }, { key: 'fall-2024', label: 'Fall 2024', count: 2 }],
    results: [0, 1, 2, 3].map((n) => `${n} of 3`),
  },
  words: { text: 'Words', none: 'Nothing matches', clear: 'Clear', columns: { code: 'Code', course: 'Course', term: 'Term', evidence: 'Evidence' } },
};

let root: Root;
let frame: HTMLElement;

const field = () => frame.querySelector('input')!;
const codes = () => [...frame.querySelectorAll('.lb-row__code')].map((el) => el.textContent);
const groups = () => [...frame.querySelectorAll('h2')].map((el) => el.textContent);
const count = () => frame.querySelector('.ar-filter__count')!.textContent;
const pressed = () => frame.querySelector('[aria-pressed="true"]')!.textContent;
const button = (name: string) => [...frame.querySelectorAll('button')].find((el) => el.textContent!.startsWith(name))!;

/** The router learns the address, as Next's does a moment after it changes. */
const report = () =>
  act(async () => {
    router.query = window.location.search.slice(1);
    for (const listener of router.listeners) listener();
  });
/** Someone opens an address on the page: a link, or the Back button. */
const go = async (address: string) => {
  window.history.pushState(null, '', address);
  await report();
};
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
const press = (name: string) => act(async () => button(name).click());

async function mount(address = '/labs') {
  window.history.replaceState(null, '', address);
  router.query = window.location.search.slice(1);
  await act(async () => root.render(h(LabRegister, PROPS)));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  frame = document.body.appendChild(document.createElement('div'));
  root = createRoot(frame);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root.unmount());
  frame.remove();
});

describe('the register', () => {
  it('shows every row when the address asks for nothing', async () => {
    await mount();
    expect(codes()).toEqual(['a', 'b', 'c']);
    expect([count(), pressed(), field().value]).toEqual(['3 of 3', 'All3', '']);
  });

  it('narrows by a term and by words, together, and writes the choice in the address with no new history entry', async () => {
    await mount('/labs#top');
    const entries = window.history.length;
    await press('Fall 2024');
    expect([codes(), count(), pressed()]).toEqual([['b', 'c'], '2 of 3', 'Fall 20242']);
    await type('column');
    expect([codes(), groups(), count()]).toEqual([['c'], ['Second group'], '1 of 3']);
    expect(window.location.href).toMatch(/\/labs\?term=fall-2024&q=column#top$/);
    expect(window.history.length).toBe(entries);
    await press('All');
    expect(codes()).toEqual(['a', 'c']);
    expect(window.location.search).toBe('?q=column');
  });

  it('opens filtered from a shared address, and ignores a term it does not have', async () => {
    await mount('/labs?term=fall-2024&q=beam');
    expect([codes(), pressed(), field().value]).toEqual([['b'], 'Fall 20242', 'beam']);
    await go('/labs?term=fall-1999');
    expect([codes(), pressed(), field().value]).toEqual([['a', 'b', 'c'], 'All3', '']);
  });

  it('follows a link or the Back button that changes the address while the page stays', async () => {
    await mount('/labs?q=beam');
    await go('/labs');
    expect([codes(), field().value]).toEqual([['a', 'b', 'c'], '']);
    await go('/labs?q=column');
    expect([codes(), field().value]).toEqual([['a', 'c'], 'column']);
  });

  it('keeps every letter when the router reports an older address late', async () => {
    await mount();
    await type('b');
    await type('be');
    // The report of "b" arrives only now, as a transition can: the router says "b", the address "be".
    await act(async () => {
      router.query = 'q=b';
      for (const listener of router.listeners) listener();
    });
    expect(field().value).toBe('be');
    await report();
    expect(field().value).toBe('be');
  });

  it('says so when nothing matches, and clears both filters with focus on the field', async () => {
    await mount('/labs?term=spring-2025');
    await type('nothing here');
    expect(codes()).toEqual([]);
    expect(frame.textContent).toContain('Nothing matches');
    expect(count()).toBe('0 of 3');
    await press('Clear');
    expect(codes()).toEqual(['a', 'b', 'c']);
    expect(document.activeElement).toBe(field());
    expect(window.location.search).toBe('');
  });

  it('goes on filtering when the browser refuses to change the address', async () => {
    await mount();
    const refused = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {
      throw new DOMException('Too many calls', 'SecurityError');
    });
    await type('beam');
    expect(refused).toHaveBeenCalled();
    expect(codes()).toEqual(['a', 'b']);
    refused.mockRestore();
    await press('Fall 2024');
    expect(window.location.search).toBe('?term=fall-2024&q=beam');
  });
});
