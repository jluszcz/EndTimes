import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MovieEndTimeCalculator, labelMatches } from '../../public/script.js';
import indexHtml from '../../public/index.html?raw';

const RESULTS = [
  { id: 1, title: 'Avatar', release_date: '2009-12-16', popularity: 27 },
  { id: 2, title: 'Avatar', release_date: '2011-04-30', popularity: 1 },
  { id: 3, title: 'Avatar 4', release_date: '2099-12-19', popularity: 3 },
];
const RUNTIMES = { 1: 162, 2: 93, 3: 0, 4: 60 };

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
    const movie = results.find((result) => result.id === id);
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
    expect(el('error-message').textContent).toBe(
      'Runtime information not available for Avatar 4 (2099)',
    );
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

describe('telling apart matches with the same title and year', () => {
  const film = (id, fields) => ({ id, title: 'Hamlet', release_date: '1964-06-24', ...fields });

  it('adds the opening of the plot, only to the entries that need it', () => {
    expect(
      labelMatches([
        film(1, { overview: 'A prince seeks revenge.' }),
        film(2, {
          overview: 'A stage production filmed at the Lunt-Fontanne Theatre in New York City.',
        }),
        film(3, { release_date: '1996-12-25', overview: 'The full text, uncut.' }),
      ]),
    ).toEqual([
      'Hamlet (1964) – A prince seeks revenge.',
      'Hamlet (1964) – A stage production filmed at the Lunt-Fontanne…',
      'Hamlet (1996)',
    ]);
  });

  it('adds the release date when the plots are missing or open alike', () => {
    const date = (iso) =>
      new Date(iso).toLocaleDateString([], { dateStyle: 'medium', timeZone: 'UTC' });

    expect(
      labelMatches([
        film(1, { overview: '' }),
        film(2, { release_date: '1964-09-23' }),
        film(3, { overview: 'A  prince\nbroods.' }),
        film(4, { release_date: '1964-09-23', overview: 'A prince broods.' }),
      ]),
    ).toEqual([
      `Hamlet (1964) – ${date('1964-06-24')}`,
      `Hamlet (1964) – ${date('1964-09-23')}`,
      `Hamlet (1964) – A prince broods. – ${date('1964-06-24')}`,
      `Hamlet (1964) – A prince broods. – ${date('1964-09-23')}`,
    ]);
  });

  it('falls back to the TMDB id when nothing else differs', () => {
    expect(labelMatches([film(1, { release_date: '' }), film(2, { release_date: '' })])).toEqual([
      'Hamlet (Unknown year) – TMDB 1',
      'Hamlet (Unknown year) – TMDB 2',
    ]);
  });

  it('adds the release date to a match without a plot, even if the others have one', () => {
    const [withPlot, withoutPlot] = labelMatches([
      film(1, { overview: 'A prince broods.' }),
      film(2, { release_date: '1964-09-23' }),
    ]);

    expect(withPlot).toBe('Hamlet (1964) – A prince broods.');
    expect(withoutPlot).toMatch(/^Hamlet \(1964\) – .*1964/);
  });

  it('shows in the result which of them was chosen, and nothing for other films', async () => {
    results = [
      { ...RESULTS[0], overview: 'A marine on an alien moon.' },
      { ...RESULTS[1], release_date: '2009-04-30', overview: '<b>Another</b> film.' },
      { ...RESULTS[1], id: 4, title: 'Avatar Spirits', overview: 'A documentary.' },
    ];
    const detail = () => el('movie-details').textContent;
    open();
    await search('avatar');
    expect(detail()).toBe('A marine on an alien moon.');

    choose(1);
    await vi.waitFor(() => expect(detail()).toBe('<b>Another</b> film.'));
    expect(el('movie-details').children).toHaveLength(0);

    choose(2);
    await vi.waitFor(() => expect(detail()).toBe(''));
    expect(isShown('results')).toBe(true);
  });

  it('says which of them has no runtime', async () => {
    results = [
      { ...RESULTS[0], id: 3, overview: '<b>A marine</b> on an alien moon.' },
      { ...RESULTS[1], release_date: '2009-04-30', overview: 'Another film.' },
      { id: 5, title: 'Avatar Spirits' },
    ];
    const message = () => el('error-message').textContent;
    open();
    await search('avatar');
    expect(message()).toBe(
      'Runtime information not available for Avatar (2009) – <b>A marine</b> on an alien moon.',
    );
    expect(el('error-message').children).toHaveLength(0);

    choose(2);
    await vi.waitFor(() =>
      expect(message()).toBe('Runtime information not available for Avatar Spirits (Unknown year)'),
    );

    choose(1);
    await vi.waitFor(() => expect(isShown('results')).toBe(true));
    expect(isShown('error')).toBe(false);
  });

  it('shows markup in a plot as text', async () => {
    const overview = '<img src=x> escapes';
    results = [film(1, { overview }), film(2, { overview: 'A prince broods.' })];
    open();
    await search('hamlet');

    expect(el('match-select').options[0].textContent).toBe(`Hamlet (1964) – ${overview}`);
    expect(el('match-select').querySelector('img')).toBeNull();
  });
});

describe('bringing errors into view', () => {
  let scrolledTo;

  beforeEach(() => {
    scrolledTo = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (options) {
      expect(options).toEqual({ block: 'nearest' });
      expect(this.checkVisibility?.() ?? true).toBe(true);
      scrolledTo.push(this.id);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['', '12:00', 'Please enter a movie title'],
    ['avatar', '', 'Please select a start time'],
  ])('scrolls to a validation error and leaves focus alone', (title, time, message) => {
    open();
    el('movie-title').value = title;
    el('start-time').value = time;
    el('start-time').focus();
    el('calculate-btn').click();

    expect(el('error-message').textContent).toBe(message);
    expect(scrolledTo).toEqual(['error']);
    expect(document.activeElement).toBe(el('start-time'));
  });

  it('scrolls to the error when a search finds nothing', async () => {
    results = [];
    open();
    await search('nonsense');

    expect(isShown('error')).toBe(true);
    expect(scrolledTo).toEqual(['error']);
  });

  it('scrolls to the other matches too, with the error last so that it wins', async () => {
    open();
    await search('avatar 4');

    expect(isShown('error')).toBe(true);
    expect(scrolledTo).toEqual(['match-picker', 'error']);
  });
});
