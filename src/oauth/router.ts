import { metadataHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/metadata.js';
import {
  createOAuthMetadata,
  mcpAuthRouter,
} from '@modelcontextprotocol/sdk/server/auth/router.js';
import express, { type Request, type RequestHandler, type Response, Router } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { auditAuth } from '../audit/audit.js';
import { clientKey } from '../auth/middleware.js';
import type { FailedAuthLimiter } from '../auth/rateLimiter.js';
import type { OAuthConfig } from '../config.js';
import type { Logger } from '../util/logger.js';
import { sendMessagePage, sendPassphrasePage } from './loginPage.js';
import { PopcornOAuthProvider } from './provider.js';
import { TokenSealer } from './sealer.js';

const RESOURCE_NAME = 'Popcorn movies, TV and streaming';

/**
 * INTERIM: the account id a passphrase sign-in carries until TMDb v4 approval replaces it. The
 * TMDb v4 sign-in work removes this and the passphrase.
 */
export const PASSPHRASE_ACCOUNT = 'passphrase';

export interface OAuthServer {
  /** Mount at the app root: metadata, /register, /authorize, /login and /token. */
  router: Router;
  provider: PopcornOAuthProvider;
  /** URL of the RFC 9728 protected resource metadata, for `WWW-Authenticate` on /mcp. */
  resourceMetadataUrl: string;
}

export interface OAuthServerOptions {
  config: OAuthConfig;
  isAllowed: (accountId: string) => boolean;
  limiter: FailedAuthLimiter;
  logger: Logger;
  now?: () => number;
}

const PassphraseForm = z.object({
  request: z.string().min(1).max(4096),
  passphrase: z.string().max(256).default(''),
});

/**
 * The server's own OAuth 2.1 authorization server. INTERIM sign-in: the server's passphrase. The
 * MCP SDK's router supplies the standard endpoints and metadata.
 */
export function createOAuthServer(options: OAuthServerOptions): OAuthServer {
  const { config, isAllowed, limiter, logger } = options;
  const issuer = new URL(config.publicUrl.origin);
  const resource = new URL('/mcp', issuer);

  const provider = new PopcornOAuthProvider({
    sealer: new TokenSealer(config.tokenKey),
    resource,
    redirectUris: config.redirectUris,
    isAllowed,
    logger,
    accessTokenTtlSeconds: config.accessTokenTtlSeconds,
    refreshTokenTtlSeconds: config.refreshTokenTtlSeconds,
    now: options.now,
  });

  // express-rate-limit, keyed the same way as our own limiter (App Service appends ports to IPs).
  const rateLimit = (limit: number) => ({
    limit,
    windowMs: 15 * 60 * 1000,
    keyGenerator: (req: Request) => clientKey(req),
    validate: false,
  });

  const metadata = createOAuthMetadata({ provider, issuerUrl: issuer });

  const router = Router();
  // RFC 9207: we send `iss` on every authorization response (see withIssuer), and say so. ChatGPT
  // only uses its stable callback URL for servers that do. Served ahead of the SDK's copy.
  router.use(
    '/.well-known/oauth-authorization-server',
    metadataHandler({ ...metadata, authorization_response_iss_parameter_supported: true }),
  );
  router.use('/authorize', withIssuer(issuer.href));
  router.use('/token', basicClientAuth);
  const loginDeps: LoginDeps = {
    provider,
    passphrase: digest(config.signInPassphrase),
    limiter,
    logger,
    issuer: issuer.href,
  };
  const form = express.urlencoded({ extended: false, limit: '16kb' });
  router.post('/login', form, passphraseHandler(loginDeps));
  router.use(
    mcpAuthRouter({
      provider,
      issuerUrl: issuer,
      resourceServerUrl: resource,
      resourceName: RESOURCE_NAME,
      authorizationOptions: { rateLimit: rateLimit(100) },
      tokenOptions: { rateLimit: rateLimit(100) },
      clientRegistrationOptions: { rateLimit: rateLimit(30), clientIdGeneration: false },
    }),
  );
  // Clients that ignore the WWW-Authenticate pointer probe the root path too.
  router.use(
    '/.well-known/oauth-protected-resource',
    metadataHandler({
      resource: resource.href,
      authorization_servers: [metadata.issuer],
      resource_name: RESOURCE_NAME,
    }),
  );

  return {
    router,
    provider,
    resourceMetadataUrl: new URL('/.well-known/oauth-protected-resource/mcp', issuer).href,
  };
}

/**
 * The SDK's /authorize sends error redirects without `iss`. RFC 9207 wants it on every response,
 * so add it to any redirect that lacks it.
 */
function withIssuer(issuer: string): RequestHandler {
  return (_req, res, next) => {
    const redirect = res.redirect.bind(res) as (status: number, url: string) => void;
    res.redirect = ((status: number, url: string) => {
      if (URL.canParse(url)) {
        const target = new URL(url);
        if (!target.searchParams.has('iss')) target.searchParams.set('iss', issuer);
        url = target.href;
      }
      redirect(status, url);
    }) as Response['redirect'];
    next();
  };
}

/**
 * Accept `client_secret_basic`-style client authentication at /token. Our clients are public, so
 * there is no secret to check, but some clients put the client_id in a Basic header rather than
 * the form body, where the SDK looks for it. Copy it across.
 */
const basicClientAuth: RequestHandler = (req, res, next) => {
  express.urlencoded({ extended: false, limit: '64kb' })(req, res, (error?: unknown) => {
    if (error !== undefined) {
      next(error);
      return;
    }
    const match = /^Basic[ \t]+([A-Za-z0-9+/]+={0,2})[ \t]*$/i.exec(
      req.headers.authorization ?? '',
    );
    const body: unknown = req.body;
    if (match?.[1] !== undefined && typeof body === 'object' && body !== null) {
      const decoded = Buffer.from(match[1], 'base64').toString('utf8');
      let clientId = '';
      try {
        clientId = decodeURIComponent(decoded.slice(0, Math.max(decoded.indexOf(':'), 0)));
      } catch {
        // Malformed escapes: leave the body alone and let the SDK reject the request.
      }
      const form = body as Record<string, unknown>;
      if (clientId !== '' && form.client_id === undefined) form.client_id = clientId;
    }
    next();
  });
};

interface LoginDeps {
  provider: PopcornOAuthProvider;
  /** SHA-256 of the sign-in passphrase, compared in constant time. */
  passphrase: Buffer;
  limiter: FailedAuthLimiter;
  logger: Logger;
  issuer: string;
}

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

const expired = (res: Response) =>
  sendMessagePage(
    res,
    400,
    'Sign-in link expired',
    'Go back to the app you were connecting and start again.',
  );

/** POST /login: check the passphrase, then hand the client its code. */
function passphraseHandler(deps: LoginDeps): RequestHandler {
  const { provider, limiter, logger } = deps;

  return (req: Request, res: Response) => {
    const key = clientKey(req);
    const retryAfterMs = limiter.retryAfterMs(key);
    if (retryAfterMs > 0) {
      auditAuth(logger, 'login_rate_limited', { ip: key });
      res.setHeader('Retry-After', String(Math.ceil(retryAfterMs / 1000)));
      sendMessagePage(res, 429, 'Too many attempts', 'Wait a few minutes, then try again.');
      return;
    }

    const form = PassphraseForm.safeParse(req.body);
    const request = form.success ? provider.openRequest(form.data.request) : undefined;
    if (!form.success || request === undefined) {
      expired(res);
      return;
    }

    if (!timingSafeEqual(digest(form.data.passphrase), deps.passphrase)) {
      limiter.recordFailure(key);
      auditAuth(logger, 'login_failed', { ip: key, step: 'passphrase' });
      sendPassphrasePage(res, 401, {
        request: form.data.request,
        redirectUri: request.r,
        clientName: request.n,
        error: "That passphrase isn't right.",
      });
      return;
    }

    auditAuth(logger, 'login', { ip: key, client: request.cid });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(303, provider.issueCode(request, { accountId: PASSPHRASE_ACCOUNT }, deps.issuer));
  };
}
