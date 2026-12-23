// Validation constants
export const VALID_BUFFER_VALUES = ['0', '5', '10', '15', '20', '25', '30'];
export const TIME_REGEX = /^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/;

// Showings start on the quarter hour, so the next one is the likeliest start time.
export function nextQuarterHour(now = new Date()) {
  const minutes = Math.ceil((now.getHours() * 60 + now.getMinutes()) / 15) * 15;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
}

// A film this close to release counts as out: previews run ahead of the date,
// and TMDB's date is not necessarily the local one.
const RELEASE_GRACE_DAYS = 7;

// Orders search results by how likely each is to be the film the user is seeing;
// the first is the default pick.
//
// Released films beat upcoming ones, which usually have no runtime yet, and
// popularity settles the rest: it favours both the well-known film among
// same-titled ones and whatever is in cinemas now. The best exact title match
// then moves to the front, so a sequel or documentary in the news never outranks
// the film actually typed. Only that one moves: obscure namesakes would otherwise
// bury the sequel in the list of alternatives.
export function rankMatches(results, query, today = new Date()) {
  const normalize = (title) => (title ?? '').trim().toLowerCase();
  const releasedBy = new Date(today.getTime() + RELEASE_GRACE_DAYS * 86400000)
    .toISOString()
    .slice(0, 10);
  const isReleased = (movie) => Boolean(movie.release_date) && movie.release_date <= releasedBy;

  const ranked = [...results].sort(
    (a, b) => isReleased(b) - isReleased(a) || (b.popularity ?? 0) - (a.popularity ?? 0),
  );
  const exact = ranked.find((movie) => normalize(movie.title) === normalize(query));

  return exact ? [exact, ...ranked.filter((movie) => movie !== exact)] : ranked;
}

export function calculateTimes(startTime, bufferMinutes, runtime) {
  const [startHours, startMinutes] = startTime.split(':').map(Number);
  const startDate = new Date();
  startDate.setHours(startHours, startMinutes, 0, 0);

  const estStartDate = new Date(startDate.getTime() + bufferMinutes * 60000);
  const estEndDate = new Date(estStartDate.getTime() + runtime * 60000);

  return { estStartDate, estEndDate };
}

export function formatTime(date) {
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatYear(movie) {
  return `(${movie.release_date ? movie.release_date.split('-')[0] : 'Unknown year'})`;
}

export function formatMovieMeta(movie, runtime) {
  return `${formatYear(movie)} • ${runtime} min`;
}

const PLOT_EXCERPT_LENGTH = 50;

// The opening of the plot summary, cut between words.
function plotExcerpt(movie) {
  const plot = [...(movie.overview ?? '').trim().replace(/\s+/g, ' ')];
  if (plot.length <= PLOT_EXCERPT_LENGTH) return plot.join('');

  const cut = plot.slice(0, PLOT_EXCERPT_LENGTH + 1).lastIndexOf(' ');
  const excerpt = plot.slice(0, cut > 0 ? cut : PLOT_EXCERPT_LENGTH).join('');
  return `${excerpt.replace(/[.,;:]$/, '')}…`;
}

function fullReleaseDate(movie) {
  if (!movie.release_date) return '';
  // TMDB dates parse as midnight UTC, which is the day before in the Americas
  return new Date(movie.release_date).toLocaleDateString([], {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
}

function matchLabel(movie, detail) {
  const name = `${movie.title} ${formatYear(movie)}`;
  return detail ? `${name} – ${detail}` : name;
}

// What tells each match apart from others with the same title and year, in order;
// empty for a match with no such namesakes. The plot comes before the date because
// namesakes cashing in on a big release come out within days of it.
export function matchDetails(movies) {
  const sources = [plotExcerpt, fullReleaseDate, (movie) => `TMDB ${movie.id}`];
  const isShared = (label, _, labels) => labels.indexOf(label) !== labels.lastIndexOf(label);
  const hasNamesake = movies.map((movie) => matchLabel(movie)).map(isShared);

  return sources.reduce(
    (details, detailFrom) => {
      const isAmbiguous = movies.map((movie, i) => matchLabel(movie, details[i])).map(isShared);
      return details.map((detail, i) =>
        isAmbiguous[i] || (hasNamesake[i] && !detail)
          ? [detail, detailFrom(movies[i])].filter(Boolean).join(' – ')
          : detail,
      );
    },
    movies.map(() => ''),
  );
}

export function labelMatches(movies) {
  const details = matchDetails(movies);
  return movies.map((movie, i) => matchLabel(movie, details[i]));
}

// Scrolls only when the element isn't already fully visible
function scrollToShow(element) {
  element.scrollIntoView({ block: 'nearest' });
}

export class MovieEndTimeCalculator {
  constructor() {
    this.baseUrl = '/api';

    this.movieTitleInput = document.getElementById('movie-title');
    this.startTimeInput = document.getElementById('start-time');
    this.bufferTimeSelect = document.getElementById('buffer-time');
    this.calculateBtn = document.getElementById('calculate-btn');
    this.resultsDiv = document.getElementById('results');
    this.loadingDiv = document.getElementById('loading');
    this.errorDiv = document.getElementById('error');
    this.matchPicker = document.getElementById('match-picker');
    this.matchSelect = document.getElementById('match-select');

    this.populateBufferOptions();
    this.init();
  }

  populateBufferOptions() {
    VALID_BUFFER_VALUES.forEach((value) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = `${value} min`;
      if (value === '20') {
        option.selected = true;
      }
      this.bufferTimeSelect.appendChild(option);
    });
  }

  init() {
    this.calculateBtn.addEventListener('click', () => this.handleCalculate());

    // Handle Enter key on any form field
    const formFields = [this.movieTitleInput, this.startTimeInput, this.bufferTimeSelect];
    formFields.forEach((field) => {
      field.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          this.handleCalculate();
        }
      });
    });

    this.matchSelect.addEventListener('change', () => this.handleMatchChange());

    this.setDefaultTime();
    this.loadFromUrlParams();
    this.movieTitleInput.focus();
  }

  setDefaultTime() {
    this.startTimeInput.value = nextQuarterHour();
  }

  loadFromUrlParams() {
    const urlParams = new URLSearchParams(window.location.search);

    const movie = urlParams.get('movie');
    const time = urlParams.get('time');
    const buffer = urlParams.get('buffer');
    const auto = urlParams.get('auto');

    if (movie) {
      this.movieTitleInput.value = movie;
    }

    // Time validation: Check format first, then set value
    if (time && TIME_REGEX.test(time)) {
      this.startTimeInput.value = time;
    }

    // Buffer validation: Convert to integer, validate type and range, then set value
    if (buffer) {
      const bufferInt = parseInt(buffer);
      const bufferStr = bufferInt.toString();
      if (!isNaN(bufferInt) && VALID_BUFFER_VALUES.includes(bufferStr)) {
        this.bufferTimeSelect.value = bufferStr;
      }
    }

    if (movie && auto === 'true') {
      this.handleCalculate();
    }
  }

  updateUrlParams(movieTitle, startTime, bufferMinutes, chosenId) {
    const url = new URL(window.location);
    url.searchParams.set('movie', movieTitle);
    url.searchParams.set('time', startTime);
    url.searchParams.set('buffer', bufferMinutes.toString());
    if (chosenId) {
      url.searchParams.set('id', chosenId);
    } else {
      url.searchParams.delete('id');
    }
    url.searchParams.delete('auto');

    window.history.replaceState({}, '', url);
  }

  // The match picked for this title earlier, whether on this page or by whoever
  // shared the link. An id belonging to a different title doesn't carry over.
  chosenIdFor(movieTitle) {
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get('movie') === movieTitle ? urlParams.get('id') : null;
  }

  async handleCalculate() {
    // The click path is gated by the disabled button; the Enter-key path is not,
    // so without this, repeated Enter presses issue overlapping searches whose
    // responses can land out of order.
    if (this.calculateBtn.disabled) return;

    this.selectedMovie = null;
    this.matchPicker.hidden = true;

    const movieTitle = this.movieTitleInput.value.trim();

    if (!movieTitle) {
      this.showError('Please enter a movie title');
      return;
    }

    if (!this.startTimeInput.value) {
      this.showError('Please select a start time');
      return;
    }

    // On a touch screen the open keyboard would cover the result
    if (window.matchMedia('(pointer: coarse)').matches) {
      this.movieTitleInput.blur();
    }

    this.showLoading();

    try {
      this.matches = await this.searchMovies(movieTitle);
      this.searchedTitle = movieTitle;
    } catch (error) {
      this.showError(error.message || 'Failed to find movie information');
      return;
    }

    const chosenId = this.chosenIdFor(movieTitle);
    const movie = this.matches.find(({ id }) => String(id) === chosenId) ?? this.matches[0];
    this.renderMatches(movie);
    await this.showMovie(movie);
  }

  async handleMatchChange() {
    // The old times stay up, dimmed, so the picker being used doesn't move
    this.resultsDiv.setAttribute('aria-busy', 'true');
    await this.showMovie(this.matches[this.matchSelect.selectedIndex]);
  }

  renderMatches(selected) {
    this.matchSelect.replaceChildren(
      ...labelMatches(this.matches).map((label) => {
        const option = document.createElement('option');
        option.textContent = label;
        return option;
      }),
    );
    this.matchSelect.selectedIndex = this.matches.indexOf(selected);
    this.matchPicker.hidden = this.matches.length < 2;
  }

  async showMovie(movie) {
    const startTime = this.startTimeInput.value;
    const bufferMinutes = parseInt(this.bufferTimeSelect.value);
    this.selectedMovie = movie;

    // Only make the URL shareable once the title resolves to a real movie
    const chosenId = movie === this.matches[0] ? null : movie.id;
    this.updateUrlParams(this.searchedTitle, startTime, bufferMinutes, chosenId);

    // A newer pick or search supersedes this one while its details load
    const superseded = () => this.selectedMovie !== movie;
    try {
      if (!startTime) throw new Error('Please select a start time');
      const movieDetails = await this.getMovieDetails(movie.id);
      if (superseded()) return;
      this.calculateAndDisplayTimes(movieDetails, startTime, bufferMinutes);
    } catch (error) {
      if (superseded()) return;
      this.showError(error.message || 'Failed to find movie information');
    }
  }

  async searchMovies(title) {
    const searchUrl = `${this.baseUrl}/search?query=${encodeURIComponent(title)}`;
    const response = await fetch(searchUrl);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Failed to search for movies');
    }

    const data = await response.json();

    if (!data.results || data.results.length === 0) {
      throw new Error('No movies found with that title');
    }

    return rankMatches(data.results, title);
  }

  async getMovieDetails(movieId) {
    const detailsUrl = `${this.baseUrl}/movie/${movieId}`;
    const response = await fetch(detailsUrl);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Failed to get movie details');
    }

    return await response.json();
  }

  calculateAndDisplayTimes(movie, startTime, bufferMinutes) {
    const runtime = movie.runtime;

    if (!runtime) {
      const label = labelMatches(this.matches)[this.matches.indexOf(this.selectedMovie)];
      throw new Error(`Runtime information not available for ${label}`);
    }

    const { estStartDate, estEndDate } = calculateTimes(startTime, bufferMinutes, runtime);

    this.displayResults(movie, estStartDate, estEndDate, runtime);
  }

  displayResults(movie, estStartTime, estEndTime, runtime) {
    const movieNameEl = document.getElementById('movie-name');
    // Safely set movie title and metadata to prevent XSS
    movieNameEl.textContent = movie.title;

    const metaSpan = document.createElement('span');
    metaSpan.className = 'movie-meta';
    metaSpan.textContent = formatMovieMeta(movie, runtime);
    movieNameEl.appendChild(document.createTextNode(' '));
    movieNameEl.appendChild(metaSpan);
    document.getElementById('movie-details').textContent = matchDetails(this.matches)[
      this.matches.indexOf(this.selectedMovie)
    ];

    document.getElementById('est-start-time').textContent = formatTime(estStartTime);
    document.getElementById('est-end-time').textContent = formatTime(estEndTime);

    this.hideLoading();
    this.hideError();
    this.resultsDiv.style.display = 'block';
    scrollToShow(this.resultsDiv);
  }

  showLoading() {
    this.loadingDiv.style.display = 'block';
    this.resultsDiv.style.display = 'none';
    this.hideError();
    this.calculateBtn.disabled = true;
  }

  hideLoading() {
    this.loadingDiv.style.display = 'none';
    this.resultsDiv.removeAttribute('aria-busy');
    this.calculateBtn.disabled = false;
  }

  showError(message) {
    document.getElementById('error-message').textContent = message;
    this.errorDiv.style.display = 'block';
    this.resultsDiv.style.display = 'none';
    this.hideLoading();
    // The error goes last so that it wins if a small screen can't fit both
    if (!this.matchPicker.hidden) scrollToShow(this.matchPicker);
    scrollToShow(this.errorDiv);
  }

  hideError() {
    this.errorDiv.style.display = 'none';
  }
}

const SUN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`;
const MOON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`;

// The stored choice is read once, by the inline script in index.html, which
// sets data-theme before first paint; from then on data-theme is the state.
// Unset means "follow the system", which the CSS handles on its own.
function writeStoredTheme(theme) {
  // Storage throws outright in Safari private browsing and wherever site data
  // is blocked. A theme preference is not worth taking the page down for.
  try {
    localStorage.setItem('theme', theme);
  } catch {
    // The choice just won't survive a reload.
  }
}

export function initTheme() {
  const btn = document.getElementById('theme-btn');
  if (!btn) return;

  const root = document.documentElement;
  const systemScheme = window.matchMedia('(prefers-color-scheme: dark)');
  const currentTheme = () => root.dataset.theme ?? (systemScheme.matches ? 'dark' : 'light');

  const renderButton = () => {
    const dark = currentTheme() === 'dark';
    const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
    btn.title = label;
    // The button's only content is an aria-hidden SVG, so without this a
    // screen reader announces nothing.
    btn.setAttribute('aria-label', label);
    btn.innerHTML = dark ? SUN_SVG : MOON_SVG;
  };

  btn.addEventListener('click', () => {
    const theme = currentTheme() === 'dark' ? 'light' : 'dark';
    root.dataset.theme = theme;
    writeStoredTheme(theme);
    renderButton();
  });

  // The page already follows the system via CSS; only the icon needs updating.
  systemScheme.addEventListener('change', renderButton);

  renderButton();
}

// Only initialize if running in browser environment
if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    // The calculator comes first: it is the app. Theme setup is cosmetic, and
    // ordering it after means a failure there can never leave the page inert.
    new MovieEndTimeCalculator();
    initTheme();
  });
}
