# Chat vs. The Vault

A live, Twitch-ready cybersecurity game show. A streamer hosts; chat makes decisions that protect or compromise a fictional vault. The game engine and deadlines run on the server. AI creates an optional first-round scenario; a deterministic scenario library keeps play working when AI is not configured.

## Run locally

Requirements: Node.js 20 or later. No package install is needed. The server binds to `127.0.0.1` by default so local development controls are not exposed to other computers.

```sh
cp .env.example .env
npm start
```

Open `http://localhost:3000`. Create a session, add test participants, then start the challenge. Use the built-in simulation control or enter participant names. The browser source is `http://localhost:3000/overlay`.

Audience commands: `!join`, `!status`, `!vote A`, `!vote B`, `!vote C`, `!hint` (also `!scan`). A viewer gets one vote per round. The server closes each vote when its deadline expires and breaks ties in A/B/C order. The community protects the vault by selecting the correct defensive response; a wrong response reduces vault integrity.

## Integrations

### Twitch

Create a Twitch application and set `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `TWITCH_REDIRECT_URI`, and `PUBLIC_URL`. Add the redirect URI in the Twitch developer console. Restart, choose **Connect Twitch**, then connect the same channel as the authorized broadcaster. The application uses the Authorization Code flow, validates the OAuth state, keeps the access token in an HttpOnly cookie-backed server session, refreshes tokens, and receives `channel.chat.message` through Twitch EventSub WebSockets using the `user:read:chat` scope. Credentials are never sent to the browser.

Actual Twitch chat requires valid developer credentials and a publicly reachable HTTPS deployment URL configured with Twitch. The connection path is implemented, but cannot be verified from this local environment without those credentials and a live channel. Local simulation is separate and labeled in the dashboard.

### OpenAI

Set `OPENAI_API_KEY` and optionally `OPENAI_MODEL` to enable schema-constrained scenario creation through the Responses API. The server validates the generated structure; the answer is omitted from client state and scoring remains deterministic. When OpenAI is unavailable, the game selects from `scenarios.mjs`.

## Architecture

- `server.mjs`: dependency-free Node HTTP server, authoritative session state machine, command validation, votes, deadlines, Twitch OAuth/EventSub, OpenAI Responses integration, SSE updates, and results persistence.
- `scenarios.mjs`: deterministic safe cybersecurity scenario library.
- `public/`: responsive streamer dashboard, chat simulation controls, and OBS browser-source overlay.
- `test/`: server-level end-to-end gameplay test using Node's built-in test runner.
- `.data/results.jsonl`: completed session summaries. The directory is ignored by Git. Raw chat messages are not retained.

Server-sent events synchronize clients and automatically reconnect when a browser connection returns. The server keeps the current session in memory; only completed summaries persist across restarts. This starter is intended for a single game host/process. For public multi-user production, add durable session storage, host authorization for control endpoints, HTTPS cookie enforcement, and a deployment that keeps the Node process and WebSocket connection alive.

## Configuration

Copy `.env.example` to `.env` and set only the integrations you want. `PORT` defaults to `3000`. Optional `ROUND_SECONDS`, `PREP_SECONDS`, and `BETWEEN_ROUNDS_MS` are intended for local QA and demonstrations.

## Verify

```sh
npm test
```

The integration test launches the server, creates a session, joins a participant, checks phase validation and answer secrecy, casts and rejects duplicate votes, and confirms that the game reaches a deterministic result.

## Deployment notes

Deploy this project as a Render Web Service using `render.yaml`, not as a static site. Render provides a persistent Node process, HTTPS, and the outgoing connection used by the Twitch EventSub client. Its `free` plan is included in the blueprint for a no-cost first deployment; use an always-on paid instance for a live Twitch session because an idle or restarted instance drops the in-memory session and the Twitch connection.

1. Push this repository to GitHub, then create a Render Blueprint from the repository.
2. Provide the four prompted secrets in Render: `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`, `TWITCH_REDIRECT_URI`, and `OPENAI_API_KEY`. `OPENAI_API_KEY` is optional; the deterministic scenario library works without it.
3. After Render provisions the service, copy its `https://…onrender.com` URL. Set `TWITCH_REDIRECT_URI` to `https://…onrender.com/auth/twitch/callback` in both Render and the Twitch Developer Console, then redeploy.
4. Open `https://…onrender.com`, sign in with Twitch, create a session, and connect the broadcaster's own channel. Put `https://…onrender.com/overlay` into OBS as a Browser Source.

Render injects the app's public URL into `PUBLIC_URL`; it also sets `PORT`. The app sets `HOST=0.0.0.0` in the Blueprint and uses `/api/health` as the health check. Streamer controls require Twitch sign-in in production and local simulation endpoints are disabled. No deployment URL or live integration is claimed until it has been configured and exercised.
