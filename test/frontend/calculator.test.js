import { describe, it, expect } from 'vitest';
import {
  VALID_BUFFER_VALUES,
  TIME_REGEX,
  nextQuarterHour,
  rankMatches,
  calculateTimes,
  formatTime,
  formatMovieMeta,
} from '../../public/script.js';

describe('Frontend Logic Tests', () => {
  describe('formatTime', () => {
    it('should format time correctly for AM hours', () => {
      const formatted = formatTime(new Date('2025-01-01T09:30:00'));
      expect(formatted).toMatch(/9:30.*AM/i);
    });

    it('should format time correctly for PM hours', () => {
      const formatted = formatTime(new Date('2025-01-01T14:45:00'));
      expect(formatted).toMatch(/2:45.*PM/i);
    });

    it('should format midnight correctly', () => {
      const formatted = formatTime(new Date('2025-01-01T00:00:00'));
      expect(formatted).toMatch(/12:00.*AM/i);
    });
  });

  describe('calculateTimes', () => {
    it('should add the buffer to the start time', () => {
      const { estStartDate } = calculateTimes('14:15', 25, 90);

      expect(estStartDate.getHours()).toBe(14);
      expect(estStartDate.getMinutes()).toBe(40);
    });

    it('should calculate end time as start + buffer + runtime', () => {
      const { estStartDate, estEndDate } = calculateTimes('12:30', 20, 148);

      expect(estStartDate.getHours()).toBe(12);
      expect(estStartDate.getMinutes()).toBe(50);
      expect(estEndDate.getTime() - estStartDate.getTime()).toBe(148 * 60000);
    });

    it('should handle time calculation crossing midnight', () => {
      const { estStartDate, estEndDate } = calculateTimes('23:00', 30, 120);

      // Should be 1:30 AM next day
      expect(estStartDate.getHours()).toBe(23);
      expect(estStartDate.getMinutes()).toBe(30);
      expect(estEndDate.getHours()).toBe(1);
      expect(estEndDate.getMinutes()).toBe(30);
    });

    it('should calculate end time with zero buffer', () => {
      const { estStartDate, estEndDate } = calculateTimes('10:00', 0, 90);

      expect(estStartDate.getHours()).toBe(10);
      expect(estStartDate.getMinutes()).toBe(0);
      expect(estEndDate.getHours()).toBe(11);
      expect(estEndDate.getMinutes()).toBe(30);
    });
  });

  describe('Time Format Validation', () => {
    it('should validate correct time format', () => {
      expect(TIME_REGEX.test('12:30')).toBe(true);
      expect(TIME_REGEX.test('09:15')).toBe(true);
      expect(TIME_REGEX.test('23:59')).toBe(true);
      expect(TIME_REGEX.test('0:00')).toBe(true);
      expect(TIME_REGEX.test('00:00')).toBe(true);
    });

    it('should reject invalid time formats', () => {
      expect(TIME_REGEX.test('24:00')).toBe(false);
      expect(TIME_REGEX.test('12:60')).toBe(false);
      expect(TIME_REGEX.test('1:5')).toBe(false);
      expect(TIME_REGEX.test('12:5')).toBe(false);
      expect(TIME_REGEX.test('12-30')).toBe(false);
      expect(TIME_REGEX.test('abc')).toBe(false);
      expect(TIME_REGEX.test('')).toBe(false);
    });
  });

  describe('nextQuarterHour', () => {
    it.each([
      ['19:01', '19:15'],
      ['19:15', '19:15'],
      ['19:46', '20:00'],
      ['08:50', '09:00'],
      ['23:46', '00:00'],
      ['00:00', '00:00'],
    ])('should turn %s into %s', (now, expected) => {
      const time = nextQuarterHour(new Date(`2026-12-23T${now}:30`));

      expect(time).toBe(expected);
      expect(TIME_REGEX.test(time)).toBe(true);
    });
  });

  describe('Buffer Validation', () => {
    it('should validate buffer values', () => {
      expect(VALID_BUFFER_VALUES.includes('0')).toBe(true);
      expect(VALID_BUFFER_VALUES.includes('20')).toBe(true);
      expect(VALID_BUFFER_VALUES.includes('30')).toBe(true);
    });

    it('should reject invalid buffer values', () => {
      expect(VALID_BUFFER_VALUES.includes('35')).toBe(false);
      expect(VALID_BUFFER_VALUES.includes('-5')).toBe(false);
      expect(VALID_BUFFER_VALUES.includes('100')).toBe(false);
    });
  });

  describe('formatMovieMeta', () => {
    it('should format movie metadata correctly', () => {
      const movie = { title: 'Inception', release_date: '2010-07-16' };

      expect(formatMovieMeta(movie, 148)).toBe('(2010) • 148 min');
    });

    it('should handle missing release date', () => {
      const movie = { title: 'Unknown', release_date: null };

      expect(formatMovieMeta(movie, 120)).toBe('(Unknown year) • 120 min');
    });
  });
});

describe('rankMatches', () => {
  const today = new Date('2026-12-23T12:00:00');
  const ids = (results, query) => rankMatches(results, query, today).map(({ id }) => id);

  it('prefers an exact title match over a more popular film', () => {
    const results = [
      { id: 1, title: 'Superman: The Making Of', release_date: '2026-12-01', popularity: 90 },
      { id: 2, title: 'Superman', release_date: '1978-12-15', popularity: 12 },
    ];

    expect(ids(results, 'Superman')).toEqual([2, 1]);
    expect(ids(results, '  superman  ')).toEqual([2, 1]);
  });

  it('prefers the most popular among several exact matches, whatever their year', () => {
    const results = [
      { id: 282908, title: 'Avatar', release_date: '2011-04-30', popularity: 1.3 },
      { id: 19995, title: 'Avatar', release_date: '2009-12-16', popularity: 27.7 },
    ];

    expect(ids(results, 'avatar')).toEqual([19995, 282908]);
  });

  it('lists a film in cinemas ahead of obscure namesakes of the default pick', () => {
    const results = [
      { id: 19995, title: 'Avatar', release_date: '2009-12-16', popularity: 27.7 },
      { id: 282908, title: 'Avatar', release_date: '2011-04-30', popularity: 1.3 },
      { id: 83533, title: 'Avatar: Fire and Ash', release_date: '2025-12-17', popularity: 30.1 },
    ];

    expect(ids(results, 'avatar')).toEqual([19995, 83533, 282908]);
  });

  it('puts upcoming and undated films after released ones', () => {
    const results = [
      { id: 1, title: 'The Hunt for Gollum', release_date: '2027-12-15', popularity: 90 },
      { id: 2, title: 'Shadow of the Past', popularity: 80 },
      { id: 3, title: 'Fellowship of the Ring', release_date: '2001-12-18', popularity: 49 },
    ];

    expect(ids(results, 'lord of the rings')).toEqual([3, 1, 2]);
  });

  it('counts films releasing today or this week as released', () => {
    const results = [
      { id: 1, title: 'Old', release_date: '2001-01-01', popularity: 1 },
      { id: 2, title: 'Today', release_date: '2026-12-23', popularity: 2 },
      { id: 3, title: 'This Week', release_date: '2026-12-29', popularity: 3 },
      { id: 4, title: 'Next Month', release_date: '2027-01-29', popularity: 4 },
    ];

    expect(ids(results, 'x')).toEqual([3, 2, 1, 4]);
  });

  it('prefers an upcoming film typed exactly over released inexact ones', () => {
    const results = [
      { id: 1, title: 'Avatar', release_date: '2009-12-16', popularity: 27 },
      { id: 2, title: 'Avatar 4', release_date: '2029-12-19', popularity: 3 },
    ];

    expect(ids(results, 'Avatar 4')).toEqual([2, 1]);
  });

  it("keeps TMDB's order when nothing else separates the results", () => {
    expect(ids([{ id: 1 }, { id: 2 }], 'x')).toEqual([1, 2]);
  });
});
