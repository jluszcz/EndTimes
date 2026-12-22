import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { env } from 'cloudflare:test';
import worker from '../../src/index.js';

// Mock ASSETS binding
const mockAssetsFetch = vi.fn();

describe('Worker Tests', () => {
  beforeEach(() => {
    // Reset mocks before each test
    mockAssetsFetch.mockReset();
    vi.clearAllMocks();
  });

  afterEach(() => {
    // Restore global mocks after each test for better isolation
    vi.unstubAllGlobals();
  });

  describe('Static Asset Serving', () => {
    it('should serve static assets for non-API routes', async () => {
      const request = new Request('https://example.com/');
      mockAssetsFetch.mockResolvedValue(new Response('index.html content'));

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);

      expect(mockAssetsFetch).toHaveBeenCalledWith(request);
      expect(await response.text()).toBe('index.html content');
    });

    it('should serve static assets for CSS files', async () => {
      const request = new Request('https://example.com/styles.css');
      mockAssetsFetch.mockResolvedValue(new Response('css content'));

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      await worker.fetch(request, testEnv);

      expect(mockAssetsFetch).toHaveBeenCalledWith(request);
    });
  });

  describe('API Routing', () => {
    it('should proxy /api/search to TMDB', async () => {
      const request = new Request('https://example.com/api/search?query=Inception');

      // Mock global fetch for TMDB API call using vi.stubGlobal for better isolation
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ results: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data).toHaveProperty('results');
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('api.themoviedb.org/3/search/movie'),
        expect.any(Object),
      );
    });

    it('should proxy /api/movie/:id to TMDB', async () => {
      const request = new Request('https://example.com/api/movie/123');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ id: 123, title: 'Test Movie' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data).toHaveProperty('id', 123);
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('api.themoviedb.org/3/movie/123'),
        expect.any(Object),
      );
    });

    it('should return 404 for unknown API endpoints', async () => {
      const request = new Request('https://example.com/api/unknown');

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(404);
      expect(data).toHaveProperty('error', 'Unknown API endpoint');
    });
  });

  describe('Movie Search Endpoint', () => {
    it('should return 400 if query parameter is missing', async () => {
      const request = new Request('https://example.com/api/search');

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data).toHaveProperty('error', 'Query parameter is required');
    });

    it('should handle TMDB API errors gracefully', async () => {
      const request = new Request('https://example.com/api/search?query=Test');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('Server Error', { status: 500 })),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(503);
      expect(data).toHaveProperty('error', 'Failed to search movies');
    });

    it('should handle TMDB 4xx errors as 400', async () => {
      const request = new Request('https://example.com/api/search?query=Test');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('Bad Request', { status: 400 })),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);

      expect(response.status).toBe(400);
    });

    it.each([401, 403])('should report a TMDB %i as a bad gateway', async (status) => {
      const request = new Request('https://example.com/api/search?query=Test');
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Denied', { status })));

      const response = await worker.fetch(request, { ...env, ASSETS: { fetch: mockAssetsFetch } });

      expect(response.status).toBe(502);
      expect(logged).toHaveBeenCalledWith(expect.stringContaining(`"status":${status}`));
      logged.mockRestore();
    });

    it('should report TMDB rate limiting as unavailable and pass on Retry-After', async () => {
      const request = new Request('https://example.com/api/search?query=Test');

      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            new Response('Slow down', { status: 429, headers: { 'Retry-After': '7' } }),
          ),
      );

      const response = await worker.fetch(request, { ...env, ASSETS: { fetch: mockAssetsFetch } });

      expect(response.status).toBe(503);
      expect(response.headers.get('Retry-After')).toBe('7');
    });

    it('should proxy successful TMDB search response', async () => {
      const request = new Request('https://example.com/api/search?query=Inception');
      const mockTMDBResponse = {
        results: [{ id: 1, title: 'Inception', release_date: '2010-07-16' }],
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify(mockTMDBResponse), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data).toEqual(mockTMDBResponse);
    });

    it('should URL-encode query parameters', async () => {
      const request = new Request('https://example.com/api/search?query=The Matrix: Reloaded');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [] }), { status: 200 })),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      await worker.fetch(request, testEnv);

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('The%20Matrix%3A%20Reloaded'),
        expect.any(Object),
      );
    });

    it('should return 502 when the TMDB request fails', async () => {
      const request = new Request('https://example.com/api/search?query=Test');

      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Network error')));

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(502);
      expect(data).toHaveProperty('error', 'Upstream request failed');
    });
  });

  describe('Movie Details Endpoint', () => {
    it('should return 400 if movie ID is missing', async () => {
      const request = new Request('https://example.com/api/movie/');

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data).toHaveProperty('error', 'Movie ID is required');
    });

    it('should return 400 if movie ID is not numeric', async () => {
      const request = new Request('https://example.com/api/movie/123%2Fvideos');

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data).toHaveProperty('error', 'Movie ID must be numeric');
    });

    it('should return 404 for extra path segments after the movie ID', async () => {
      const request = new Request('https://example.com/api/movie/123/videos');

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(404);
      expect(data).toHaveProperty('error', 'Unknown API endpoint');
    });

    it('should handle TMDB API errors gracefully', async () => {
      const request = new Request('https://example.com/api/movie/123');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('Server Error', { status: 500 })),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(503);
      expect(data).toHaveProperty('error', 'Failed to get movie details');
    });

    it('should proxy successful TMDB details response', async () => {
      const request = new Request('https://example.com/api/movie/27205');
      const mockTMDBResponse = {
        id: 27205,
        title: 'Inception',
        runtime: 148,
        release_date: '2010-07-16',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify(mockTMDBResponse), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        ),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data).toEqual(mockTMDBResponse);
    });

    it('should use correct movie ID from URL path', async () => {
      const request = new Request('https://example.com/api/movie/550');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 550 }), { status: 200 })),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      await worker.fetch(request, testEnv);

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/movie\/550$/),
        expect.any(Object),
      );
    });
  });

  describe('Environment Configuration', () => {
    it('should return 500 if TMDB_READ_ACCESS_TOKEN is not configured', async () => {
      const request = new Request('https://example.com/api/search?query=Test');

      const testEnv = {
        DEV_USER_EMAIL: 'dev@example.com',
        ASSETS: { fetch: mockAssetsFetch },
        // No TMDB_READ_ACCESS_TOKEN
      };

      const response = await worker.fetch(request, testEnv);
      const data = await response.json();

      expect(response.status).toBe(500);
      expect(data).toHaveProperty('error', 'TMDB read access token not configured');
    });

    it('should work when TMDB_READ_ACCESS_TOKEN is configured', async () => {
      const request = new Request('https://example.com/api/search?query=Test');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [] }), { status: 200 })),
      );

      const testEnv = {
        DEV_USER_EMAIL: 'dev@example.com',
        TMDB_READ_ACCESS_TOKEN: 'test-key',
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);

      expect(response.status).toBe(200);
      expect(global.fetch).toHaveBeenCalledWith(
        expect.not.stringContaining('test-key'),
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer test-key' }),
        }),
      );
    });
  });

  describe('Response Headers', () => {
    it('should set Content-Type header for JSON responses', async () => {
      const request = new Request('https://example.com/api/search?query=Test');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [] }), { status: 200 })),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);

      expect(response.headers.get('Content-Type')).toBe('application/json');
    });

    it('should set Cache-Control on proxied search responses', async () => {
      const request = new Request('https://example.com/api/search?query=Test');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [] }), { status: 200 })),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);

      expect(response.headers.get('Cache-Control')).toBe('private, max-age=3600');
    });

    it('should set Cache-Control on proxied movie details responses', async () => {
      const request = new Request('https://example.com/api/movie/550');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 550 }), { status: 200 })),
      );

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);

      expect(response.headers.get('Cache-Control')).toBe('private, max-age=86400');
    });

    it('should set Content-Type for error responses', async () => {
      const request = new Request('https://example.com/api/unknown');

      const testEnv = {
        ...env,
        ASSETS: { fetch: mockAssetsFetch },
      };

      const response = await worker.fetch(request, testEnv);

      expect(response.headers.get('Content-Type')).toBe('application/json');
    });
  });
});
