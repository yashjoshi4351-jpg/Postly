const SESSION_KEY = 'postly_session';

function resolveServiceOrigin() {
  const { protocol } = window.location;
  if (protocol === 'file:') {
    return 'http://127.0.0.1:8000';
  }
  return '';
}

export const SERVICE_ORIGIN = resolveServiceOrigin();

export function getSavedSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.access_token ? parsed.access_token : null;
  } catch {
    return null;
  }
}

export function saveSession(token) {
  try {
    if (!token) {
      localStorage.removeItem(SESSION_KEY);
    } else {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ access_token: token }));
    }
  } catch {
    // Ignore storage restrictions
  }
}

export class ServiceError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ServiceError';
    this.status = status;
  }
}

function normalizeFriendlyMessage(rawMessage, status, path) {
  const msg = String(rawMessage || '').trim();
  const lower = msg.toLowerCase();

  if (path === '/token' && status === 401) {
    return 'Incorrect username or password. Please try again.';
  }
  if (
    lower.includes('username already exist') ||
    lower.includes('user already exist') ||
    lower.includes('user akready exist')
  ) {
    return 'That username is already taken. Please choose another.';
  }
  if (lower.includes('email already exist') || lower.includes('email akready exist')) {
    return 'An account with this email address already exists.';
  }
  if (lower.includes('not authrised') || lower.includes('not authorised') || lower.includes('not authorized')) {
    return 'You do not have permission to make this change.';
  }
  if (lower.includes('invalid or expired token') || lower.includes('invaild or expired token')) {
    return 'This reset code is invalid or has expired.';
  }
  if (lower.includes('current password is incorrect')) {
    return 'Your current password is incorrect.';
  }
  if (lower.includes('invalid token')) {
    return 'Your session has expired. Please sign in again.';
  }

  return msg || 'Something went wrong. Please try again.';
}

function extractErrorMessage(data, status, path) {
  if (!data) {
    if (status === 401) return 'Please sign in to continue.';
    if (status === 403) return 'You do not have permission to perform this action.';
    if (status === 404) return 'The requested item could not be found.';
    if (status >= 500) return 'Unable to complete your request right now. Please try again.';
    return 'Something went wrong. Please try again.';
  }

  if (typeof data === 'string') {
    return normalizeFriendlyMessage(data, status, path);
  }

  if (Array.isArray(data.detail)) {
    return data.detail
      .map((item) => {
        const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : '';
        if (field && item.msg) {
          const label = String(field).replace(/_/g, ' ');
          return `${label.charAt(0).toUpperCase() + label.slice(1)}: ${item.msg}`;
        }
        return item.msg || 'Please check your input.';
      })
      .join(' ');
  }

  if (typeof data.detail === 'string') {
    return normalizeFriendlyMessage(data.detail, status, path);
  }
  if (typeof data.message === 'string') {
    return normalizeFriendlyMessage(data.message, status, path);
  }

  return 'Something went wrong. Please try again.';
}

async function sendRequest(path, options = {}) {
  const { method = 'GET', body, auth = false, token: explicitToken, isForm = false } = options;

  const headers = {
    Accept: 'application/json',
  };

  if (auth) {
    const token = explicitToken || getSavedSession();
    if (!token) {
      throw new ServiceError('Please sign in to continue.', 401);
    }
    headers.Authorization = `Bearer ${token}`;
  }

  let fetchBody;
  if (body !== undefined && body !== null) {
    if (isForm) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      fetchBody = body instanceof URLSearchParams ? body.toString() : String(body);
    } else {
      headers['Content-Type'] = 'application/json';
      fetchBody = JSON.stringify(body);
    }
  }

  let response;
  try {
    response = await fetch(`${SERVICE_ORIGIN}${path}`, {
      method,
      headers,
      body: fetchBody,
    });
  } catch {
    throw new ServiceError('Unable to connect right now. Please try again in a moment.', 0);
  }

  let data = null;
  if (response.status !== 204) {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        data = await response.json();
      } catch {
        data = null;
      }
    } else {
      const text = await response.text();
      data = text || null;
    }
  }

  if (!response.ok) {
    throw new ServiceError(extractErrorMessage(data, response.status, path), response.status);
  }

  return data;
}

export const postlyService = {
  register({ username, email, password }) {
    return sendRequest('/api/users', {
      method: 'POST',
      body: {
        username: String(username || '').trim(),
        email: String(email || '').trim().toLowerCase(),
        password,
      },
    });
  },

  signIn({ username, password }) {
    const form = new URLSearchParams();
    form.set('username', username);
    form.set('password', password);
    return sendRequest('/token', {
      method: 'POST',
      body: form,
      isForm: true,
    });
  },

  getCurrentAccount(token) {
    return sendRequest('/me', {
      method: 'GET',
      auth: true,
      token,
    });
  },

  getAuthor(userId) {
    return sendRequest(`/api/users/${encodeURIComponent(userId)}`);
  },

  updateAccount(userId, payload) {
    return sendRequest(`/api/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      auth: true,
      body: payload,
    });
  },

  deleteAccount(userId) {
    return sendRequest(`/api/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      auth: true,
    });
  },

  getAuthorStories(userId) {
    return sendRequest(`/api/users/${encodeURIComponent(userId)}/posts`);
  },

  requestPasswordReset(email) {
    return sendRequest('/api/users/forgot-password', {
      method: 'POST',
      body: { email: String(email || '').trim().toLowerCase() },
    });
  },

  completePasswordReset({ token, new_password }) {
    return sendRequest('/api/users/reset-password', {
      method: 'POST',
      body: { token, new_password },
    });
  },

  changePassword({ current_password, new_password }) {
    return sendRequest('/me/change-password', {
      method: 'PATCH',
      auth: true,
      body: { current_password, new_password },
    });
  },

  listStories() {
    return sendRequest('/posts');
  },

  getStory(postId) {
    return sendRequest(`/posts/${encodeURIComponent(postId)}`);
  },

  publishStory({ title, content, user_id }) {
    return sendRequest('/api/posts', {
      method: 'POST',
      auth: true,
      body: { title, content, user_id: Number(user_id) },
    });
  },

  replaceStory(postId, { title, content }) {
    return sendRequest(`/posts/${encodeURIComponent(postId)}`, {
      method: 'PUT',
      auth: true,
      body: { title, content },
    });
  },

  updateStory(postId, payload) {
    return sendRequest(`/posts/${encodeURIComponent(postId)}`, {
      method: 'PATCH',
      auth: true,
      body: payload,
    });
  },

  deleteStory(postId) {
    return sendRequest(`/posts/${encodeURIComponent(postId)}`, {
      method: 'DELETE',
      auth: true,
    });
  },
};
