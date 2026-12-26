import type { FastifyInstance } from 'fastify';
import type { Auth } from '../auth.js';
import type { PerfilBanco } from '../perfis/tipos.js';
import type { CenarioDevolucao, ListQuery, PixService } from '../pix-service.js';
import { Problemas } from '../errors.js';

type P<T extends string> = { Params: Record<T, string> };

export const CABECALHO_CENARIO = 'x-pix-local-cenario';

/** Rotas da API Pix oficial (recebedor): /cob, /pix, devolução e /webhook. */
export function apiRoutes(app: FastifyInstance, svc: PixService, auth: Auth, perfil?: PerfilBanco) {
  // ----- Cobranças imediatas
  app.put<P<'txid'>>('/cob/:txid', { preHandler: auth.exigir('cob.write') }, async (req, reply) => {
    const { cob } = svc.criarCob(req.body, req.params.txid);
    return reply.code(201).send(svc.cobJson(cob));
  });

  app.post('/cob', { preHandler: auth.exigir('cob.write') }, async (req, reply) => {
    const { cob } = svc.criarCob(req.body);
    return reply.code(201).send(svc.cobJson(cob));
  });

  app.patch<P<'txid'>>('/cob/:txid', { preHandler: auth.exigir('cob.write') }, async (req) =>
    svc.cobJson(svc.revisarCob(req.params.txid, req.body)),
  );

  app.get<P<'txid'>>('/cob/:txid', { preHandler: auth.exigir('cob.read') }, async (req) =>
    svc.cobJson(svc.consultarCob(req.params.txid)),
  );

  app.get<{ Querystring: ListQuery }>('/cob', { preHandler: auth.exigir('cob.read') }, async (req) => {
    const { parametros, cobs } = svc.listarCobs(req.query);
    return { parametros, cobs: cobs.map((c) => svc.cobJson(c)) };
  });

  // ----- Pix recebidos e devoluções
  app.get<P<'e2eid'>>('/pix/:e2eid', { preHandler: auth.exigir('pix.read') }, async (req) =>
    svc.pixJson(svc.consultarPix(req.params.e2eid)),
  );

  app.get<{ Querystring: ListQuery }>('/pix', { preHandler: auth.exigir('pix.read') }, async (req) => svc.listarPix(req.query));

  app.put<P<'e2eid' | 'id'>>('/pix/:e2eid/devolucao/:id', { preHandler: auth.exigir('pix.write') }, async (req, reply) => {
    const cenario = req.headers[CABECALHO_CENARIO];
    if (cenario !== undefined && cenario !== 'nao-realizado') {
      throw Problemas.requisicaoInvalida(`Cenário desconhecido no cabeçalho ${CABECALHO_CENARIO}: use nao-realizado.`);
    }
    const devolucao = svc.solicitarDevolucao(req.params.e2eid, req.params.id, req.body, cenario as CenarioDevolucao);
    return reply.code(201).send(devolucao);
  });

  app.get<P<'e2eid' | 'id'>>('/pix/:e2eid/devolucao/:id', { preHandler: auth.exigir('pix.read') }, async (req) =>
    svc.consultarDevolucao(req.params.e2eid, req.params.id),
  );

  // ----- Webhooks
  app.put<P<'chave'>>('/webhook/:chave', { preHandler: auth.exigir('webhook.write') }, async (req, reply) => {
    svc.configurarWebhook(req.params.chave, req.body, req.headers);
    return reply.code(perfil?.webhook.statusCadastro ?? 200).send(); // a spec documenta 200 sem corpo (e 204 só no DELETE)
  });

  app.get<P<'chave'>>('/webhook/:chave', { preHandler: auth.exigir('webhook.read') }, async (req) =>
    svc.consultarWebhook(req.params.chave),
  );

  app.delete<P<'chave'>>('/webhook/:chave', { preHandler: auth.exigir('webhook.write') }, async (req, reply) => {
    svc.removerWebhook(req.params.chave);
    return reply.code(204).send();
  });

  app.get<{ Querystring: ListQuery }>('/webhook', { preHandler: auth.exigir('webhook.read') }, async (req) =>
    svc.listarWebhooks(req.query),
  );
}
