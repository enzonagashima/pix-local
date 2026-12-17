import Fastify, { type FastifyInstance } from 'fastify';
import { Auth } from './auth.js';
import { Clock } from './clock.js';
import { loadConfig, type Config } from './config.js';
import { PixProblem, Problemas } from './errors.js';
import { JwsSigner } from './jws.js';
import { PAINEL_HTML } from './painel.js';
import { PixService } from './pix-service.js';
import { apiRoutes } from './routes/api.js';
import { simRoutes } from './routes/sim.js';
import { specVersion } from './spec.js';
import { Store } from './store.js';
import { WebhookDispatcher } from './webhooks.js';

export interface PixLocal {
  app: FastifyInstance;
  svc: PixService;
  store: Store;
  clock: Clock;
  config: Config;
}

export function buildApp(overrides: Partial<Config> = {}, opts: { logger?: boolean } = {}): PixLocal {
  const config = { ...loadConfig(), ...overrides };
  const store = new Store();
  const clock = new Clock();
  const auth = new Auth(config);
  const webhooks = new WebhookDispatcher(store, clock, config.webhook);
  const svc = new PixService(store, clock, config, webhooks);
  const jws = new JwsSigner(`http://${config.publicHost}/jwks`);

  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1024 * 1024 });

  // Formulário do /oauth/token (application/x-www-form-urlencoded), sem dependência extra.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, req, reply) => {
    let problema: PixProblem;
    if (error instanceof PixProblem) {
      problema = error;
    } else if (error.statusCode === 400 || error.code?.startsWith('FST_ERR_CTP')) {
      problema = Problemas.requisicaoInvalida(error.message);
    } else if (error.statusCode === 413) {
      problema = new PixProblem('RequisicaoInvalida', 413, 'Requisição muito grande.', error.message);
    } else {
      req.log.error(error);
      problema = new PixProblem('ServicoIndisponivel', 500, 'Erro interno.', 'Erro inesperado no emulador. Abra uma issue com os passos para reproduzir.');
    }
    return reply.code(problema.status).type('application/problem+json').send(problema.toJSON());
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).type('application/problem+json').send(Problemas.naoEncontrado().toJSON()),
  );

  app.post<{ Body: Record<string, string> | undefined }>('/oauth/token', async (req) =>
    auth.emitir(req.body ?? {}, req.headers.authorization),
  );

  // Payload do QR Code dinâmico: o app do pagador lê a URL do BR Code e busca este JWS.
  app.get<{ Params: { token: string } }>('/qr/:token', async (req, reply) =>
    reply.type('application/jose').send(jws.sign(svc.payloadPorToken(req.params.token))),
  );
  app.get('/jwks', async () => jws.jwks());

  app.get('/saude', async () => ({ status: 'ok', especificacao: specVersion(), agora: clock.now().toISOString() }));
  app.get('/', async (_req, reply) => reply.type('text/html; charset=utf-8').send(PAINEL_HTML));

  apiRoutes(app, svc, auth);
  simRoutes(app, { svc, store, clock, auth });

  app.addHook('onClose', async () => svc.aguardar());

  return { app, svc, store, clock, config };
}
