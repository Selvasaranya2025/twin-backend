# Twin Backend — Social Connect API

Node.js + Express backend for Twinn's Social Connect feature. Lets a user link Facebook, Instagram, YouTube, TikTok, Vimeo, and Substack accounts, stores the connections in PostgreSQL, and exposes multistream RTMP setup for going live across platforms.

## Supported platforms

| Platform  | Auth method                              |
|-----------|-------------------------------------------|
| Facebook  | OAuth 2.0                                  |
| Instagram | OAuth 2.0                                  |
| YouTube   | OAuth 2.0 (Google)                         |
| TikTok    | OAuth 2.0                                  |
| Vimeo     | OAuth 2.0 (Basic Auth token exchange)      |
| Substack  | No OAuth available — connects via a verified public RSS feed URL instead of a token |

## Setup

### Prerequisites
- Node.js 18+
- A PostgreSQL database (local, or a Railway Postgres instance)

### Installation
```bash
git clone https://github.com/Selvasaranya2025/twin-backend.git
cd twin-backend
npm install
```

### Configure environment
Copy `.env.example` to `.env` and fill in real values:
```bash
cp .env.example .env
```

At minimum you need:
- `DATABASE_URL` — your Postgres connection string (use Railway's `DATABASE_PUBLIC_URL` for local dev against a Railway database, or leave empty and fill in `DB_HOST`/`DB_PORT`/`DB_NAME`/`DB_USER`/`DB_PASSWORD` instead for a local Postgres install)
- OAuth client ID/secret pairs for whichever platforms you're testing (Facebook, Instagram, YouTube, TikTok, Vimeo) — Substack needs none

### Set up the database
Run `database/setup.sql` against your Postgres instance (via `psql`, or Railway's Data → query editor) to create the `users`, `connections`, and `oauth_tokens` tables.

### Run the server
```bash
npm run dev
```
Server runs on `http://localhost:5000` by default (configurable via `PORT`).

## API Endpoints

### Connections
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/` | Health check |
| GET | `/connections?userId=1` | List all platforms connected for a user |
| POST | `/connections` | Save a connection (`{ userId, platform, accessToken }`) |
| DELETE | `/connections/:platform` | Disconnect a platform (`{ userId }` in body) |

### OAuth (Facebook, Instagram, YouTube, TikTok, Vimeo)
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/auth/:platform` | Get the OAuth authorize URL to redirect the user to |
| GET | `/auth/callback/:platform` | OAuth redirect target — exchanges the code for a token and saves it |
| GET | `/auth/instagram/verify` | Verifies and saves a pre-issued Instagram access token |

### Substack (no OAuth)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/auth/substack/connect` | Verifies a publication's public RSS feed (`{ userId, feedUrl }`) and saves the connection |

### Multistream
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/multistream/platforms?userId=1` | List connected platforms with token status |
| POST | `/multistream/start` | Start a live session across selected platforms (`{ userId, title, platforms }`) |
| POST | `/multistream/stop` | End all active live sessions for a user |
| GET | `/multistream/history?userId=1` | Recent live session history |

## Project structure

```
twin-backend/
├── routes/
│   ├── auth.js          → OAuth flows + Substack feed verification
│   ├── connections.js   → Save/read/delete connections
│   └── multistream.js   → RTMP live session setup per platform
├── database/
│   └── setup.sql        → Creates users, connections, oauth_tokens tables
├── db.js                → PostgreSQL pool (DATABASE_URL or DB_* fallback)
├── server.js             → Express app entry point
├── .env                  → Secret keys (not committed — see .env.example)
└── package.json
```

## Deployment

Deployed on Railway. The Postgres database and this backend run as separate services in the same Railway project — set all `.env` variables (especially `DATABASE_URL` and each platform's OAuth credentials) in the backend service's Variables tab, and set `RAILWAY_URL` to the backend's public domain so OAuth redirect URIs resolve correctly in production. Remember to also register the production callback URL (`https://<your-domain>/auth/callback/<platform>`) in each platform's developer console alongside the localhost one.