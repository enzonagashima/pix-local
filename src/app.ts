import Fastify, { type FastifyInstance } from 'fastify';
import { Auth } from './auth.js';
import { Clock } from './clock.js';
import { loadConfig, type Config } from './config.js';
import { PixProblem, Problemas } from './errors.js';
import { JwsSigner } from './jws.js';
import { aplicarLimites, LimitadorDeTaxa } from './limites.js';
import { PAINEL_HTML } from './painel.js';
import { obterPerfil, type PerfilBanco } from './perfis/index.js';
import { CobvService } from './cobv-service.js';
import { PixService } from './pix-service.js';
import { cobvRoutes } from './routes/cobv.js';
import { apiRoutes } from './routes/api.js';
import { simRoutes } from './routes/sim.js';
import { specVersion } from './spec.js';
import { Store } from './store.js';
import { WebhookDispatcher } from './webhooks.js';

export interface PixLocal {
  app: FastifyInstance;
  svc: PixService;
  cobv: CobvService;
  store: Store;
  clock: Clock;
  config: Config;
  perfil: PerfilBanco;
}

export type ConfigParcial = Partial<Omit<Config, 'webhook'>> & { webhook?: Partial<Config['webhook']> };

export function buildApp(overrides: ConfigParcial = {}, opts: { logger?: boolean } = {}): PixLocal {
  const base = loadConfig();
  const perfil = obterPerfil(overrides.perfil ?? base.perfil);
  const config: Config = { ...base, ...overrides, webhook: { ...base.webhook, ...overrides.webhook } };
  // A política de reenvio vem do perfil, a menos que tenha sido configurada (variável de ambiente ou override).
  const webhookConfig = {
    ...config.webhook,
    ...(overrides.webhook?.maxTentativas === undefined && process.env.PIX_LOCAL_WEBHOOK_TENTATIVAS === undefined && perfil.webhook.tentativas !== undefined && { maxTentativas: perfil.webhook.tentativas }),
    ...(overrides.webhook?.intervaloBaseMs === undefined && process.env.PIX_LOCAL_WEBHOOK_INTERVALO_MS === undefined && perfil.webhook.intervaloBaseMs !== undefined && { intervaloBaseMs: perfil.webhook.intervaloBaseMs }),
  };
  const store = new Store();
  const clock = new Clock();
  const auth = new Auth(config, perfil.oauth.expiresIn, perfil.oauth.escoposExtras, perfil.oauth.escopoObrigatorio, perfil.oauth.statusEscopoNegado, perfil.oauth.camposExtras);
  const webhooks = new WebhookDispatcher(store, clock, webhookConfig, perfil.webhook, { ...config.caos });
  const svc = new PixService(store, clock, config, webhooks, perfil);
  const cobv = new CobvService(store, clock, config, webhooks, svc);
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
    const { corpo, contentType } = perfil.erros.formatar(problema);
    return reply.code(problema.status).type(contentType).send(corpo);
  });

  app.setNotFoundHandler((_req, reply) => {
    const { corpo, contentType } = perfil.erros.formatar(Problemas.naoEncontrado());
    return reply.code(404).type(contentType).send(corpo);
  });

  const limitador = new LimitadorDeTaxa(perfil.limites ?? [], config.homologacao);
  if (config.limites) aplicarLimites(app, perfil, limitador);

  app.post<{ Body: Record<string, string> | undefined }>(perfil.oauth.rota, async (req, reply) =>
    reply.code(perfil.oauth.statusToken ?? 200).send(auth.emitir(req.body ?? {}, req.headers.authorization)),
  );

  // Payload do QR Code dinâmico: o app do pagador lê a URL do BR Code e busca este JWS.
  app.get<{ Params: { token: string } }>('/qr/:token', async (req, reply) =>
    reply.type('application/jose').send(jws.sign(svc.payloadPorToken(req.params.token))),
  );
  app.get<{ Params: { token: string }; Querystring: { DPP?: string; codMun?: string } }>('/qr/cobv/:token', async (req, reply) =>
    reply.type('application/jose').send(jws.sign(cobv.payload(req.params.token, req.query))),
  );
  app.get('/jwks', async () => jws.jwks());

  app.get('/saude', async () => ({ status: 'ok', especificacao: specVersion(), perfil: perfil.id, agora: clock.now().toISOString() }));
  app.get('/', async (_req, reply) => reply.type('text/html; charset=utf-8').send(PAINEL_HTML));

  // Rotas da API Pix sob o prefixo do banco (a spec não tem prefixo; bancos usam /v2, /pix/v2...).
  app.register(
    async (api) => {
      for (const requisito of perfil.requisitos ?? []) {
        api.addHook('onRequest', async (req) => {
          const valor = requisito.em === 'query'
            ? (req.query as Record<string, unknown>)[requisito.nome]
            : req.headers[requisito.nome.toLowerCase()];
          if (valor === undefined || valor === '') {
            throw new PixProblem('RequisicaoInvalida', requisito.status, 'Requisição inválida.', requisito.mensagem);
          }
        });
      }
      apiRoutes(api, svc, auth, perfil);
      if (!perfil.semCobv) cobvRoutes(api, cobv, auth);
      perfil.rotasExtras?.(api, { svc, store, auth, config, webhooks });
    },
    { prefix: perfil.rotas.prefixo },
  );
  simRoutes(app, { svc, store, clock, auth, perfil, limitador, webhooks, cobv });

  app.addHook('onClose', async () => svc.aguardar());

  return { app, svc, cobv, store, clock, config, perfil };
}
