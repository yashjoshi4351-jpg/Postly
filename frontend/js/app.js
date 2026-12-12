import { SERVICE_ORIGIN, getSavedSession, postlyService, saveSession } from './api.js';
import {
  countWords,
  escapeHtml,
  estimateReadingTime,
  formatArticleParagraphs,
  formatFullDate,
  formatShortDate,
  parseUtcDate,
  renderAvatarHtml,
} from './utils.js';

const state = {
  view: 'feed', // 'feed' | 'story' | 'authors' | 'author' | 'account'
  selectedStoryId: null,
  selectedAuthorId: null,

  stories: [],
  loadingStories: true,
  storiesError: '',

  currentUser: null,

  searchQuery: '',
  authorSearchQuery: '',
  sortOrder: 'newest',
  onlyMyStories: false,

  storyDetail: null,
  loadingStory: false,
  storyError: '',

  authorProfile: null,
  authorStories: [],
  loadingAuthor: false,
  authorError: '',
};

let modalCloseTimer = null;
let shouldAnimateList = true;

const els = {
  masthead: document.getElementById('site-masthead'),
  readingProgress: document.getElementById('reading-progress'),
  readingProgressFill: document.getElementById('reading-progress-fill'),
  main: document.getElementById('app-main'),
  mastheadActions: document.getElementById('masthead-actions'),
  navAccount: document.getElementById('nav-account'),
  navLinks: document.querySelectorAll('.nav-link'),
  modalBackdrop: document.getElementById('modal-backdrop'),
  modalDialog: document.getElementById('modal-dialog'),
  modalTitle: document.getElementById('modal-title'),
  modalSubtitle: document.getElementById('modal-subtitle'),
  modalBody: document.getElementById('modal-body'),
  modalCloseBtn: document.getElementById('modal-close-btn'),
  toastRegion: document.getElementById('toast-region'),
  footerYear: document.getElementById('footer-year'),
};

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  els.toastRegion.appendChild(toast);

  const exitDelay = 3700;
  setTimeout(() => {
    if (prefersReducedMotion()) {
      toast.remove();
      return;
    }
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 250);
  }, exitDelay);
}

function handleExpiredSessionIfNeeded(err) {
  const isMissingUser =
    err && err.status === 404 && /user not found/i.test(String(err.message || ''));
  if ((err && err.status === 401) || isMissingUser) {
    saveSession(null);
    state.currentUser = null;
    state.onlyMyStories = false;
    render();
    showToast('Your session expired. Please sign in again.', 'info');
    return true;
  }
  return false;
}

function updateScrollUI() {
  if (els.masthead) {
    els.masthead.classList.toggle('is-scrolled', window.scrollY > 10);
  }

  if (!els.readingProgress || !els.readingProgressFill) return;
  const showProgress = state.view === 'story' && Boolean(state.storyDetail);
  els.readingProgress.classList.toggle('is-visible', showProgress);

  if (!showProgress) {
    els.readingProgressFill.style.transform = 'scaleX(0)';
    return;
  }

  const doc = document.documentElement;
  const maxScroll = Math.max(0, doc.scrollHeight - window.innerHeight);
  const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, window.scrollY / maxScroll)) : 1;
  els.readingProgressFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
}

function renderSkeletonCardsHtml(count = 3) {
  return Array.from({ length: count })
    .map(
      () => `
      <div class="skeleton-card" aria-hidden="true">
        <div class="skeleton skeleton-line skeleton-short"></div>
        <div class="skeleton skeleton-title"></div>
        <div class="skeleton skeleton-line"></div>
        <div class="skeleton skeleton-line skeleton-med"></div>
      </div>
    `
    )
    .join('');
}

function wirePasswordToggles(root = document) {
  root.querySelectorAll('.password-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.target;
      const input = document.getElementById(targetId);
      if (!input) return;
      const isHidden = input.type === 'password';
      input.type = isHidden ? 'text' : 'password';
      btn.textContent = isHidden ? 'Hide' : 'Show';
      btn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
    });
  });
}

function renderPasswordFieldHtml({ id, label, meta = '', autocomplete = 'current-password', minlength = null }) {
  return `
    <div class="field-group">
      <label class="field-label" for="${id}">
        <span>${label}</span>
        ${meta ? `<span class="field-hint-right">${meta}</span>` : ''}
      </label>
      <div class="password-wrap">
        <input
          class="input"
          id="${id}"
          type="password"
          autocomplete="${autocomplete}"
          ${minlength ? `minlength="${minlength}"` : ''}
          required
        />
        <button type="button" class="password-toggle" data-target="${id}" aria-label="Show password">Show</button>
      </div>
    </div>
  `;
}

function getKnownAuthors() {
  const map = new Map();
  for (const story of state.stories) {
    if (story.author) {
      const existing = map.get(story.author.id);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(story.author.id, { user: story.author, count: 1 });
      }
    }
  }
  if (state.currentUser && !map.has(state.currentUser.id)) {
    map.set(state.currentUser.id, { user: state.currentUser, count: 0 });
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count || a.user.id - b.user.id);
}

function getFilteredStories() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.stories.filter((story) => {
    if (state.onlyMyStories && state.currentUser && story.user_id !== state.currentUser.id) {
      return false;
    }
    if (!q) return true;
    return (
      (story.title || '').toLowerCase().includes(q) ||
      (story.content || '').toLowerCase().includes(q) ||
      (story.author?.username || '').toLowerCase().includes(q)
    );
  });

  return filtered.sort((a, b) => {
    const timeA = parseUtcDate(a.date_posted)?.getTime() || 0;
    const timeB = parseUtcDate(b.date_posted)?.getTime() || 0;
    if (state.sortOrder === 'newest') {
      return timeB - timeA || (b.id || 0) - (a.id || 0);
    }
    return timeA - timeB || (a.id || 0) - (b.id || 0);
  });
}

function findStoryById(storyId) {
  const id = Number(storyId);
  return (
    state.stories.find((s) => s.id === id) ||
    state.authorStories.find((s) => s.id === id) ||
    (state.storyDetail && state.storyDetail.id === id ? state.storyDetail : null)
  );
}

function updateNavState() {
  if (state.currentUser) {
    els.navAccount.classList.remove('hidden');
  } else {
    els.navAccount.classList.add('hidden');
  }

  els.navLinks.forEach((link) => {
    const target = link.dataset.nav;
    const active =
      (target === 'feed' && (state.view === 'feed' || state.view === 'story')) ||
      (target === 'authors' && (state.view === 'authors' || state.view === 'author')) ||
      (target === 'account' && state.view === 'account');
    link.classList.toggle('active', active);
  });
}

function renderMastheadActions() {
  if (state.currentUser) {
    els.mastheadActions.innerHTML = `
      <button type="button" class="btn btn-primary btn-sm" id="btn-write-story">Write a Story</button>
      <button type="button" class="btn btn-secondary btn-sm" id="btn-header-account" style="padding-left: 0.45rem;">
        ${renderAvatarHtml(state.currentUser, 'sm', SERVICE_ORIGIN)}
        <span>${escapeHtml(state.currentUser.username)}</span>
      </button>
      <button type="button" class="btn btn-ghost btn-sm" id="btn-signout">Sign Out</button>
    `;

    document.getElementById('btn-write-story').addEventListener('click', openNewStoryModal);
    document.getElementById('btn-header-account').addEventListener('click', () => navigateTo('account'));
    document.getElementById('btn-signout').addEventListener('click', handleSignOut);
  } else {
    els.mastheadActions.innerHTML = `
      <button type="button" class="btn btn-ghost btn-sm" id="btn-signin">Sign In</button>
      <button type="button" class="btn btn-primary btn-sm" id="btn-register">Create Account</button>
    `;

    document.getElementById('btn-signin').addEventListener('click', () => openAuthModal('login'));
    document.getElementById('btn-register').addEventListener('click', () => openAuthModal('register'));
  }
}

function navigateTo(view, id = null, updateHash = true) {
  state.view = view;
  shouldAnimateList = true;
  if (view === 'story') {
    state.selectedStoryId = Number(id);
    if (updateHash) window.location.hash = `#story-${id}`;
    loadStoryDetail(Number(id));
  } else if (view === 'author') {
    state.selectedAuthorId = Number(id);
    if (updateHash) window.location.hash = `#author-${id}`;
    loadAuthorDetail(Number(id));
  } else {
    if (view !== 'story') state.selectedStoryId = null;
    if (view !== 'author') state.selectedAuthorId = null;
    if (updateHash) window.location.hash = `#${view}`;
    if (view === 'account' && state.currentUser) {
      loadAccountData();
    }
  }
  render();
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  updateScrollUI();
}

function syncFromHash() {
  const rawHash = (window.location.hash || '#feed').replace(/^#/, '');
  const hashPath = rawHash.split('?')[0];

  if (hashPath.startsWith('story-')) {
    const id = parseInt(hashPath.slice('story-'.length), 10);
    if (Number.isFinite(id) && id > 0) {
      navigateTo('story', id, false);
      return;
    }
  }
  if (hashPath.startsWith('author-')) {
    const id = parseInt(hashPath.slice('author-'.length), 10);
    if (Number.isFinite(id) && id > 0) {
      navigateTo('author', id, false);
      return;
    }
  }
  if (hashPath === 'authors' || hashPath === 'account' || hashPath === 'feed') {
    navigateTo(hashPath, null, false);
    return;
  }
  navigateTo('feed', null, false);
}

/* ---------------- Data Loading ---------------- */

async function loadStories({ showRefreshState = false } = {}) {
  state.loadingStories = true;
  state.storiesError = '';
  if (!showRefreshState) {
    render();
  }
  try {
    const stories = await postlyService.listStories();
    state.stories = Array.isArray(stories) ? stories : [];
    shouldAnimateList = true;
  } catch (err) {
    state.storiesError = err.message || 'Could not load stories right now.';
  } finally {
    state.loadingStories = false;
    render();
  }
}

async function restoreSession() {
  const token = getSavedSession();
  if (!token) {
    state.currentUser = null;
    render();
    return;
  }
  try {
    state.currentUser = await postlyService.getCurrentAccount(token);
  } catch (err) {
    if (err.status === 401 || err.status === 404) {
      saveSession(null);
      state.currentUser = null;
    }
  }
  render();
}

async function loadStoryDetail(storyId) {
  state.loadingStory = true;
  state.storyError = '';
  state.storyDetail = state.stories.find((s) => s.id === storyId) || null;
  render();

  try {
    state.storyDetail = await postlyService.getStory(storyId);
  } catch (err) {
    state.storyDetail = null;
    if (err.status === 404) {
      state.stories = state.stories.filter((s) => s.id !== storyId);
      state.authorStories = state.authorStories.filter((s) => s.id !== storyId);
    }
    state.storyError = err.message || 'Unable to open this story.';
  } finally {
    state.loadingStory = false;
    render();
    updateScrollUI();
  }
}

async function loadAccountData() {
  if (!state.currentUser) return;
  try {
    const [freshUser, myPosts] = await Promise.all([
      postlyService.getCurrentAccount(),
      postlyService.getAuthorStories(state.currentUser.id),
    ]);
    state.currentUser = freshUser;
    if (Array.isArray(myPosts)) {
      const otherStories = state.stories.filter((s) => s.user_id !== freshUser.id);
      state.stories = [...myPosts, ...otherStories];
    }
    if (state.view === 'account') {
      render();
    }
  } catch (err) {
    handleExpiredSessionIfNeeded(err);
  }
}

async function loadAuthorDetail(authorId) {
  state.loadingAuthor = true;
  state.authorError = '';
  state.authorProfile = null;
  state.authorStories = [];
  render();

  try {
    const [profile, stories] = await Promise.all([
      postlyService.getAuthor(authorId),
      postlyService.getAuthorStories(authorId),
    ]);
    state.authorProfile = profile;
    state.authorStories = Array.isArray(stories) ? stories : [];
    shouldAnimateList = true;
  } catch (err) {
    state.authorError = err.message || 'Unable to load author page.';
  } finally {
    state.loadingAuthor = false;
    render();
  }
}

function handleSignOut() {
  saveSession(null);
  state.currentUser = null;
  state.onlyMyStories = false;
  showToast('You have signed out.', 'info');
  if (state.view === 'account') {
    navigateTo('feed');
  } else {
    render();
  }
}

/* ---------------- Rendering Views ---------------- */

function render() {
  updateNavState();
  renderMastheadActions();

  if (state.view === 'feed') {
    renderFeedView();
  } else if (state.view === 'story') {
    renderStoryView();
  } else if (state.view === 'authors') {
    renderAuthorsView();
  } else if (state.view === 'author') {
    renderAuthorProfileView();
  } else if (state.view === 'account') {
    renderAccountView();
  }

  updateScrollUI();
}

function renderStoryCardHtml(story, showAuthor = true, index = 0, animate = true) {
  const isOwner = Boolean(state.currentUser && state.currentUser.id === story.user_id);
  const authorName = story.author?.username || 'Writer';
  const dateLabel = formatShortDate(story.date_posted);
  const readTime = estimateReadingTime(story.content);
  const animClass = animate ? ' animate-stagger' : '';

  return `
    <article class="story-card${animClass}" style="--card-index: ${index};" data-story-id="${story.id}">
      <div class="story-byline">
        ${
          showAuthor
            ? `
            <button type="button" class="author-chip js-open-author" data-author-id="${story.author?.id ?? story.user_id}">
              ${renderAvatarHtml(story.author, 'sm', SERVICE_ORIGIN)}
              <span class="author-chip-name">${escapeHtml(authorName)}</span>
            </button>
          `
            : '<span></span>'
        }
        <span class="story-meta" title="${escapeHtml(formatFullDate(story.date_posted))}">
          ${escapeHtml(dateLabel)} &middot; ${escapeHtml(readTime)}
        </span>
      </div>

      <div>
        <h2 class="story-title js-open-story" data-story-id="${story.id}">${escapeHtml(story.title)}</h2>
      </div>
      <p class="story-excerpt">${escapeHtml(story.content)}</p>

      <div class="story-footer">
        <div class="story-actions">
          <button type="button" class="btn btn-ghost btn-sm js-open-story" data-story-id="${story.id}">
            Read story <span class="btn-arrow" aria-hidden="true">&rarr;</span>
          </button>
          ${isOwner ? '<span class="badge-pill">Your story</span>' : ''}
        </div>
        ${
          isOwner
            ? `
          <div class="story-actions">
            <button type="button" class="btn btn-secondary btn-sm js-edit-story" data-story-id="${story.id}">Edit</button>
            <button type="button" class="btn btn-danger-outline btn-sm js-delete-story" data-story-id="${story.id}">Delete</button>
          </div>
        `
            : ''
        }
      </div>
    </article>
  `;
}

function attachStoryCardHandlers(container) {
  container.querySelectorAll('.js-open-story').forEach((el) => {
    el.addEventListener('click', () => navigateTo('story', Number(el.dataset.storyId)));
  });

  container.querySelectorAll('.js-open-author').forEach((el) => {
    el.addEventListener('click', () => navigateTo('author', Number(el.dataset.authorId)));
  });

  container.querySelectorAll('.js-edit-story').forEach((el) => {
    el.addEventListener('click', () => {
      const story = findStoryById(el.dataset.storyId);
      if (story) openEditStoryModal(story);
    });
  });

  container.querySelectorAll('.js-delete-story').forEach((el) => {
    el.addEventListener('click', () => {
      const story = findStoryById(el.dataset.storyId);
      if (story) openDeleteStoryModal(story);
    });
  });
}

function renderFeedListOnly({ animate = false } = {}) {
  const listEl = document.getElementById('feed-story-list');
  if (!listEl) return;

  const filtered = getFilteredStories();

  if (state.loadingStories && state.stories.length === 0) {
    listEl.innerHTML = renderSkeletonCardsHtml(3);
    return;
  }

  if (state.storiesError && state.stories.length === 0) {
    listEl.innerHTML = `
      <div class="alert alert-error">
        <strong>Unable to load stories.</strong> ${escapeHtml(state.storiesError)}
      </div>
    `;
    return;
  }

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state">
        <h3>${state.stories.length === 0 ? 'No stories published yet' : 'No matching stories'}</h3>
        <p>${
          state.stories.length === 0
            ? 'Be the first to share a story or reflection with readers.'
            : 'Try another search term or clear your filter.'
        }</p>
        ${
          state.stories.length === 0
            ? '<button type="button" class="btn btn-primary" id="btn-empty-write">Write the First Story</button>'
            : ''
        }
      </div>
    `;
    const emptyBtn = document.getElementById('btn-empty-write');
    if (emptyBtn) emptyBtn.addEventListener('click', openNewStoryModal);
    return;
  }

  listEl.innerHTML = filtered
    .map((story, idx) => renderStoryCardHtml(story, true, idx, animate))
    .join('');
  attachStoryCardHandlers(listEl);
}

function renderFeedView() {
  const authors = getKnownAuthors().filter((item) => item.count > 0).slice(0, 6);
  const animateCards = shouldAnimateList;
  shouldAnimateList = false;

  els.main.innerHTML = `
    <div class="view-enter">
      <section class="page-header">
        <div>
          <div class="page-kicker">Community Journal</div>
          <h1 class="page-title">Recent Stories &amp; Essays</h1>
          <p class="page-subtitle">Read thoughtful writing from our community, or sign in to publish your own.</p>
        </div>
        <div class="toolbar-group">
          <button type="button" class="btn btn-secondary" id="btn-refresh-feed" ${state.loadingStories ? 'disabled' : ''}>
            <span class="btn-refresh-icon ${state.loadingStories ? 'is-spinning' : ''}" aria-hidden="true">&#8635;</span>
            <span>${state.loadingStories ? 'Refreshing...' : 'Refresh'}</span>
          </button>
          ${
            state.currentUser
              ? '<button type="button" class="btn btn-primary" id="btn-hero-write">Write a Story</button>'
              : '<button type="button" class="btn btn-primary" id="btn-hero-join">Join Postly</button>'
          }
        </div>
      </section>

      <div class="feed-grid">
        <div>
          <div class="feed-toolbar">
            <div class="search-box">
              <input
                type="search"
                class="input"
                id="feed-search-input"
                placeholder="Search stories by title, topic, or author..."
                value="${escapeHtml(state.searchQuery)}"
                aria-label="Search stories"
              />
            </div>
            <div class="toolbar-group">
              ${
                state.currentUser
                  ? `<button type="button" class="btn btn-sm ${state.onlyMyStories ? 'btn-primary' : 'btn-secondary'}" id="btn-only-mine">My Stories</button>`
                  : ''
              }
              <div class="segmented" role="group" aria-label="Sort order">
                <button type="button" class="${state.sortOrder === 'newest' ? 'active' : ''}" data-sort="newest">Newest</button>
                <button type="button" class="${state.sortOrder === 'oldest' ? 'active' : ''}" data-sort="oldest">Oldest</button>
              </div>
            </div>
          </div>

          <div class="story-list" id="feed-story-list"></div>
        </div>

        <aside class="sidebar">
          <div class="sidebar-card">
            <h3 class="sidebar-heading">${state.currentUser ? `Welcome, ${escapeHtml(state.currentUser.username)}` : 'Share Your Voice'}</h3>
            <p class="sidebar-copy">
              ${
                state.currentUser
                  ? 'Have an essay, note, or story in mind? Draft and publish whenever you are ready.'
                  : 'Create a free account to publish stories, build your writer profile, and manage your work.'
              }
            </p>
            ${
              state.currentUser
                ? '<button type="button" class="btn btn-primary btn-block" id="btn-sidebar-write">Write a Story</button>'
                : '<button type="button" class="btn btn-primary btn-block" id="btn-sidebar-signin">Sign In or Register</button>'
            }
          </div>

          <div class="sidebar-card sidebar-card--accent">
            <h3 class="sidebar-heading">Featured Writers</h3>
            ${
              authors.length === 0
                ? '<p class="sidebar-copy" style="margin-bottom: 0;">Writers appear here once stories are published.</p>'
                : `
              <div class="sidebar-authors">
                ${authors
                  .map(
                    ({ user, count }) => `
                  <button type="button" class="sidebar-author-btn js-sidebar-author" data-author-id="${user.id}">
                    <span class="sidebar-author-left">
                      ${renderAvatarHtml(user, 'sm', SERVICE_ORIGIN)}
                      <span class="sidebar-author-name">${escapeHtml(user.username)}</span>
                    </span>
                    <span class="sidebar-author-count">${count} ${count === 1 ? 'story' : 'stories'}</span>
                  </button>
                `
                  )
                  .join('')}
              </div>
            `
            }
          </div>
        </aside>
      </div>
    </div>
  `;

  renderFeedListOnly({ animate: animateCards });

  document.getElementById('btn-refresh-feed').addEventListener('click', async () => {
    const refreshBtn = document.getElementById('btn-refresh-feed');
    if (refreshBtn) {
      refreshBtn.disabled = true;
      const icon = refreshBtn.querySelector('.btn-refresh-icon');
      if (icon) icon.classList.add('is-spinning');
    }
    await loadStories({ showRefreshState: true });
  });

  const heroWrite = document.getElementById('btn-hero-write');
  if (heroWrite) heroWrite.addEventListener('click', openNewStoryModal);
  const heroJoin = document.getElementById('btn-hero-join');
  if (heroJoin) heroJoin.addEventListener('click', () => openAuthModal('register'));

  const sidebarWrite = document.getElementById('btn-sidebar-write');
  if (sidebarWrite) sidebarWrite.addEventListener('click', openNewStoryModal);
  const sidebarSignin = document.getElementById('btn-sidebar-signin');
  if (sidebarSignin) sidebarSignin.addEventListener('click', () => openAuthModal('login'));

  document.getElementById('feed-search-input').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderFeedListOnly({ animate: false });
  });

  const onlyMineBtn = document.getElementById('btn-only-mine');
  if (onlyMineBtn) {
    onlyMineBtn.addEventListener('click', () => {
      state.onlyMyStories = !state.onlyMyStories;
      shouldAnimateList = true;
      renderFeedView();
    });
  }

  document.querySelectorAll('.segmented button[data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sortOrder = btn.dataset.sort;
      shouldAnimateList = true;
      renderFeedView();
    });
  });

  document.querySelectorAll('.js-sidebar-author').forEach((btn) => {
    btn.addEventListener('click', () => navigateTo('author', Number(btn.dataset.authorId)));
  });
}

function renderStoryView() {
  const story = state.storyDetail;
  const isOwner = Boolean(state.currentUser && story && state.currentUser.id === story.user_id);

  els.main.innerHTML = `
    <div class="article-wrap view-enter">
      <div class="article-topbar">
        <button type="button" class="btn btn-ghost" id="btn-back-feed">&larr; Back to all stories</button>
        ${
          isOwner
            ? `
          <div class="toolbar-group">
            <button type="button" class="btn btn-secondary btn-sm" id="btn-detail-edit">Edit Story</button>
            <button type="button" class="btn btn-danger-outline btn-sm" id="btn-detail-delete">Delete Story</button>
          </div>
        `
            : ''
        }
      </div>

      ${
        state.storyError && !story
          ? `<div class="alert alert-error">${escapeHtml(state.storyError)}</div>`
          : state.loadingStory && !story
            ? renderSkeletonCardsHtml(1)
            : story
              ? `
            <article class="article-sheet">
              <div class="article-meta">
                Published ${escapeHtml(formatFullDate(story.date_posted))} &middot; ${escapeHtml(estimateReadingTime(story.content))} &middot; ${countWords(story.content)} words
              </div>
              <h1 class="article-title">${escapeHtml(story.title)}</h1>

              <div class="article-author-card">
                <button type="button" class="author-chip" id="btn-detail-author">
                  ${renderAvatarHtml(story.author, 'md', SERVICE_ORIGIN)}
                  <span>
                    <span class="author-chip-name" style="display: block;">${escapeHtml(story.author?.username || 'Writer')}</span>
                    <span class="story-meta">${escapeHtml(story.author?.email || 'Postly Author')}</span>
                  </span>
                </button>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-view-author-stories">More by this author</button>
              </div>

              <div class="article-body">
                ${formatArticleParagraphs(story.content)}
              </div>

              <div class="article-end-ornament" aria-hidden="true">&#10022; &#10022; &#10022;</div>
            </article>
          `
              : ''
      }
    </div>
  `;

  document.getElementById('btn-back-feed').addEventListener('click', () => navigateTo('feed'));

  if (story) {
    const authorId = story.author?.id ?? story.user_id;
    const authorTrigger = document.getElementById('btn-detail-author');
    const moreAuthorBtn = document.getElementById('btn-view-author-stories');
    if (authorTrigger) authorTrigger.addEventListener('click', () => navigateTo('author', authorId));
    if (moreAuthorBtn) moreAuthorBtn.addEventListener('click', () => navigateTo('author', authorId));
  }

  const editBtn = document.getElementById('btn-detail-edit');
  if (editBtn && story) editBtn.addEventListener('click', () => openEditStoryModal(story));

  const deleteBtn = document.getElementById('btn-detail-delete');
  if (deleteBtn && story) deleteBtn.addEventListener('click', () => openDeleteStoryModal(story));
}

function renderAuthorsListOnly({ animate = false } = {}) {
  const grid = document.getElementById('authors-grid-region');
  if (!grid) return;

  if (state.loadingStories && state.stories.length === 0) {
    grid.innerHTML = `<div class="authors-grid">${renderSkeletonCardsHtml(3)}</div>`;
    return;
  }

  const q = state.authorSearchQuery.trim().toLowerCase();
  const allAuthors = getKnownAuthors();
  const authors = allAuthors.filter(({ user }) => {
    if (!q) return true;
    return (
      (user.username || '').toLowerCase().includes(q) ||
      (user.email || '').toLowerCase().includes(q)
    );
  });

  if (authors.length === 0) {
    grid.innerHTML = `
      <div class="empty-state">
        <h3>${allAuthors.length === 0 ? 'No authors to show yet' : 'No matching authors'}</h3>
        <p>${
          allAuthors.length === 0
            ? 'Authors appear here as soon as their first story is published.'
            : 'Try searching with a different name.'
        }</p>
      </div>
    `;
    return;
  }

  const animClass = animate ? ' animate-stagger' : '';

  grid.innerHTML = `
    <div class="authors-grid">
      ${authors
        .map(
          ({ user, count }, idx) => `
        <div class="author-card${animClass}" style="--card-index: ${idx};">
          <div class="author-card-head">
            ${renderAvatarHtml(user, 'md', SERVICE_ORIGIN)}
            <div style="min-width: 0;">
              <h3 class="author-card-name">${escapeHtml(user.username)}</h3>
              ${user.email ? `<div class="author-card-email">${escapeHtml(user.email)}</div>` : '<div class="author-card-email">Community Author</div>'}
            </div>
          </div>
          <div class="story-footer" style="padding-top: 0.75rem;">
            <span class="story-meta">${count} ${count === 1 ? 'published story' : 'published stories'}</span>
            <button type="button" class="btn btn-secondary btn-sm js-view-author" data-author-id="${user.id}">
              View profile <span class="btn-arrow" aria-hidden="true">&rarr;</span>
            </button>
          </div>
        </div>
      `
        )
        .join('')}
    </div>
  `;

  grid.querySelectorAll('.js-view-author').forEach((btn) => {
    btn.addEventListener('click', () => navigateTo('author', Number(btn.dataset.authorId)));
  });
}

function renderAuthorsView() {
  const animateCards = shouldAnimateList;
  shouldAnimateList = false;

  els.main.innerHTML = `
    <div class="view-enter">
      <section class="page-header">
        <div>
          <div class="page-kicker">Directory</div>
          <h1 class="page-title">Authors on Postly</h1>
          <p class="page-subtitle">Browse writers in the community and explore their published work.</p>
        </div>
        <div style="min-width: 240px;">
          <input
            type="search"
            class="input"
            id="author-search-input"
            placeholder="Filter writers by name..."
            value="${escapeHtml(state.authorSearchQuery)}"
            aria-label="Filter writers"
          />
        </div>
      </section>

      <div id="authors-grid-region"></div>
    </div>
  `;

  renderAuthorsListOnly({ animate: animateCards });

  document.getElementById('author-search-input').addEventListener('input', (e) => {
    state.authorSearchQuery = e.target.value;
    renderAuthorsListOnly({ animate: false });
  });
}

function renderAuthorProfileView() {
  const profile = state.authorProfile;
  const animateCards = shouldAnimateList;
  shouldAnimateList = false;

  els.main.innerHTML = `
    <div class="view-enter">
      <div class="article-topbar">
        <button type="button" class="btn btn-ghost" id="btn-back-authors">&larr; All Authors</button>
      </div>

      ${
        state.authorError
          ? `<div class="alert alert-error">${escapeHtml(state.authorError)}</div>`
          : state.loadingAuthor && !profile
            ? renderSkeletonCardsHtml(2)
            : profile
              ? `
            <div class="author-banner">
              <div class="author-card-head">
                ${renderAvatarHtml(profile, 'lg', SERVICE_ORIGIN)}
                <div>
                  <h1 class="page-title" style="font-size: 1.88rem;">${escapeHtml(profile.username)}</h1>
                  <div class="story-meta" style="font-size: 0.94rem; margin-top: 0.2rem;">${escapeHtml(profile.email || 'Postly Author')}</div>
                </div>
              </div>
              <span class="badge-pill" style="font-size: 0.86rem; padding: 0.35rem 0.85rem;">
                ${state.authorStories.length} ${state.authorStories.length === 1 ? 'Story' : 'Stories'}
              </span>
            </div>

            <h2 class="section-heading" style="margin-bottom: 1rem;">Published Stories</h2>
            ${
              state.authorStories.length === 0
                ? `
              <div class="empty-state">
                <h3>No stories yet</h3>
                <p>${escapeHtml(profile.username)} has not published any stories yet.</p>
              </div>
            `
                : `
              <div class="story-list" id="author-posts-list">
                ${state.authorStories
                  .slice()
                  .sort((a, b) => (parseUtcDate(b.date_posted)?.getTime() || 0) - (parseUtcDate(a.date_posted)?.getTime() || 0))
                  .map((story, idx) => renderStoryCardHtml(story, false, idx, animateCards))
                  .join('')}
              </div>
            `
            }
          `
              : ''
      }
    </div>
  `;

  document.getElementById('btn-back-authors').addEventListener('click', () => navigateTo('authors'));
  const listEl = document.getElementById('author-posts-list');
  if (listEl) attachStoryCardHandlers(listEl);
}

function renderAccountView() {
  if (!state.currentUser) {
    els.main.innerHTML = `
      <div class="empty-state view-enter" style="max-width: 560px; margin: 2rem auto;">
        <h3>Sign in to your account</h3>
        <p>Sign in or create an account to update your profile, manage your stories, or change your password.</p>
        <div class="toolbar-group" style="justify-content: center;">
          <button type="button" class="btn btn-primary" id="btn-account-signin">Sign In</button>
          <button type="button" class="btn btn-secondary" id="btn-account-register">Create Account</button>
        </div>
      </div>
    `;
    document.getElementById('btn-account-signin').addEventListener('click', () => openAuthModal('login'));
    document.getElementById('btn-account-register').addEventListener('click', () => openAuthModal('register'));
    return;
  }

  const user = state.currentUser;
  const myStories = state.stories
    .filter((s) => s.user_id === user.id)
    .sort((a, b) => (parseUtcDate(b.date_posted)?.getTime() || 0) - (parseUtcDate(a.date_posted)?.getTime() || 0) || (b.id || 0) - (a.id || 0));

  els.main.innerHTML = `
    <div class="account-wrap view-enter">
      <section class="page-header" style="margin-bottom: 0.25rem;">
        <div>
          <div class="page-kicker">Account</div>
          <h1 class="page-title">My Account</h1>
          <p class="page-subtitle">Manage your profile details, password, and published stories.</p>
        </div>
        <button type="button" class="btn btn-primary" id="btn-account-write">Write a Story</button>
      </section>

      <section class="card card-pad">
        <div class="account-summary">
          ${renderAvatarHtml(user, 'lg', SERVICE_ORIGIN)}
          <div>
            <h2 style="margin: 0; font-family: var(--font-serif); font-size: 1.48rem;">${escapeHtml(user.username)}</h2>
            <div style="color: var(--ink-soft); font-size: 0.92rem;">${escapeHtml(user.email)}</div>
          </div>
        </div>

        <h3 class="section-heading">Profile Details</h3>
        <p class="section-desc">Update your display name, email address, or optional portrait file name.</p>
        <div id="profile-feedback"></div>

        <form class="form-stack" id="form-update-profile">
          <div class="form-two-col">
            <div class="field-group">
              <label class="field-label" for="acc-username">Username</label>
              <input class="input" id="acc-username" type="text" required value="${escapeHtml(user.username)}" />
            </div>
            <div class="field-group">
              <label class="field-label" for="acc-email">Email Address</label>
              <input class="input" id="acc-email" type="email" required value="${escapeHtml(user.email)}" />
            </div>
          </div>

          <div class="field-group">
            <label class="field-label" for="acc-image">
              <span>Profile Portrait</span>
              <span class="field-hint-right">Optional</span>
            </label>
            <input
              class="input"
              id="acc-image"
              type="text"
              placeholder="Leave blank to use your monogram initials"
              value="${escapeHtml(user.image_file || '')}"
            />
          </div>

          <div class="form-actions">
            <button type="submit" class="btn btn-primary" id="btn-save-profile">Save Changes</button>
          </div>
        </form>
      </section>

      <section class="card card-pad">
        <h3 class="section-heading">Change Password</h3>
        <p class="section-desc">Choose a new password with at least 8 characters.</p>
        <div id="password-feedback"></div>

        <form class="form-stack" id="form-change-password">
          ${renderPasswordFieldHtml({
            id: 'acc-current-pw',
            label: 'Current Password',
            autocomplete: 'current-password',
          })}
          <div class="form-two-col">
            ${renderPasswordFieldHtml({
              id: 'acc-new-pw',
              label: 'New Password',
              autocomplete: 'new-password',
              minlength: 8,
            })}
            ${renderPasswordFieldHtml({
              id: 'acc-confirm-pw',
              label: 'Confirm New Password',
              autocomplete: 'new-password',
              minlength: 8,
            })}
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-secondary" id="btn-change-pw">Update Password</button>
          </div>
        </form>
      </section>

      <section class="card card-pad">
        <h3 class="section-heading">My Stories (${myStories.length})</h3>
        <p class="section-desc">Review, edit, or remove your published stories.</p>
        ${
          myStories.length === 0
            ? '<p style="margin: 0; color: var(--ink-muted);">You have not published any stories yet.</p>'
            : `
          <div class="my-stories-list">
            ${myStories
              .map(
                (story) => `
              <div class="my-story-row">
                <div>
                  <div class="my-story-title js-acc-read" data-story-id="${story.id}">${escapeHtml(story.title)}</div>
                  <div class="story-meta">${escapeHtml(formatFullDate(story.date_posted))} &middot; ${escapeHtml(estimateReadingTime(story.content))}</div>
                </div>
                <div class="story-actions">
                  <button type="button" class="btn btn-secondary btn-sm js-acc-edit" data-story-id="${story.id}">Edit</button>
                  <button type="button" class="btn btn-danger-outline btn-sm js-acc-delete" data-story-id="${story.id}">Delete</button>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        `
        }
      </section>

      <section class="card card-pad danger-zone">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap;">
          <div>
            <h3 class="section-heading" style="color: var(--danger); margin-bottom: 0.2rem;">Close Account</h3>
            <p class="section-desc" style="margin-bottom: 0;">Permanently delete your account and all stories you have published.</p>
          </div>
          <button type="button" class="btn btn-danger-outline" id="btn-open-delete-account">Delete Account</button>
        </div>
      </section>
    </div>
  `;

  wirePasswordToggles(els.main);

  document.getElementById('btn-account-write').addEventListener('click', openNewStoryModal);

  document.getElementById('form-update-profile').addEventListener('submit', async (e) => {
    e.preventDefault();
    const feedback = document.getElementById('profile-feedback');
    const saveBtn = document.getElementById('btn-save-profile');
    feedback.innerHTML = '';

    const nextUsername = document.getElementById('acc-username').value.trim();
    const nextEmail = document.getElementById('acc-email').value.trim().toLowerCase();
    const nextImage = document.getElementById('acc-image').value.trim();

    if (!nextUsername) {
      feedback.innerHTML = '<div class="alert alert-error">Username cannot be empty.</div>';
      return;
    }

    const payload = {};
    if (nextUsername !== user.username) payload.username = nextUsername;
    if (nextEmail !== user.email.toLowerCase()) payload.email = nextEmail;
    if (nextImage !== (user.image_file || '')) payload.image_file = nextImage;

    if (Object.keys(payload).length === 0) {
      feedback.innerHTML = '<div class="alert alert-info">No changes to save.</div>';
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
    try {
      const updated = await postlyService.updateAccount(user.id, payload);
      state.currentUser = updated;
      state.stories = state.stories.map((s) => (s.user_id === updated.id ? { ...s, author: updated } : s));
      state.authorStories = state.authorStories.map((s) => (s.user_id === updated.id ? { ...s, author: updated } : s));
      if (state.storyDetail && state.storyDetail.user_id === updated.id) {
        state.storyDetail = { ...state.storyDetail, author: updated };
      }
      if (state.authorProfile && state.authorProfile.id === updated.id) {
        state.authorProfile = updated;
      }
      showToast('Profile updated.', 'success');
      render();
      const refreshedFeedback = document.getElementById('profile-feedback');
      if (refreshedFeedback) {
        refreshedFeedback.innerHTML = '<div class="alert alert-success">Your profile has been updated.</div>';
      }
    } catch (err) {
      if (handleExpiredSessionIfNeeded(err)) return;
      feedback.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Changes';
    }
  });

  document.getElementById('form-change-password').addEventListener('submit', async (e) => {
    e.preventDefault();
    const feedback = document.getElementById('password-feedback');
    const btn = document.getElementById('btn-change-pw');
    feedback.innerHTML = '';

    const currentPassword = document.getElementById('acc-current-pw').value;
    const newPassword = document.getElementById('acc-new-pw').value;
    const confirmPassword = document.getElementById('acc-confirm-pw').value;

    if (newPassword.length < 8) {
      feedback.innerHTML = '<div class="alert alert-error">New password must be at least 8 characters.</div>';
      return;
    }
    if (newPassword !== confirmPassword) {
      feedback.innerHTML = '<div class="alert alert-error">New passwords do not match.</div>';
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Updating...';
    try {
      await postlyService.changePassword({ current_password: currentPassword, new_password: newPassword });
      e.target.reset();
      feedback.innerHTML = '<div class="alert alert-success">Your password has been updated.</div>';
      showToast('Password updated.', 'success');
    } catch (err) {
      if (handleExpiredSessionIfNeeded(err)) return;
      feedback.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Update Password';
    }
  });

  document.querySelectorAll('.js-acc-read').forEach((el) => {
    el.addEventListener('click', () => navigateTo('story', Number(el.dataset.storyId)));
  });
  document.querySelectorAll('.js-acc-edit').forEach((el) => {
    el.addEventListener('click', () => {
      const story = findStoryById(el.dataset.storyId);
      if (story) openEditStoryModal(story);
    });
  });
  document.querySelectorAll('.js-acc-delete').forEach((el) => {
    el.addEventListener('click', () => {
      const story = findStoryById(el.dataset.storyId);
      if (story) openDeleteStoryModal(story);
    });
  });

  document.getElementById('btn-open-delete-account').addEventListener('click', openDeleteAccountModal);
}

/* ---------------- Modals ---------------- */

function openModal({ title, subtitle = '', wide = false, html }) {
  if (modalCloseTimer) {
    clearTimeout(modalCloseTimer);
    modalCloseTimer = null;
  }

  els.modalBackdrop.classList.remove('is-closing');
  els.modalTitle.textContent = title;
  if (subtitle) {
    els.modalSubtitle.textContent = subtitle;
    els.modalSubtitle.classList.remove('hidden');
  } else {
    els.modalSubtitle.textContent = '';
    els.modalSubtitle.classList.add('hidden');
  }
  els.modalDialog.classList.toggle('modal-wide', wide);
  els.modalBody.innerHTML = html;
  els.modalBackdrop.classList.remove('hidden');
  wirePasswordToggles(els.modalBody);

  const firstField = els.modalBody.querySelector('input, textarea');
  if (firstField) firstField.focus();
}

function closeModal() {
  if (els.modalBackdrop.classList.contains('hidden')) return;
  if (prefersReducedMotion()) {
    els.modalBackdrop.classList.add('hidden');
    els.modalBackdrop.classList.remove('is-closing');
    els.modalBody.innerHTML = '';
    return;
  }

  els.modalBackdrop.classList.add('is-closing');
  modalCloseTimer = setTimeout(() => {
    els.modalBackdrop.classList.add('hidden');
    els.modalBackdrop.classList.remove('is-closing');
    els.modalBody.innerHTML = '';
    modalCloseTimer = null;
  }, 180);
}

function openAuthModal(mode = 'login', initialResetCode = '', initialNotice = '') {
  if (mode === 'login') {
    openModal({
      title: 'Sign in to Postly',
      subtitle: 'Welcome back. Enter your username and password to continue.',
      html: `
        <div id="auth-feedback">${initialNotice ? `<div class="alert alert-success">${escapeHtml(initialNotice)}</div>` : ''}</div>
        <form class="form-stack" id="form-login">
          <div class="field-group">
            <label class="field-label" for="login-username">Username</label>
            <input class="input" id="login-username" type="text" autocomplete="username" required />
          </div>
          <div class="field-group">
            <label class="field-label" for="login-password">
              <span>Password</span>
              <button type="button" class="btn-link" id="link-forgot-pw" style="font-size: 0.82rem;">Forgot password?</button>
            </label>
            <div class="password-wrap">
              <input class="input" id="login-password" type="password" autocomplete="current-password" required />
              <button type="button" class="password-toggle" data-target="login-password" aria-label="Show password">Show</button>
            </div>
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="btn-auth-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary" id="btn-login-submit">Sign In</button>
          </div>
        </form>
        <div class="auth-switch">
          <span>New to Postly?</span>
          <button type="button" class="btn-link" id="link-to-register">Create an account</button>
        </div>
      `,
    });

    document.getElementById('btn-auth-cancel').addEventListener('click', closeModal);
    document.getElementById('link-to-register').addEventListener('click', () => openAuthModal('register'));
    document.getElementById('link-forgot-pw').addEventListener('click', () => openAuthModal('forgot'));

    document.getElementById('form-login').addEventListener('submit', async (e) => {
      e.preventDefault();
      const feedback = document.getElementById('auth-feedback');
      const submitBtn = document.getElementById('btn-login-submit');
      feedback.innerHTML = '';

      const username = document.getElementById('login-username').value.trim();
      const password = document.getElementById('login-password').value;

      if (!username) {
        feedback.innerHTML = '<div class="alert alert-error">Please enter your username.</div>';
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Signing in...';
      try {
        const session = await postlyService.signIn({ username, password });
        const user = await postlyService.getCurrentAccount(session.access_token);
        saveSession(session.access_token);
        state.currentUser = user;
        closeModal();
        showToast(`Welcome back, ${user.username}!`, 'success');
        render();
      } catch (err) {
        feedback.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Sign In';
      }
    });
  } else if (mode === 'register') {
    openModal({
      title: 'Create your account',
      subtitle: 'Join Postly to write and publish your own stories.',
      html: `
        <div id="auth-feedback"></div>
        <form class="form-stack" id="form-register">
          <div class="field-group">
            <label class="field-label" for="reg-username">Username</label>
            <input class="input" id="reg-username" type="text" autocomplete="username" placeholder="Choose a username" required />
          </div>
          <div class="field-group">
            <label class="field-label" for="reg-email">Email Address</label>
            <input class="input" id="reg-email" type="email" autocomplete="email" placeholder="you@example.com" required />
          </div>
          ${renderPasswordFieldHtml({
            id: 'reg-password',
            label: 'Password',
            meta: 'At least 8 characters',
            autocomplete: 'new-password',
            minlength: 8,
          })}
          ${renderPasswordFieldHtml({
            id: 'reg-confirm',
            label: 'Confirm Password',
            autocomplete: 'new-password',
            minlength: 8,
          })}
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="btn-auth-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary" id="btn-reg-submit">Create Account</button>
          </div>
        </form>
        <div class="auth-switch">
          <span>Already have an account?</span>
          <button type="button" class="btn-link" id="link-to-login">Sign in</button>
        </div>
      `,
    });

    document.getElementById('btn-auth-cancel').addEventListener('click', closeModal);
    document.getElementById('link-to-login').addEventListener('click', () => openAuthModal('login'));

    document.getElementById('form-register').addEventListener('submit', async (e) => {
      e.preventDefault();
      const feedback = document.getElementById('auth-feedback');
      const submitBtn = document.getElementById('btn-reg-submit');
      feedback.innerHTML = '';

      const username = document.getElementById('reg-username').value.trim();
      const email = document.getElementById('reg-email').value.trim().toLowerCase();
      const password = document.getElementById('reg-password').value;
      const confirm = document.getElementById('reg-confirm').value;

      if (!username) {
        feedback.innerHTML = '<div class="alert alert-error">Please choose a username.</div>';
        return;
      }
      if (password.length < 8) {
        feedback.innerHTML = '<div class="alert alert-error">Password must be at least 8 characters.</div>';
        return;
      }
      if (password !== confirm) {
        feedback.innerHTML = '<div class="alert alert-error">Passwords do not match.</div>';
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating account...';
      try {
        await postlyService.register({ username, email, password });
        const session = await postlyService.signIn({ username, password });
        const user = await postlyService.getCurrentAccount(session.access_token);
        saveSession(session.access_token);
        state.currentUser = user;
        closeModal();
        showToast(`Account created! Welcome, ${user.username}.`, 'success');
        render();
      } catch (err) {
        feedback.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Create Account';
      }
    });
  } else if (mode === 'forgot') {
    openModal({
      title: 'Reset your password',
      subtitle: 'Enter the email address connected to your account.',
      html: `
        <div id="auth-feedback"></div>
        <form class="form-stack" id="form-forgot">
          <div class="field-group">
            <label class="field-label" for="forgot-email">Email Address</label>
            <input class="input" id="forgot-email" type="email" autocomplete="email" placeholder="you@example.com" required />
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="btn-auth-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary" id="btn-forgot-submit">Send Instructions</button>
          </div>
        </form>
        <div class="auth-switch">
          <button type="button" class="btn-link" id="link-have-code">Already have a reset code?</button>
          <button type="button" class="btn-link" id="link-back-login">Back to Sign In</button>
        </div>
      `,
    });

    document.getElementById('btn-auth-cancel').addEventListener('click', closeModal);
    document.getElementById('link-back-login').addEventListener('click', () => openAuthModal('login'));
    document.getElementById('link-have-code').addEventListener('click', () => openAuthModal('reset'));

    document.getElementById('form-forgot').addEventListener('submit', async (e) => {
      e.preventDefault();
      const feedback = document.getElementById('auth-feedback');
      const submitBtn = document.getElementById('btn-forgot-submit');
      feedback.innerHTML = '';

      const email = document.getElementById('forgot-email').value.trim().toLowerCase();
      submitBtn.disabled = true;
      submitBtn.textContent = 'Sending...';
      try {
        const res = await postlyService.requestPasswordReset(email);
        feedback.innerHTML = `<div class="alert alert-success">${escapeHtml(
          res?.message || 'If an account exists with this email, you will receive password reset instructions.'
        )}</div>`;
      } catch (err) {
        feedback.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Send Instructions';
      }
    });
  } else if (mode === 'reset') {
    openModal({
      title: 'Choose a new password',
      subtitle: 'Enter your reset code and choose a new password.',
      html: `
        <div id="auth-feedback"></div>
        <form class="form-stack" id="form-reset">
          <div class="field-group">
            <label class="field-label" for="reset-code">Reset Code</label>
            <input class="input" id="reset-code" type="text" value="${escapeHtml(initialResetCode)}" required />
          </div>
          ${renderPasswordFieldHtml({
            id: 'reset-pw',
            label: 'New Password',
            meta: 'At least 8 characters',
            autocomplete: 'new-password',
            minlength: 8,
          })}
          ${renderPasswordFieldHtml({
            id: 'reset-confirm',
            label: 'Confirm New Password',
            autocomplete: 'new-password',
            minlength: 8,
          })}
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="btn-auth-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary" id="btn-reset-submit">Update Password</button>
          </div>
        </form>
        <div class="auth-switch">
          <span>Remembered your password?</span>
          <button type="button" class="btn-link" id="link-back-login">Back to Sign In</button>
        </div>
      `,
    });

    document.getElementById('btn-auth-cancel').addEventListener('click', closeModal);
    document.getElementById('link-back-login').addEventListener('click', () => openAuthModal('login'));

    document.getElementById('form-reset').addEventListener('submit', async (e) => {
      e.preventDefault();
      const feedback = document.getElementById('auth-feedback');
      const submitBtn = document.getElementById('btn-reset-submit');
      feedback.innerHTML = '';

      const code = document.getElementById('reset-code').value.trim();
      const newPassword = document.getElementById('reset-pw').value;
      const confirm = document.getElementById('reset-confirm').value;

      if (newPassword.length < 8) {
        feedback.innerHTML = '<div class="alert alert-error">Password must be at least 8 characters.</div>';
        return;
      }
      if (newPassword !== confirm) {
        feedback.innerHTML = '<div class="alert alert-error">Passwords do not match.</div>';
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Updating...';
      try {
        await postlyService.completePasswordReset({ token: code, new_password: newPassword });
        if (window.location.pathname === '/reset-password' || window.location.search.includes('token=')) {
          window.history.replaceState({}, '', '/#feed');
        }
        openAuthModal('login', '', 'Your password has been reset. You can now sign in.');
      } catch (err) {
        feedback.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Update Password';
      }
    });
  }
}

function openNewStoryModal() {
  if (!state.currentUser) {
    showToast('Please sign in to write a story.', 'info');
    openAuthModal('login');
    return;
  }
  openStoryEditorModal(null);
}

function openEditStoryModal(story) {
  openStoryEditorModal(story);
}

function openStoryEditorModal(story) {
  const isEditing = Boolean(story);
  openModal({
    title: isEditing ? 'Edit Story' : 'Write a New Story',
    subtitle: isEditing ? 'Refine your headline or text below.' : 'Share an essay, note, or story with Postly readers.',
    wide: true,
    html: `
      <div id="story-editor-feedback"></div>
      <form class="form-stack" id="form-story-editor">
        <div class="field-group">
          <label class="field-label" for="story-title-input">Headline</label>
          <input
            class="input"
            id="story-title-input"
            type="text"
            placeholder="Give your story a clear, memorable title..."
            value="${escapeHtml(story?.title || '')}"
            required
          />
        </div>

        <div class="field-group">
          <label class="field-label" for="story-content-input">
            <span>Story</span>
            <span class="field-hint-right" id="story-word-count">${countWords(story?.content || '')} words</span>
          </label>
          <textarea
            class="textarea"
            id="story-content-input"
            rows="10"
            placeholder="Begin writing here..."
            required
          >${escapeHtml(story?.content || '')}</textarea>
        </div>

        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="btn-editor-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary" id="btn-editor-submit">
            ${isEditing ? 'Save Changes' : 'Publish Story'}
          </button>
        </div>
      </form>
    `,
  });

  const contentInput = document.getElementById('story-content-input');
  const wordCountEl = document.getElementById('story-word-count');
  contentInput.addEventListener('input', () => {
    const words = countWords(contentInput.value);
    wordCountEl.textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
  });

  document.getElementById('btn-editor-cancel').addEventListener('click', closeModal);

  document.getElementById('form-story-editor').addEventListener('submit', async (e) => {
    e.preventDefault();
    const feedback = document.getElementById('story-editor-feedback');
    const submitBtn = document.getElementById('btn-editor-submit');
    feedback.innerHTML = '';

    const title = document.getElementById('story-title-input').value.trim();
    const content = contentInput.value.trim();
    if (!title || !content) {
      feedback.innerHTML = '<div class="alert alert-error">Please enter both a headline and story text.</div>';
      return;
    }

    if (isEditing) {
      const titleChanged = title !== story.title;
      const contentChanged = content !== story.content;
      if (!titleChanged && !contentChanged) {
        feedback.innerHTML = '<div class="alert alert-info">No changes to save.</div>';
        return;
      }
    }

    submitBtn.disabled = true;
    submitBtn.textContent = isEditing ? 'Saving...' : 'Publishing...';

    try {
      if (isEditing) {
        const titleChanged = title !== story.title;
        const contentChanged = content !== story.content;
        const updated =
          titleChanged && contentChanged
            ? await postlyService.replaceStory(story.id, {
                title,
                content,
              })
            : await postlyService.updateStory(story.id, titleChanged ? { title } : { content });
        state.stories = state.stories.map((s) => (s.id === updated.id ? updated : s));
        state.authorStories = state.authorStories.map((s) => (s.id === updated.id ? updated : s));
        if (state.storyDetail && state.storyDetail.id === updated.id) {
          state.storyDetail = updated;
        }
        closeModal();
        showToast('Your story has been updated.', 'success');
      } else {
        const created = await postlyService.publishStory({
          title,
          content,
          user_id: state.currentUser.id,
        });
        state.stories.unshift(created);
        if (state.authorProfile && state.authorProfile.id === state.currentUser.id) {
          state.authorStories.unshift(created);
        }
        shouldAnimateList = true;
        closeModal();
        showToast('Your story is now published.', 'success');
      }
      render();
    } catch (err) {
      if (handleExpiredSessionIfNeeded(err)) {
        closeModal();
        return;
      }
      feedback.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = isEditing ? 'Save Changes' : 'Publish Story';
    }
  });
}

function openDeleteStoryModal(story) {
  openModal({
    title: 'Delete this story?',
    subtitle: 'This action cannot be undone.',
    html: `
      <p style="margin: 0 0 1.25rem; color: var(--ink-soft);">
        Are you sure you want to permanently remove <strong>${escapeHtml(story.title)}</strong>?
      </p>
      <div class="form-actions">
        <button type="button" class="btn btn-secondary" id="btn-del-cancel">Keep Story</button>
        <button type="button" class="btn btn-danger" id="btn-del-confirm">Delete Story</button>
      </div>
    `,
  });

  document.getElementById('btn-del-cancel').addEventListener('click', closeModal);
  document.getElementById('btn-del-confirm').addEventListener('click', async () => {
    const confirmBtn = document.getElementById('btn-del-confirm');
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Deleting...';
    try {
      await postlyService.deleteStory(story.id);
      state.stories = state.stories.filter((s) => s.id !== story.id);
      state.authorStories = state.authorStories.filter((s) => s.id !== story.id);
      if (state.storyDetail && state.storyDetail.id === story.id) {
        state.storyDetail = null;
      }
      closeModal();
      showToast('Story deleted.', 'success');
      if (state.view === 'story' && state.selectedStoryId === story.id) {
        navigateTo('feed');
      } else {
        render();
      }
    } catch (err) {
      closeModal();
      if (handleExpiredSessionIfNeeded(err)) return;
      showToast(err.message || 'Could not delete story.', 'error');
    }
  });
}

function openDeleteAccountModal() {
  const user = state.currentUser;
  if (!user) return;

  openModal({
    title: 'Delete your account?',
    subtitle: 'All of your stories and profile details will be permanently removed.',
    html: `
      <div id="del-acc-feedback"></div>
      <p style="margin: 0 0 0.85rem; color: var(--ink-soft);">
        To confirm, type your username <strong>${escapeHtml(user.username)}</strong> below:
      </p>
      <input class="input" id="confirm-del-username" type="text" placeholder="${escapeHtml(user.username)}" />
      <div class="form-actions" style="margin-top: 1.15rem;">
        <button type="button" class="btn btn-secondary" id="btn-del-acc-cancel">Cancel</button>
        <button type="button" class="btn btn-danger" id="btn-del-acc-confirm" disabled>Permanently Delete</button>
      </div>
    `,
  });

  const input = document.getElementById('confirm-del-username');
  const confirmBtn = document.getElementById('btn-del-acc-confirm');
  input.addEventListener('input', () => {
    confirmBtn.disabled = input.value !== user.username;
  });

  document.getElementById('btn-del-acc-cancel').addEventListener('click', closeModal);
  confirmBtn.addEventListener('click', async () => {
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Deleting...';
    try {
      await postlyService.deleteAccount(user.id);
      const deletedId = user.id;
      saveSession(null);
      state.currentUser = null;
      state.onlyMyStories = false;
      state.stories = state.stories.filter((s) => s.user_id !== deletedId);
      state.authorStories = state.authorStories.filter((s) => s.user_id !== deletedId);
      if (state.storyDetail && state.storyDetail.user_id === deletedId) {
        state.storyDetail = null;
      }
      if (state.authorProfile && state.authorProfile.id === deletedId) {
        state.authorProfile = null;
      }
      closeModal();
      showToast('Your account has been deleted.', 'info');
      navigateTo('feed');
    } catch (err) {
      if (handleExpiredSessionIfNeeded(err)) {
        closeModal();
        return;
      }
      const fb = document.getElementById('del-acc-feedback');
      fb.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Permanently Delete';
    }
  });
}

/* ---------------- Initialization ---------------- */

els.modalCloseBtn.addEventListener('click', closeModal);
els.modalBackdrop.addEventListener('click', (e) => {
  if (e.target === els.modalBackdrop) {
    closeModal();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.modalBackdrop.classList.contains('hidden')) {
    closeModal();
  }
});

window.addEventListener('scroll', updateScrollUI, { passive: true });
window.addEventListener('resize', updateScrollUI, { passive: true });
window.addEventListener('hashchange', syncFromHash);

if (els.footerYear) {
  els.footerYear.textContent = String(new Date().getFullYear());
}

async function init() {
  syncFromHash();
  await Promise.all([loadStories(), restoreSession()]);

  const searchParams = new URLSearchParams(window.location.search);
  const hashQuery = window.location.hash.includes('?')
    ? new URLSearchParams(window.location.hash.split('?')[1])
    : null;
  const resetCode = searchParams.get('token') || (hashQuery ? hashQuery.get('token') : null);
  if (
    window.location.pathname === '/reset-password' ||
    window.location.hash.startsWith('#reset-password') ||
    resetCode
  ) {
    openAuthModal('reset', resetCode || '');
  }
}

init();
