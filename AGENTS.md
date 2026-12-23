# AGENTS.md

This file provides guidance to AI coding agents when working with code in this repository.

## Project Overview

**EndTimes** calculates movie end times including trailers, as a Cloudflare Worker that serves a static frontend
and proxies TMDB. Sign-in is Cloudflare Access, configured in the dashboard, where adding a user is also done;
token verification in `src/access.js` is what protects the API on hostnames Access doesn't cover.
Locally `DEV_USER_EMAIL` stands in for a token.

## Validation

Run these before committing; CI runs the same set:

```bash
npm run build         # No-op echo, but the shared CI workflow calls it — don't delete it
npm test
npm run lint
npm run format:check
```

CI triggers are scoped to `main`: pushes to a feature branch do not run CI, so a commit must pass all the checks
locally first.

## Testing

Vitest runs two projects, because the two halves of the app need different runtimes: `test/worker/` runs in
workerd and `test/frontend/` in happy-dom. Put a test in the directory matching the runtime it needs.

`public/script.js` guards its bootstrap with `typeof document !== 'undefined'` so importing it from a test never
starts the app.

## Gotchas

- **Theme state is the `data-theme` attribute, and unset means "follow the system"**: the palette is
  `light-dark()` in CSS, so it tracks the OS with no JS. There is deliberately no fallback for browsers without
  `light-dark()` (pre-2024): they get no theme colors, and a fallback would mean a second copy of the palette. Only the inline script in `public/index.html` reads the
  stored choice (it must run before first paint); `initTheme()` reads `data-theme`, never storage.
  `test/frontend/theme.test.js` runs that inline script, so the two can't silently drift.
- **Storage access is always guarded.** `localStorage` throws `SecurityError` outright in Safari private mode and
  wherever site data is blocked — read _and_ write. The bootstrap constructs the calculator _before_ `initTheme()`,
  so a theme failure can never leave the page inert. Don't reorder those two.
- **Search ranking**: an exact title match wins outright, so a sequel or documentary in the news can't outrank the
  film typed. Among same-titled films, and for everything else, released beats upcoming, then popularity decides.
  Release year is no guide: obscure films share titles with famous ones. Films due within a week count as released,
  because cinemas run previews.
- **Switching matches**: the `id` URL parameter is present only when the user picked something other than the default,
  and applies only while the title matches `movie`. That is also what keeps the pick when "Go" is pressed again
  with a new time.
