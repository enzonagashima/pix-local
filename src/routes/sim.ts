import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import type { Auth } from '../auth.js';
import type { Clock } from '../clock.js';
import type { PixService } from '../pix-service.js';
import type { Pagador, Store } from '../store.js';
import type { LimitadorDeTaxa } from '../limites.js';
import { PERFIS, type PerfilBanco } from '../perfis/index.js';
import { Problemas } from '../errors.js';

/**
 * Rotas de simulação, que não existem na API Pix: fazem o papel do pagador,
 * do relógio e do "banco por dentro". Ficam sob /_sim e não exigem token.
 */
export function simRoutes(app: FastifyInstance, deps: { svc: PixService; store: Store; clock: Clock; auth: Auth; perfil: PerfilBanco; limitador?: LimitadorDeTaxa }) {
  const { svc, store, clock, auth, perfil, limitador } = deps;

  const descrever = (p: PerfilBanco) => ({
    id: p.id,
    nome: p.nome,
    resumo: p.resumo,
    documentacao: p.documentacao,
    prefixo: p.rotas.prefixo,
    rotaToken: p.oauth.rota,
    validadeToken: p.oauth.expiresIn,
    requisitos: p.requisitos ?? [],
    manias: p.manias,
  });

  app.get('/_sim/perfil', async () => descrever(perfil));
  app.get('/_sim/perfis', async () => Object.values(PERFIS).map(descrever));

  app.post<{ Params: { txid: string }; Body: { valor?: string; infoPagador?: string; pagador?: Pagador } | undefined }>(
    '/_sim/cob/:txid/pagar',
    async (req, reply) => reply.code(201).send(svc.pixJson(svc.pagar(req.params.txid, req.body ?? {}))),
  );

  app.get<{ Params: { txid: string } }>('/_sim/cob/:txid/qrcode.svg', async (req, reply) => {
    const cob = svc.consultarCob(req.params.txid);
    const svg = await QRCode.toString(svc.pixCopiaECola(cob), { type: 'svg', margin: 1 });
    return reply.type('image/svg+xml').send(svg);
  });

  app.get('/_sim/cobs', async () =>
    [...store.cobs.values()].reverse().map((cob) => ({ ...svc.cobJson(cob), expirada: svc.expirada(cob) })),
  );

  app.get('/_sim/webhooks', async () => store.entregas);

  app.get('/_sim/relogio', async () => ({ agora: clock.now().toISOString(), deslocamentoSegundos: clock.offsetSeconds }));

  app.post<{ Body: { segundos?: number } | undefined }>('/_sim/relogio/avancar', async (req) => {
    const segundos = req.body?.segundos;
    if (typeof segundos !== 'number' || !Number.isFinite(segundos) || segundos < 0) {
      throw Problemas.simulacao(400, 'RelogioInvalido', 'Envie {"segundos": N} com N >= 0.');
    }
    clock.advance(segundos);
    return { agora: clock.now().toISOString(), deslocamentoSegundos: clock.offsetSeconds };
  });

  app.post('/_sim/reset', async (_req, reply) => {
    await svc.aguardar();
    store.reset();
    clock.reset();
    auth.reset();
    limitador?.reset();
    return reply.code(204).send();
  });
}
