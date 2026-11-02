import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scenarios } from './scenarios.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;
const HOST = process.env.HOST || '127.0.0.1';
const PREP_SECONDS = Number(process.env.PREP_SECONDS || 3);
const BETWEEN_ROUNDS_MS = Number(process.env.BETWEEN_ROUNDS_MS || 6500);
const sessions = new Map();
const streams = new Set();
const cooldowns = new Map();
const processed = new Set();
const oauthStates = new Map();
let live = null;
let timer = null;

const id = () => crypto.randomUUID();
const now = () => Date.now();
const safeName = (s) => String(s || 'guest').replace(/[^\w-]/g, '').slice(0, 24) || 'guest';
function snapshot() {
  if (!live) return { session: null, participants: [], events: [], votes: {} };
  const { broadcaster, twitchConnection, ...publicSession } = live;
  return { session: { ...publicSession, scenario: live.scenario ? { ...live.scenario, answer: undefined } : null }, participants: [...live.participants.values()], events: live.events.slice(-12), votes: { ...live.votes } };
}
function broadcast(type = 'state', extra = {}) {
  const payload = `event: ${type}\ndata: ${JSON.stringify({ ...snapshot(), ...extra })}\n\n`;
  for (const res of streams) { try { res.write(payload); } catch { streams.delete(res); } }
}
function log(message, kind = 'info') {
  if (!live) return;
  live.events.push({ id: id(), at: now(), message: String(message).slice(0, 180), kind });
  live.events = live.events.slice(-60);
  broadcast();
}
function setPhase(phase) { live.phase = phase; live.updatedAt = now(); broadcast(); }
function chooseScenario() {
  const pool = scenarios.filter(s => !live.used.includes(s.title));
  const scenario = pool.length ? pool[Math.floor(Math.random() * pool.length)] : scenarios[Math.floor(Math.random() * scenarios.length)];
  live.used.push(scenario.title); return { ...scenario, id: id() };
}
function beginRound() {
  if (!live || live.phase !== 'active') return;
  if (live.round >= live.roundLimit) return finish();
  live.round += 1; live.scenario = live.nextScenario || chooseScenario(); live.nextScenario = null; live.teamHint = null; live.votes = {}; live.roundResult = null;
  live.deadline = now() + live.roundSeconds * 1000;
  log(`Security layer ${live.round}: ${live.scenario.layer} is under review. Vote A, B, or C.`);
  clearTimeout(timer); timer = setTimeout(() => resolveRound('deadline'), live.roundSeconds * 1000);
  broadcast('round');
}
function resolveRound(reason = 'deadline') {
  if (!live || live.phase !== 'active' || !live.scenario || live.roundResult) return;
  const counts = { A: 0, B: 0, C: 0 };
  for (const v of Object.values(live.votes)) counts[v]++;
  const top = Math.max(...Object.values(counts));
  const winners = ['A', 'B', 'C'].filter(k => counts[k] === top);
  const result = winners[0];
  const success = result === live.scenario.answer;
  live.integrity = Math.max(0, Math.min(100, live.integrity + (success ? 12 : -22)));
  live.score += success ? 100 + Math.max(0, Math.ceil((live.deadline - now()) / 1000)) : 0;
  live.roundResult = { counts, selected: result, success, answer: live.scenario.answer, explanation: live.scenario.explanation, reason };
  setPhase('resolution');
  log(success ? `Vault protected. ${live.scenario.explanation}` : `Layer breached. ${live.scenario.explanation}`, success ? 'success' : 'danger');
  if (live.integrity <= 0) { live.completedAt = now(); setPhase('defeat'); persistResult(); return; }
  if (live.round >= live.roundLimit) { live.completedAt = now(); setPhase(success ? 'victory' : 'defeat'); persistResult(); return; }
  clearTimeout(timer); timer = setTimeout(() => { if (live?.phase === 'resolution') { setPhase('active'); beginRound(); } }, BETWEEN_ROUNDS_MS);
}
function finish() { if (!live) return; clearTimeout(timer); live.completedAt = now(); setPhase(live.integrity > 0 ? 'victory' : 'defeat'); }
function persistResult() {
  if (!live || live.persisted) return;
  live.persisted = true;
  try {
    const dir = path.join(ROOT, '.data'); fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'results.jsonl'), JSON.stringify({ id: live.id, startedAt: new Date(live.createdAt).toISOString(), completedAt: new Date(live.completedAt || now()).toISOString(), phase: live.phase, mode: live.mode, difficulty: live.difficulty, rounds: live.round, integrity: live.integrity, score: live.score, participants: live.participants.size }) + '\n');
  } catch (e) { console.error('Could not save session result:', e.message); }
}
function createSession(config = {}) {
  if (live && !['completed', 'victory', 'defeat'].includes(live.phase)) throw new Error('End the current session before creating another.');
  try { live?.twitchConnection?.ws?.close(); } catch {}
  const difficulty = ['easy', 'standard', 'expert'].includes(config.difficulty) ? config.difficulty : 'standard';
  const configuredSeconds = Number(process.env.ROUND_SECONDS);
  live = { id: id(), phase: 'lobby', mode: 'community', difficulty, createdAt: now(), updatedAt: now(), round: 0, roundLimit: 3, roundSeconds: Number.isFinite(configuredSeconds) && configuredSeconds >= 1 && configuredSeconds <= 120 ? configuredSeconds : difficulty === 'expert' ? 22 : difficulty === 'easy' ? 35 : 28, deadline: null, integrity: 100, score: 0, participants: new Map(), votes: {}, events: [], scenario: null, roundResult: null, used: [], pausedPhase: null, source: 'local', broadcaster: null };
  log('A new vault session is ready. Chat can join with !join.');
  return snapshot();
}
function action(command, user, payload = {}, source = 'simulation') {
  if (!live) throw new Error('Create a session first.');
  user = safeName(user);
  const key = `${source}:${user}:${command}`;
  const last = cooldowns.get(key) || 0;
  const consumeCooldown = () => { if (now() - last < 900) throw new Error('Easy there. Wait a moment before another command.'); cooldowns.set(key, now()); };
  if (command === 'join') {
    consumeCooldown();
    live.participants.set(user.toLowerCase(), { name: user, joinedAt: now(), votes: 0, scans: 0 });
    log(`${user} joined the challenge.`, 'join'); broadcast(); return { ok: true, message: `${user} joined.` };
  }
  if (!live.participants.has(user.toLowerCase()) && source !== 'streamer') throw new Error('Join first with !join.');
  if (command === 'vote') {
    if (live.phase !== 'active' || !live.scenario) throw new Error('Voting is only open during an active challenge.');
    const choice = String(payload.choice || '').toUpperCase();
    if (!['A', 'B', 'C'].includes(choice)) throw new Error('Choose A, B, or C.');
    if (live.votes[user.toLowerCase()]) throw new Error('Your vote is already recorded for this round.');
    consumeCooldown();
    live.votes[user.toLowerCase()] = choice;
    const p = live.participants.get(user.toLowerCase()); p.votes++;
    log(`${user} cast a vote.`, 'vote'); broadcast(); return { ok: true, message: `Vote ${choice} counted.` };
  }
  if (command === 'scan' || command === 'hint') {
    if (live.phase !== 'active' || !live.scenario) throw new Error('Hints are available during an active challenge.');
    const p = live.participants.get(user.toLowerCase());
    if (p.scans >= 1) throw new Error('Your team has already used its clue this round.');
    consumeCooldown();
    p.scans++;
    const text = live.scenario.hint;
    live.teamHint = text; log(`${user} uncovered a clue: ${text}`, 'hint'); broadcast(); return { ok: true, message: text };
  }
  if (command === 'status') { consumeCooldown(); return { ok: true, message: live.phase === 'active' ? `Round ${live.round}/${live.roundLimit}; vault integrity ${live.integrity}%.` : `Session status: ${live.phase}.` }; }
  throw new Error('Unknown command. Try !join, !status, !vote A, or !hint.');
}
async function aiScenario() {
  if (!process.env.OPENAI_API_KEY) return null;
  const schema = { type: 'object', additionalProperties: false, required: ['title', 'layer', 'prompt', 'evidence', 'options', 'answer', 'explanation', 'hint'], properties: { title: { type: 'string' }, layer: { type: 'string', enum: ['Authentication', 'Access control', 'Encryption', 'Network perimeter', 'Intrusion detection', 'Recovery'] }, prompt: { type: 'string' }, evidence: { type: 'string' }, options: { type: 'array', items: { type: 'string' }, minItems: 3, maxItems: 3 }, answer: { type: 'string', enum: ['A', 'B', 'C'] }, explanation: { type: 'string' }, hint: { type: 'string' } } };
  try {
    const r = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'gpt-4.1-mini', input: 'Create one short, safe cybersecurity awareness scenario for a casual game show. No real targets or exploit instructions. The answer must model responsible defensive practice.', text: { format: { type: 'json_schema', name: 'vault_scenario', strict: true, schema } } }), signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(`OpenAI returned ${r.status}`);
    const data = await r.json(); const raw = data.output?.flatMap(x => x.content || []).find(x => x.type === 'output_text')?.text;
    const s = JSON.parse(raw); if (!s.title || s.options?.length !== 3 || !['A', 'B', 'C'].includes(s.answer)) throw new Error('Scenario did not pass validation.');
    return { ...s, id: id() };
  } catch (e) { console.error('Scenario generation failed:', e.message); return null; }
}
function twitchConnect(channel, account, reconnectUrl = null, migrated = false) {
  const url = reconnectUrl || 'wss://eventsub.wss.twitch.tv/ws';
  const ws = new WebSocket(url);
  const twitch = { ws, channel: channel.toLowerCase(), account, reconnect: null, closed: false };
  const previousConnection = live?.twitchConnection;
  live.twitchConnection = twitch;
  if (!migrated && previousConnection && previousConnection !== twitch) { try { previousConnection.ws.close(); } catch {} }
  ws.addEventListener('message', ev => {
    let message; try { message = JSON.parse(String(ev.data)); } catch { return; }
    const type = message.metadata?.message_type;
    if (type === 'session_welcome') {
      if (migrated) { log(`Twitch chat reconnected for ${channel}.`, 'twitch'); return; }
      const sessionId = message.payload?.session?.id;
      fetch('https://api.twitch.tv/helix/eventsub/subscriptions', { method: 'POST', headers: { Authorization: `Bearer ${account.token}`, 'Client-Id': process.env.TWITCH_CLIENT_ID, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'channel.chat.message', version: '1', condition: { broadcaster_user_id: account.userId, user_id: account.userId }, transport: { method: 'websocket', session_id: sessionId } }) })
        .then(async response => { if (!response.ok) throw new Error(`EventSub subscription failed (${response.status})`); log(`Connected to Twitch chat: ${channel}.`, 'twitch'); })
        .catch(error => log(`Twitch chat subscription failed: ${error.message}`, 'warning'));
    } else if (type === 'session_reconnect') {
      twitchConnect(channel, account, message.payload?.session?.reconnect_url, true);
    } else if (type === 'notification' && message.metadata?.subscription_type === 'channel.chat.message') {
      const event = message.payload?.event; const msgId = message.metadata?.message_id;
      if (!event?.message?.text || !event.chatter_user_name) return;
      if (msgId && processed.has(msgId)) return;
      if (msgId) { processed.add(msgId); if (processed.size > 3000) processed.clear(); }
      parseChat(event.chatter_user_name, event.message.text, 'twitch');
    } else if (type === 'session_revoke') log('Twitch revoked the chat subscription. Reconnect Twitch to continue.', 'warning');
  });
  ws.addEventListener('close', () => {
    if (!twitch.closed && live?.twitchConnection === twitch) {
      clearTimeout(twitch.reconnect); twitch.reconnect = setTimeout(async () => { if (live?.twitchConnection === twitch) { try { await refreshTwitch(account); twitchConnect(channel, account); } catch (e) { log(`Twitch reconnect failed: ${e.message}`, 'warning'); } } }, 3000);
    }
  });
}
async function refreshTwitch(account) {
  if (!account.refresh || account.expiresAt > now() + 60000) return;
  const r = await fetch('https://id.twitch.tv/oauth2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID, client_secret: process.env.TWITCH_CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: account.refresh }) });
  const data = await r.json(); if (!r.ok || !data.access_token) throw new Error('Twitch authorization expired. Reconnect your account.');
  account.token = data.access_token; account.refresh = data.refresh_token || account.refresh; account.expiresAt = now() + data.expires_in * 1000;
}
function parseChat(user, message, source) {
  const text = String(message).trim();
  if (!text.startsWith('!')) return;
  const [cmd, arg] = text.slice(1).split(/\s+/, 2);
  const map = { join: 'join', status: 'status', vote: 'vote', scan: 'scan', hint: 'hint' };
  if (!map[cmd?.toLowerCase()]) return;
  try { action(map[cmd.toLowerCase()], user, { choice: arg }, source); }
  catch (e) { if (source === 'simulation') throw e; log(`Command from ${safeName(user)} was not accepted.`, 'warning'); }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, PUBLIC_URL);
  const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
  const cookieKey = req.headers.cookie?.match(/(?:^|; )vault_session=([^;]+)/)?.[1];
  const authSession = sessions.get(cookieKey);
  if (url.pathname === '/events') { res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'access-control-allow-origin': 'same-origin' }); res.write(`event: state\ndata: ${JSON.stringify(snapshot())}\n\n`); streams.add(res); req.on('close', () => streams.delete(res)); return; }
  if (url.pathname.startsWith('/api/')) {
    if (process.env.NODE_ENV === 'production' && ['/api/session', '/api/session/start', '/api/session/pause', '/api/session/resume', '/api/session/end', '/api/twitch/connect'].includes(url.pathname) && !authSession) return send(401, { error: 'Streamer sign-in is required.' });
    if (process.env.NODE_ENV === 'production' && ['/api/action', '/api/simulate'].includes(url.pathname)) return send(403, { error: 'Simulation controls are only available in local development.' });
    let body = {}; try { if (['POST', 'PUT'].includes(req.method)) { let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 20000) throw new Error('Request is too large.'); } body = raw ? JSON.parse(raw) : {}; } } catch (e) { return send(400, { error: 'Invalid request body.' }); }
    try {
      if (req.method === 'GET' && url.pathname === '/api/state') return send(200, snapshot());
      if (req.method === 'GET' && url.pathname === '/api/health') return send(200, { ok: true, realtime: 'sse', twitchConfigured: !!(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET), aiConfigured: !!process.env.OPENAI_API_KEY });
      if (req.method === 'POST' && url.pathname === '/api/session') return send(201, createSession(body));
      if (req.method === 'POST' && url.pathname === '/api/session/start') {
        if (!live || live.phase !== 'lobby') throw new Error('A session in the lobby is required.');
        setPhase('preparation'); log(`The vault is warming up. Challenge begins in ${PREP_SECONDS} seconds.`); clearTimeout(timer); timer = setTimeout(async () => { if (live?.phase !== 'preparation') return; const ai = await aiScenario(); if (live?.phase !== 'preparation') return; if (ai) { live.nextScenario = ai; live.used.push(ai.title); } setPhase('active'); beginRound(); }, PREP_SECONDS * 1000); return send(200, snapshot());
      }
      if (req.method === 'POST' && url.pathname === '/api/session/pause') { if (!live || !['active', 'preparation'].includes(live.phase)) throw new Error('Only a running session can be paused.'); live.pausedPhase = live.phase; live.remaining = Math.max(0, live.deadline ? live.deadline - now() : 3000); clearTimeout(timer); setPhase('paused'); log('Session paused by the streamer.'); return send(200, snapshot()); }
      if (req.method === 'POST' && url.pathname === '/api/session/resume') { if (!live || live.phase !== 'paused') throw new Error('Session is not paused.'); const old = live.pausedPhase; setPhase(old === 'preparation' ? 'preparation' : 'active'); log('Session resumed.'); if (old === 'active' && live.scenario) { live.deadline = now() + live.remaining; timer = setTimeout(() => resolveRound(), live.remaining); } else if (old === 'preparation') { timer = setTimeout(async () => { if (live?.phase !== 'preparation') return; const ai = await aiScenario(); if (live?.phase !== 'preparation') return; if (ai) { live.nextScenario = ai; live.used.push(ai.title); } setPhase('active'); beginRound(); }, Math.max(100, live.remaining || PREP_SECONDS * 1000)); } return send(200, snapshot()); }
      if (req.method === 'POST' && url.pathname === '/api/session/end') { if (!live) throw new Error('No active session.'); clearTimeout(timer); setPhase('completed'); live.completedAt = now(); log('Session ended by the streamer.', 'info'); persistResult(); return send(200, snapshot()); }
      if (req.method === 'POST' && url.pathname === '/api/action') { const result = action(body.command, body.user, body); return send(200, { ...result, state: snapshot() }); }
      if (req.method === 'POST' && url.pathname === '/api/simulate') { if (!live) throw new Error('Create a session first.'); for (const n of ['Nova', 'PacketPilot', 'ByteRanger', 'Mira']) { if (!live.participants.has(n.toLowerCase())) action('join', n); } if (live.phase === 'active') { ['A', 'B', 'C', 'B'].forEach((choice, i) => { if (!live.votes[['Nova', 'PacketPilot', 'ByteRanger', 'Mira'][i].toLowerCase()]) { try { action('vote', ['Nova', 'PacketPilot', 'ByteRanger', 'Mira'][i], { choice }); } catch {} } }); } return send(200, snapshot()); }
      if (req.method === 'POST' && url.pathname === '/api/twitch/connect') { if (!live || !live.broadcaster?.userId) throw new Error('Connect your broadcaster account first.'); if (authSession && authSession.userId !== live.broadcaster.userId) throw new Error('Sign in to the Twitch account attached to this session.'); const { channel } = body; if (!channel || !/^[a-zA-Z0-9_]{3,25}$/.test(channel)) throw new Error('Enter a valid Twitch channel name.'); if (channel.toLowerCase() !== live.broadcaster.broadcaster) throw new Error('Use the channel connected to this Twitch account.'); await refreshTwitch(live.broadcaster); const check = await fetch('https://id.twitch.tv/oauth2/validate', { headers: { Authorization: `OAuth ${live.broadcaster.token}` } }); if (!check.ok) throw new Error('Twitch login expired. Reconnect your account.'); twitchConnect(channel, live.broadcaster); live.source = 'twitch'; return send(200, snapshot()); }
      return send(404, { error: 'Not found.' });
    } catch (e) { return send(400, { error: e.message || 'Request failed.' }); }
  }
  if (url.pathname === '/auth/twitch') {
    if (!process.env.TWITCH_CLIENT_ID || !process.env.TWITCH_CLIENT_SECRET) { res.writeHead(302, { location: '/?auth=not-configured' }); return res.end(); }
    const state = crypto.randomBytes(24).toString('hex'); oauthStates.set(state, now() + 600000);
    const redirect = new URL('https://id.twitch.tv/oauth2/authorize'); redirect.search = new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID, redirect_uri: process.env.TWITCH_REDIRECT_URI || `${PUBLIC_URL}/auth/twitch/callback`, response_type: 'code', scope: 'user:read:chat', state }).toString(); res.writeHead(302, { location: redirect }); return res.end();
  }
  if (url.pathname === '/auth/twitch/callback') {
    const state = url.searchParams.get('state'); const exp = oauthStates.get(state); oauthStates.delete(state);
    if (!exp || exp < now() || url.searchParams.has('error')) { res.writeHead(302, { location: '/?auth=failed' }); return res.end(); }
    try {
      const tokenResp = await fetch('https://id.twitch.tv/oauth2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID, client_secret: process.env.TWITCH_CLIENT_SECRET, code: url.searchParams.get('code'), grant_type: 'authorization_code', redirect_uri: process.env.TWITCH_REDIRECT_URI || `${PUBLIC_URL}/auth/twitch/callback` }) });
      const token = await tokenResp.json(); if (!token.access_token) throw new Error('Token exchange failed');
      const userResp = await fetch('https://api.twitch.tv/helix/users', { headers: { Authorization: `Bearer ${token.access_token}`, 'Client-Id': process.env.TWITCH_CLIENT_ID } }); const userData = await userResp.json(); const broadcaster = userData.data?.[0]; if (!broadcaster) throw new Error('Could not identify broadcaster');
      const key = crypto.randomBytes(32).toString('hex'); sessions.set(key, { broadcaster: broadcaster.login, userId: broadcaster.id, token: token.access_token, refresh: token.refresh_token, expiresAt: now() + token.expires_in * 1000 }); res.writeHead(302, { 'set-cookie': `vault_session=${key}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`, location: '/?auth=connected' }); return res.end();
    } catch { res.writeHead(302, { location: '/?auth=failed' }); return res.end(); }
  }
  if (url.pathname === '/api/twitch/status') { const key = req.headers.cookie?.match(/(?:^|; )vault_session=([^;]+)/)?.[1]; const session = sessions.get(key); return send(200, { connected: !!session, broadcaster: session?.broadcaster || null }); }
  if (url.pathname === '/api/twitch/attach' && req.method === 'POST') { const key = req.headers.cookie?.match(/(?:^|; )vault_session=([^;]+)/)?.[1]; const session = sessions.get(key); if (!session) return send(401, { error: 'Connect Twitch first.' }); if (!live) return send(400, { error: 'Create a session first.' }); if (!live.broadcaster || live.broadcaster.userId === session.userId) live.broadcaster = session; live.broadcasterName = session.broadcaster; broadcast(); return send(200, snapshot()); }
  if (url.pathname === '/auth/logout') { const key = req.headers.cookie?.match(/(?:^|; )vault_session=([^;]+)/)?.[1]; sessions.delete(key); res.writeHead(302, { 'set-cookie': 'vault_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0', location: '/' }); return res.end(); }
  const route = url.pathname === '/' || url.pathname === '/overlay' ? 'index.html' : url.pathname.slice(1);
  const file = path.resolve(ROOT, 'public', route); if (!file.startsWith(path.resolve(ROOT, 'public') + path.sep) && file !== path.resolve(ROOT, 'public', 'index.html')) { res.writeHead(403); return res.end(); }
  try { const data = fs.readFileSync(file); const ext = path.extname(file); const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' }; res.writeHead(200, { 'content-type': `${types[ext] || 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-cache' }); res.end(data); } catch { res.writeHead(404); res.end('Not found'); }
});
server.listen(PORT, HOST, () => console.log(`Chat vs. The Vault running at ${PUBLIC_URL}`));
