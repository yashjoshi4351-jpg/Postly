const MONOGRAM_PALETTES = [
  { bg: '#e8eef5', fg: '#1e3a5f' },
  { bg: '#f4e8ea', fg: '#7a2030' },
  { bg: '#e8f1ec', fg: '#246142' },
  { bg: '#f3ede2', fg: '#6e4a1b' },
  { bg: '#edeaf4', fg: '#493572' },
  { bg: '#e7f0f2', fg: '#1f5460' },
];

export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getInitials(name) {
  const clean = (name || 'U').trim();
  const parts = clean.split(/[\s_.-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function getMonogramPalette(name) {
  const str = String(name || 'User');
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return MONOGRAM_PALETTES[hash % MONOGRAM_PALETTES.length];
}

export function renderAvatarHtml(user, size = 'md', baseUrl = '') {
  const username = user?.username || 'Writer';
  const initials = escapeHtml(getInitials(username));
  const palette = getMonogramPalette(username);
  const sizeClass = size === 'lg' ? 'avatar-lg' : size === 'sm' ? 'avatar-sm' : '';
  const hasCustomImage = Boolean(user?.image_file && user?.image_path);
  const src = hasCustomImage
    ? (user.image_path.startsWith('http') ? user.image_path : `${baseUrl}${user.image_path}`)
    : '';

  if (hasCustomImage) {
    return `
      <span
        class="avatar ${sizeClass}"
        style="background-color: ${palette.bg}; color: ${palette.fg};"
        data-initials="${initials}"
        aria-label="${escapeHtml(username)}"
      >
        <img
          src="${escapeHtml(src)}"
          alt="${escapeHtml(username)}"
          onerror="const p=this.parentElement; p.textContent=p.dataset.initials || '?';"
        />
      </span>
    `;
  }

  return `
    <span
      class="avatar ${sizeClass}"
      style="background-color: ${palette.bg}; color: ${palette.fg};"
      aria-label="${escapeHtml(username)}"
    >${initials}</span>
  `;
}

export function parseUtcDate(isoString) {
  if (!isoString) return null;
  const raw = String(isoString).trim();
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const normalized = !hasTz && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(raw) ? `${raw}Z` : raw;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatShortDate(isoString) {
  const date = parseUtcDate(isoString);
  if (!date) return '';

  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins >= 0 && diffMins < 1) return 'Just now';
  if (diffMins >= 1 && diffMins < 60) return `${diffMins} min ago`;

  const diffHours = Math.floor(diffMins / 60);
  if (diffHours >= 1 && diffHours < 24) {
    return diffHours === 1 ? '1 hour ago' : `${diffHours} hours ago`;
  }

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays >= 1 && diffDays < 7) {
    return diffDays === 1 ? 'Yesterday' : `${diffDays} days ago`;
  }

  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatFullDate(isoString) {
  const date = parseUtcDate(isoString);
  if (!date) return '';
  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export function countWords(text) {
  return (text || '').trim().split(/\s+/).filter(Boolean).length;
}

export function estimateReadingTime(text) {
  const words = countWords(text);
  const minutes = Math.max(1, Math.ceil(words / 200));
  return `${minutes} min read`;
}

export function formatArticleParagraphs(content) {
  const text = (content || '').trim();
  if (!text) return '<p></p>';
  const blocks = text.split(/\n{2,}/);
  return blocks
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`)
    .join('');
}
