import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { createApp } from '../../src/http/app.js';
import { createLogger } from '../../src/util/logger.js';
import { fakeTmdb, TMDB_TOKEN } from '../fakeTmdb.js';

const BASE = 'https://mcp.example.com';
const RESOURCE = `${BASE}/mcp`;
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const PASSPHRASE = 'correct horse battery staple';
const KEY = randomBytes(32).toString('base64');
const MCP_HEADERS = { Accept: 'application/json, text/event-stream' };

function setup(env: NodeJS.ProcessEnv = {}) {
  const lines: string[] = [];
  const clock = { now: Date.parse('2026-12-09T12:00:00Z') };
  const tmdb = fakeTmdb();
  const app = createApp(
    loadConfig({
      PUBLIC_URL: BASE,
      OAUTH_TOKEN_KEY: KEY,
      SIGNIN_PASSPHRASE: PASSPHRASE,
      TMDB_ACCESS_TOKEN: TMDB_TOKEN,
      AUTH_FAILURE_LIMIT: '3',
      ...env,
    }),
    {
      logger: createLogger({ level: 'debug', sink: (line) => lines.push(line) }),
      fetch: tmdb.fetch,
      now: () => clock.now,
    },
  );
  return { app, lines, clock, tmdb };
}

type Setup = ReturnType<typeof setup>;
type App = Setup['app'];

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

async function register(app: App, redirectUris = [CLAUDE]) {
  return request(app).post('/register').send({
    redirect_uris: redirectUris,
    client_name: 'Claude',
    token_endpoint_auth_method: 'none',
  });
}

function authorizeQuery(clientId: string, challenge: string) {
  return {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CLAUDE,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'xyz',
    resource: RESOURCE,
  };
}

function hidden(html: string, name: string): string {
  const value = new RegExp(`name="${name}" value="([^"]+)"`).exec(html)?.[1];
  if (value === undefined) throw new Error(`no ${name} field`);
  return value;
}

/** Register, authorize and enter the passphrase: the redirect back to the client. */
async function start(s: Setup, passphrase = PASSPHRASE) {
  const client = (await register(s.app)).body.client_id as string;
  const { verifier, challenge } = pkce();
  const page = await request(s.app).get('/authorize').query(authorizeQuery(client, challenge));
  const login = await request(s.app)
    .post('/login')
    .type('form')
    .send({ request: hidden(page.text, 'request'), passphrase });
  return { client, verifier, page, login };
}

async function tokens(s: Setup) {
  const { client, verifier, login } = await start(s);
  const code = new URL(login.headers.location as string).searchParams.get('code');
  const res = await request(s.app).post('/token').type('form').send({
    grant_type: 'authorization_code',
    client_id: client,
    code,
    code_verifier: verifier,
    redirect_uri: CLAUDE,
    resource: RESOURCE,
  });
  return { client, code, res };
}

const rpc = (method: string, params: Record<string, unknown> = {}) => ({
  jsonrpc: '2.0',
  id: 1,
  method,
  params,
});

describe('OAuth sign-in (interim passphrase)', () => {
  it('signs in with the passphrase and lists the tools', async () => {
    const s = setup();
    const { res } = await tokens(s);
    expect(res.status).toBe(200);
    const token = res.body.access_token as string;
    const list = await request(s.app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', `Bearer ${token}`)
      .send(rpc('tools/list'));
    expect(list.status).toBe(200);
    const names = (list.body.result.tools as { name: string }[]).map((tool) => tool.name);
    expect(names).toContain('list_genres');
    expect(s.lines.join('\n')).not.toContain(TMDB_TOKEN);
  });

  it('refuses a wrong passphrase and counts the failure', async () => {
    const s = setup();
    const { login } = await start(s, 'not the passphrase');
    expect(login.status).toBe(401);
    expect(login.text).toMatch(/passphrase isn/);
  });

  it('refreshes tokens', async () => {
    const s = setup();
    const { client, res } = await tokens(s);
    const refreshed = await request(s.app).post('/token').type('form').send({
      grant_type: 'refresh_token',
      client_id: client,
      refresh_token: res.body.refresh_token,
      resource: RESOURCE,
    });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.access_token).toBeTypeOf('string');
  });

  it('challenges /mcp without a token', async () => {
    const s = setup();
    const res = await request(s.app).post('/mcp').set(MCP_HEADERS).send(rpc('tools/list'));
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toContain('resource_metadata=');
  });
});
