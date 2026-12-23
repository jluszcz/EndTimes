import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MovieEndTimeCalculator } from '../../public/script.js';
import indexHtml from '../../public/index.html?raw';

const RESULTS = [
  { id: 1, title: 'Avatar', release_date: '2009-12-16', popularity: 27 },
  { id: 2, title: 'Avatar', release_date: '2011-04-30', popularity: 1 },
  { id: 3, title: 'Avatar 4', release_date: '2099-12-19', popularity: 3 },
];
const RUNTIMES = { 1: 162, 2: 93, 3: 0 };

const el = (id) => document.getElementById(id);
const params = () => new URLSearchParams(window.location.search);
const shownTitle = () => el('movie-name').textContent;
const isShown = (id) => el(id).style.display !== 'none';

let results;
let delays;

function open(search = '') {
  window.history.replaceState({}, '', `/${search}`);
  document.body.innerHTML = indexHtml.match(/<body>([\s\S]*)<script type="module"/)[1];
  new MovieEndTimeCalculator();
}

async function search(title, time = '12:00') {
  el('movie-title').value = title;
  el('start-time').value = time;
  el('buffer-time').value = '20';
  el('calculate-btn').click();
  await vi.waitFor(() => expect(isShown('loading')).toBe(false));
}

function choose(index) {
  el('match-select').selectedIndex = index;
  el('match-select').dispatchEvent(new Event('change'));
}

beforeEach(() => {
  results = RESULTS;
  delays = {};
  vi.stubGlobal('fetch', async (url) => {
    if (url.startsWith('/api/search')) return Response.json({ results });
    const id = Number(url.split('/').pop());
    await delays[id];
    const movie = RESULTS.find((result) => result.id === id);
    return Response.json({ ...movie, runtime: RUNTIMES[id] });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('switching between matches', () => {
  it('offers every match, with the default selected', async () => {
    open();
    await search('avatar');

    expect([...el('match-select').options].map((option) => option.textContent)).toEqual([
      'Avatar (2009)',
      'Avatar (2011)',
      'Avatar 4 (2099)',
    ]);
    expect(el('match-select').selectedIndex).toBe(0);
    expect(el('match-picker').hidden).toBe(false);
    expect(params().has('id')).toBe(false);
  });

  it('offers nothing when there is only one match', async () => {
    results = [RESULTS[0]];
    open();
    await search('avatar');

    expect(el('match-picker').hidden).toBe(true);
  });

  it('recalculates the times and records the choice in the URL', async () => {
    open();
    await search('avatar');
    choose(1);
    await vi.waitFor(() => expect(shownTitle()).toBe('Avatar (2011) • 93 min'));

    // 12:00 + 20 minutes of trailers + 93
    expect(el('est-end-time').textContent).toMatch(/1:53/);
    expect(params().get('id')).toBe('2');

    choose(0);
    await vi.waitFor(() => expect(shownTitle()).toBe('Avatar (2009) • 162 min'));
    expect(params().has('id')).toBe(false);
  });

  it('keeps the other matches on offer when the chosen one has no runtime', async () => {
    open();
    await search('avatar 4');

    expect(isShown('error')).toBe(true);
    expect(isShown('results')).toBe(false);
    expect(el('match-picker').hidden).toBe(false);

    choose(1);
    await vi.waitFor(() => expect(isShown('results')).toBe(true));
    expect(isShown('error')).toBe(false);
  });

  it('keeps the choice when the same title is searched with a new time', async () => {
    open();
    await search('avatar');
    choose(1);
    await search('avatar', '18:00');

    expect(shownTitle()).toBe('Avatar (2011) • 93 min');
    expect(el('match-select').selectedIndex).toBe(1);
  });

  it('drops the choice when a different title is searched', async () => {
    open('?movie=avatar&id=2');
    await search('Avatar 4');

    expect(el('match-select').selectedIndex).toBe(0);
    expect(params().has('id')).toBe(false);
  });

  it('restores the choice from a shared link', async () => {
    open('?movie=avatar&time=12:00&buffer=20&id=2&auto=true');
    await vi.waitFor(() => expect(shownTitle()).toBe('Avatar (2011) • 93 min'));
  });

  it('falls back to the default when the linked id is not among the matches', async () => {
    open('?movie=avatar&time=12:00&id=999&auto=true');
    await vi.waitFor(() => expect(shownTitle()).toBe('Avatar (2009) • 162 min'));
    expect(params().has('id')).toBe(false);
  });

  it('ignores a slow response for a match that is no longer chosen', async () => {
    open();
    await search('avatar');
    let release;
    delays[2] = new Promise((resolve) => (release = resolve));
    choose(1);
    choose(0);
    await vi.waitFor(() => expect(el('results').hasAttribute('aria-busy')).toBe(false));
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(shownTitle()).toBe('Avatar (2009) • 162 min');
  });
});
