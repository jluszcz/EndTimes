// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { initTheme, MovieEndTimeCalculator } from '../../public/script.js';
import indexHtml from '../../public/index.html?raw';

function renderShell() {
  document.documentElement.removeAttribute('data-theme');
  document.body.innerHTML = `
    <button id="theme-btn" title="Toggle theme"></button>
    <input id="movie-title" />
    <input id="start-time" />
    <select id="buffer-time"><option value="15">15</option></select>
    <button id="calculate-btn"></button>
    <div id="match-picker"><select id="match-select"></select></div>
    <div id="loading" class="hidden"></div>
    <div id="error" class="hidden"></div>
    <div id="results" class="hidden">
      <div id="movie-title-result"></div>
      <div id="movie-meta"></div>
      <div id="est-start-time"></div>
      <div id="est-end-time"></div>
    </div>
  `;
}

function stubStorage(impl) {
  vi.stubGlobal('localStorage', impl);
}

function stubSystemDark(matches) {
  vi.stubGlobal('matchMedia', () => ({
    matches,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

// Runs the real anti-FOUC script from index.html, so these tests break if it
// and initTheme() stop agreeing on how the choice is stored.
const headScript = indexHtml.match(/<script>([\s\S]*?)<\/script>/)[1];

function loadPage() {
  new Function(headScript)();
  initTheme();
}

const button = () => document.getElementById('theme-btn');

beforeEach(() => {
  renderShell();
  stubSystemDark(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('theme', () => {
  it('applies the stored theme', () => {
    stubStorage({ getItem: () => 'dark', setItem: () => {} });

    loadPage();

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(button().getAttribute('aria-label')).toBe('Switch to light mode');
  });

  it('ignores an unrecognised stored value', () => {
    stubStorage({ getItem: () => 'purple', setItem: () => {} });

    loadPage();

    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it('leaves the system preference in charge when nothing is stored', () => {
    stubStorage({ getItem: () => null, setItem: () => {} });
    stubSystemDark(true);

    loadPage();

    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(button().getAttribute('aria-label')).toBe('Switch to light mode');
  });

  it('toggles, persists, and restores the choice on reload', () => {
    const written = {};
    stubStorage({
      getItem: (key) => written[key] ?? null,
      setItem: (key, value) => {
        written[key] = value;
      },
    });

    loadPage();
    button().click();

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(written.theme).toBe('dark');

    renderShell();
    loadPage();

    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('survives storage that throws on read', () => {
    // Safari private mode raises SecurityError on any storage access.
    stubStorage({
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {},
    });

    expect(() => loadPage()).not.toThrow();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it('survives storage that throws on write', () => {
    stubStorage({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    });

    loadPage();

    expect(() => button().click()).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('gives the toggle an accessible name', () => {
    stubStorage({ getItem: () => null, setItem: () => {} });

    loadPage();

    // The button's only content is an aria-hidden SVG, so without a label a
    // screen reader announces nothing.
    expect(button().getAttribute('aria-label')).toBeTruthy();
  });
});

describe('app bootstrap', () => {
  it('builds the calculator even when the theme system fails', () => {
    // A storage exception must not stop the app being constructed — that was
    // the whole page going inert in Safari private mode.
    stubStorage({
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {},
    });

    initTheme();
    expect(() => new MovieEndTimeCalculator()).not.toThrow();
  });
});
