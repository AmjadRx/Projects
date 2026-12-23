// @vitest-environment jsdom
/**
 * The save bar covers the bottom of the window (components/admin/shell/SaveBar.tsx), so the page
 * keeps that much room there, whatever the bar's height: a field that takes the focus scrolls clear
 * of the bar and its focus ring shows (WCAG 2.2, 2.4.11).
 */
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { SaveBar } from '../components/admin/shell/SaveBar';
import { IDLE_DEPLOY } from '../components/admin/shell/deploy';
import { AdminProvider } from '../components/admin/state/hooks';

const observers = new Set<{ target: Element | null; changed: () => void }>();

class FakeResizeObserver {
  private readonly entry: { target: Element | null; changed: () => void };
  constructor(changed: () => void) {
    this.entry = { target: null, changed };
  }
  observe(target: Element): void {
    this.entry.target = target;
    observers.add(this.entry);
  }
  disconnect(): void {
    observers.delete(this.entry);
  }
}

afterEach(() => vi.unstubAllGlobals());

it('keeps room for the bar at the bottom of the page, as the bar grows and shrinks, and only while it is there', async () => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const none = () => undefined;
  root.render(
    h(AdminProvider, {
      children: h(SaveBar, { deploy: IDLE_DEPLOY, sessionEnded: false, onSave: none, onPublish: none, onDiscard: none, onSignIn: none, onReload: none }),
    }),
  );
  await vi.waitFor(() => expect(observers.size).toBe(1));
  const [bar] = observers;
  expect(bar.target).toBe(container.querySelector('.adm-savebar'));

  const room = () => parseFloat(document.documentElement.style.scrollPaddingBottom);
  for (const height of [64, 263, 64]) {
    Object.defineProperty(bar.target, 'offsetHeight', { configurable: true, value: height });
    bar.changed();
    expect(room()).toBeGreaterThan(height);
    expect(room()).toBeLessThan(height + 24);
  }
  root.unmount();
  await vi.waitFor(() => expect(observers.size).toBe(0));
  expect(document.documentElement.style.scrollPaddingBottom).toBe('');
  container.remove();
});
