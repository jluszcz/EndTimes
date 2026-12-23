import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MovieEndTimeCalculator, VALID_BUFFER_VALUES } from '../../public/script.js';
import indexHtml from '../../public/index.html?raw';

const el = (id) => document.getElementById(id);

function open(search = '') {
  window.history.replaceState({}, '', `/${search}`);
  document.body.innerHTML = indexHtml.match(/<body>([\s\S]*)<script type="module"/)[1];
  new MovieEndTimeCalculator();
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-23T19:20:00') });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('form defaults', () => {
  it('starts at the next quarter hour', () => {
    open();

    expect(el('start-time').value).toBe('19:30');
  });

  it('lets the time URL parameter win', () => {
    open('?time=14:05');

    expect(el('start-time').value).toBe('14:05');
  });

  it('shows the unit in the trailer options but keeps it out of their values', () => {
    open();
    const options = [...el('buffer-time').options];

    expect(options.map((option) => option.value)).toEqual(VALID_BUFFER_VALUES);
    expect(options.map((option) => option.textContent)).toContain('20 min');
  });
});
