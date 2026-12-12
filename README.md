# Postly
A clean, classic publishing platform for reading and sharing stories and essays, built with async FastAPI, SQLAlchemy, JWT authentication, and a vanilla JS frontend.

---

## Features

- **Editorial Reading & Writing Experience** — Hash-routed single-page frontend (`frontend/`) with a story feed, distraction-free reading view (with reading progress bar, word count, and estimated reading time), author directory, and writer profile pages.
- **Feed Discovery & Filtering** — Search stories by title, content, or author, toggle **My Stories**, and sort by **Newest** or **Oldest**.
- **JWT Authentication & Security** — OAuth2 password-flow login (`POST /token`), JWT bearer tokens (`pyjwt`), and Argon2 password hashing (`pwdlib[argon2]`).
- **Password Reset & Account Management** — Forgot/reset password workflow using SHA-256-hashed, 60-minute expiring tokens delivered via async SMTP (`aiosmtplib`), plus in-app password changes, profile editing, and cascade account deletion.
- **Async SQLite Persistence** — Powered by `sqlalchemy` (`AsyncSession`) and `aiosqlite`, with automatic table creation on startup via FastAPI's lifespan handler.
- **Same-Origin Dev Proxy** — Includes both Python (`frontend/serve.py`) and Node.js (`frontend/dev-server.mjs`) static + reverse-proxy servers so the frontend and API run seamlessly on the same origin without CORS setup.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Backend** | Python >= 3.13, FastAPI (`fastapi[standard]`), Pydantic (`EmailStr`) |
| **Database** | SQLAlchemy 2 (async), `aiosqlite`, SQLite (`.postly`) |
| **Auth & Security** | `pyjwt`, `pwdlib[argon2]`, OAuth2 Bearer tokens |
| **Email** | `aiosmtplib` (STARTTLS), FastAPI `BackgroundTasks` |
| **Frontend** | Vanilla HTML, CSS, and ES Modules (`frontend/js/`) |
| **Tooling** | `uv` (`pyproject.toml`, `uv.lock`), Node.js (optional frontend dev server) |

---

## Project Structure

```text
Postly/
├── main.py                 # FastAPI app, lifespan DB setup, /me & /posts routes
├── database.py             # Async SQLAlchemy engine, session maker, and Base
├── models.py               # User, Post, and PasswordResetToken ORM models
├── schemas.py              # Pydantic request and response schemas
├── auth.py                 # Password hashing, JWT creation/verification, CurrentUser
├── email_utils.py          # Async SMTP email & password reset email helpers
├── routers/
│   ├── user.py             # Registration, login, profile, password reset endpoints
│   └── post.py             # Story CRUD endpoints
├── frontend/
│   ├── index.html          # App shell and modal layout
│   ├── css/styles.css      # Editorial styling
│   ├── js/
│   │   ├── app.js          # Views, state management, modals, routing
│   │   ├── api.js          # Fetch client and session token persistence
│   │   └── utils.js        # Formatting, reading time, avatars, escaping
│   ├── serve.py            # Python static + same-origin API proxy server
│   ├── dev-server.mjs      # Node.js static + same-origin API proxy server
│   └── package.json        # npm scripts for the Node.js dev server
├── pyproject.toml          # Python project metadata and dependencies
└── uv.lock                 # Locked dependency graph
```

---

## Getting Started

### Prerequisites

- **Python 3.13+**
- **[uv](https://docs.astral.sh/uv/)** (recommended) or `pip`
- **Node.js** *(optional, only if you prefer running the Node.js frontend dev server instead of `frontend/serve.py`)*

### 1. Install Dependencies

Using `uv`:

```bash
uv sync
```

### 2. Configure Environment Variables

Create a `.env` file in the project root with your JWT and SMTP settings:

```env
# JWT Configuration
secret_key=your-strong-random-secret-key
algorithm=your-algorithm
expire_min=expire-time

# SMTP Email Configuration (for password reset emails)
MAIL_SERVER=your-server
MAIL_PORT=your-mail-port
MAIL_USERNAME=your-smtp-username
MAIL_PASSWORD=your-smtp-password
MAIL_FROM=noreply@example.com
MAIL_USE_TLS=true

# Frontend base URL used in password reset links
FRONTEND_URL=http://127.0.0.1:3000
```

> **Note:** On startup, the backend creates the SQLite database file `.postly` in the project root if it does not already exist.

### 3. Run the Backend API

Start the FastAPI development server on port `8000`:

```bash
uv run fastapi dev main.py
```

Or with Uvicorn directly:

```bash
uv run uvicorn main:app --reload
```

Interactive API documentation is available at:
- Swagger UI: `http://127.0.0.1:8000/docs`
- ReDoc: `http://127.0.0.1:8000/redoc`

### 4. Run the Frontend

In a second terminal, start either the Python or Node.js frontend server (both serve on `http://127.0.0.1:3000` and proxy API requests to `http://127.0.0.1:8000`):

**Option A — Python proxy server:**

```bash
uv run python frontend/serve.py
```

**Option B — Node.js proxy server:**

```bash
npm --prefix frontend run dev
```

Then open **http://127.0.0.1:3000** in your browser.

#### Optional Frontend Environment Variables

| Variable | Server | Default | Description |
| --- | --- | --- | --- |
| `POSTLY_BACKEND` | Both | `http://127.0.0.1:8000` | Upstream FastAPI server URL |
| `POSTLY_FRONTEND_PORT` | `serve.py` | `3000` | Port for Python frontend server |
| `PORT` / `HOST` | `dev-server.mjs` | `3000` / `127.0.0.1` | Port and host for Node.js dev server |

---

## API Endpoints

### Authentication & Users

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/users` | No | Register a new user account |
| `POST` | `/token` | No | Authenticate with form credentials (`username`, `password`) and receive a JWT |
| `GET` | `/me` | Bearer | Get the currently authenticated user |
| `PATCH` | `/me/change-password` | Bearer | Change the current user's password |
| `POST` | `/api/users/forgot-password` | No | Send a password reset email with a 1-hour token |
| `POST` | `/api/users/reset-password` | No | Reset password using a valid reset token |
| `GET` | `/api/users/{user_id}` | No | Fetch a user's public profile |
| `PATCH` | `/api/users/{user_id}` | Bearer | Update own username, email, or `image_file` |
| `DELETE` | `/api/users/{user_id}` | Bearer | Delete own account and all associated stories |
| `GET` | `/api/users/{user_id}/posts` | No | List all stories published by a user |

### Stories / Posts

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/posts` | No | List all published stories with author details |
| `GET` | `/posts/{post_id}` | No | Retrieve a single story by ID |
| `POST` | `/api/posts` | Bearer | Publish a new story |
| `PUT` | `/posts/{post_id}` | Bearer | Replace/update a story (author only) |
| `PATCH` | `/posts/{post_id}` | Bearer | Partially update a story (author only) |
| `DELETE` | `/posts/{post_id}` | Bearer | Delete a story (author only) |
