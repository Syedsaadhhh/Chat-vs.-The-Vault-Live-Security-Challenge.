# Hackathon submission draft

## Project

**Chat vs. The Vault** is a live security challenge where a streamer hosts and the audience collectively decides how to respond to short cybersecurity incidents. Each round presents evidence and three clear choices. Chat votes; the server resolves the vote at the deadline, updates vault integrity, and determines the result.

## Problem

Cybersecurity concepts are often presented as lectures or quizzes. Live streams offer an immediate way to make security decisions social, fast, and understandable, but audience participation needs clear rules and a reliable game engine.

## Solution

Chat vs. The Vault turns defensive security decisions into a short team challenge. Viewers join using `!join`, review clues, and vote using `!vote A`, `!vote B`, or `!vote C`. The streamer controls the session from a live dashboard, while an OBS browser source shows vault status and votes to the stream.

## What is new

- Real-time chat decisions change server-owned vault integrity and produce deterministic outcomes.
- Security incidents use practical defensive concepts and plain-language explanations.
- Scenario generation can use structured OpenAI output while deterministic scenarios keep the game usable without API access.
- Twitch EventSub chat and local simulation share the same validated game-command path, while simulated players remain labeled as simulation.

## Technical implementation

The application uses a dependency-free Node.js server, server-sent events for live dashboard and overlay updates, in-memory active game state, and append-only local result summaries. A small scenario library provides the offline fallback. Twitch sign-in uses the OAuth Authorization Code flow and chat notifications use EventSub WebSockets. OpenAI scenario generation uses the Responses API with a strict JSON schema. The server independently validates game actions and computes the outcome.

## Integrations and verification status

- **Local game loop:** verified with automated end-to-end tests for session creation, participant join, phase validation, voting, duplicate-vote rejection, answer secrecy, deadline resolution, and a terminal result.
- **Production control protection:** verified; streamer controls require Twitch sign-in and local simulation endpoints are disabled.
- **Twitch:** OAuth and EventSub implementation is present. A Twitch developer application and live authorized channel are required to verify the external connection; that verification has not been performed in this environment.
- **OpenAI:** optional structured scenario generation is implemented. An API key is required to verify generated responses; deterministic fallback is available without one.
- **Demo URL:** not deployed yet.

## Three-minute demo recording plan

1. **0:00–0:20 — Hook:** Show the dashboard and overlay together. Introduce the premise: “The streamer opens the vault. Chat decides if it survives.”
2. **0:20–0:45 — Set up:** Create a standard session. Point out the integrity meter, current phase, and OBS overlay.
3. **0:45–1:05 — Join:** Use the simulator to add the clearly labeled test community. Show the participant count and event feed.
4. **1:05–1:45 — Decide:** Start the challenge, read the incident and evidence, then cast votes from multiple simulated participants. Show live vote distribution.
5. **1:45–2:20 — Resolve:** Let the server deadline close voting. Show the selected response, explanation, integrity change, and synchronized overlay.
6. **2:20–2:45 — Replay value:** Show a second round or a different difficulty, then briefly show the streamer's pause and resume controls.
7. **2:45–3:00 — Build:** Explain that Twitch EventSub can replace simulated chat and OpenAI can supply validated scenarios, with a deterministic offline library as fallback.

Record the live Twitch and AI portions only after configuring credentials and confirming those connections. Do not present simulated users as live Twitch viewers.

## Links to complete before submission

- Repository: `https://github.com/Syedsaadhhh/Chat-vs.-The-Vault-Live-Security-Challenge`
- Demo URL: not available yet
- Demo video: not recorded yet
- Primary Codex session ID: add the ID supplied by the Codex task/session interface before submitting
