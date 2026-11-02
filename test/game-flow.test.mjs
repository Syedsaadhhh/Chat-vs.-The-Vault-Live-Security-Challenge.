import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';

async function freePort() {
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('complete server-authoritative session: join, vote, resolve, finish', async () => {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, PORT: String(port), PUBLIC_URL: `http://127.0.0.1:${port}`, PREP_SECONDS: '0.15', ROUND_SECONDS: '1', BETWEEN_ROUNDS_MS: '100', OPENAI_API_KEY: '' }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  const call = async (url, body) => {
    const response = await fetch(`${base}${url}`, { method: body === undefined ? 'GET' : 'POST', headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = await response.json(); return { response, json };
  };
  try {
    let ready = false;
    for (let i = 0; i < 80; i++) { try { ready = (await call('/api/health')).json.ok; if (ready) break; } catch {} await delay(50); }
    assert.equal(ready, true, 'server becomes ready');
    const created = await call('/api/session', { difficulty: 'easy' });
    assert.equal(created.response.status, 201); assert.equal(created.json.session.phase, 'lobby');
    const joined = await call('/api/action', { command: 'join', user: 'TestViewer' });
    assert.equal(joined.response.status, 200); assert.equal(joined.json.state.participants.length, 1);
    const earlyVote = await call('/api/action', { command: 'vote', user: 'TestViewer', choice: 'A' });
    assert.equal(earlyVote.response.status, 400, 'votes are rejected outside active rounds');
    await call('/api/session/start', {});
    let current;
    for (let i = 0; i < 80; i++) { current = (await call('/api/state')).json; if (current.session?.phase === 'active') break; await delay(50); }
    assert.equal(current.session.phase, 'active');
    assert.equal(typeof current.session.scenario.answer, 'undefined', 'correct answer stays server-side');
    const voted = await call('/api/action', { command: 'vote', user: 'TestViewer', choice: 'B' });
    assert.equal(voted.response.status, 200);
    const duplicate = await call('/api/action', { command: 'vote', user: 'TestViewer', choice: 'A' });
    assert.equal(duplicate.response.status, 400, 'duplicate vote is rejected');
    let terminal = false;
    for (let i = 0; i < 90; i++) { current = (await call('/api/state')).json; if (['victory', 'defeat'].includes(current.session?.phase)) { terminal = true; break; } await delay(100); }
    assert.equal(terminal, true, 'session deterministically reaches a final state');
    const result = await call('/api/session', { difficulty: 'standard' });
    assert.equal(result.response.status, 201, 'finished session can be replaced');
  } finally {
    child.kill();
  }
});

test('production mode protects streamer controls and disables the simulator', async () => {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', PUBLIC_URL: `http://127.0.0.1:${port}`, NODE_ENV: 'production' }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let i = 0; i < 80; i++) { try { ready = (await fetch(`${base}/api/health`)).ok; if (ready) break; } catch {} await delay(50); }
    assert.equal(ready, true);
    const create = await fetch(`${base}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const simulate = await fetch(`${base}/api/simulate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(create.status, 401);
    assert.equal(simulate.status, 403);
  } finally { child.kill(); }
});
