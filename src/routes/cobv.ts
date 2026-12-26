import type { FastifyInstance } from 'fastify';
import type { Auth } from '../auth.js';
import type { CobvService } from '../cobv-service.js';
import type { ListQuery } from '../pix-service.js';

type P = { Params: { txid: string } };

/** Cobrança com vencimento: PUT/PATCH/GET /cobv/{txid} e GET /cobv. */
export function cobvRoutes(app: FastifyInstance, cobv: CobvService, auth: Auth) {
  app.put<P>('/cobv/:txid', { preHandler: auth.exigir('cobv.write') }, async (req, reply) =>
    reply.code(201).send(cobv.json(cobv.criar(req.body, req.params.txid).cobv)),
  );
  app.patch<P>('/cobv/:txid', { preHandler: auth.exigir('cobv.write') }, async (req) => cobv.json(cobv.revisar(req.params.txid, req.body)));
  app.get<P>('/cobv/:txid', { preHandler: auth.exigir('cobv.read') }, async (req) => cobv.json(cobv.consultar(req.params.txid)));
  app.get<{ Querystring: ListQuery }>('/cobv', { preHandler: auth.exigir('cobv.read') }, async (req) => cobv.listar(req.query));
}
