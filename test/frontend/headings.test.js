import { describe, it, expect } from 'vitest';
import indexHtml from '../../public/index.html?raw';

describe('headings', () => {
  it('start at h1 and never skip a level', () => {
    const page = new DOMParser().parseFromString(indexHtml, 'text/html');
    const levels = [...page.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading) =>
      Number(heading.tagName[1]),
    );

    expect(levels[0]).toBe(1);
    levels.slice(1).forEach((level, i) => expect(level).toBeLessThanOrEqual(levels[i] + 1));
  });
});
