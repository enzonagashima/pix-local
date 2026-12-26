import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from './config.js';
import { PixProblem, Problemas } from './errors.js';

export const ESCOPOS = ['cob.read', 'cob.write', 'cobv.read', 'cobv.write', 'pix.read', 'pix.write', 'webhook.read', 'webhook.write', 'payloadlocation.read'] as const;
export type Escopo = (typeof ESCOPOS)[number];


const iguais = (a: string, b: string) => {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
};

/** OAuth2 client_credentials, como os PSPs exigem (sem o mTLS, que fica fora do escopo — ver DECISOES D3). */
export class Auth {
  private tokens = new Map<string, { escopos: Set<string>; expiraEm: number }>();

  constructor(
    private readonly config: Config,
    /** Validade do token em segundos; cada banco tem a sua (ver perfis). */
    private readonly validadeSegundos = 3600,
    private readonly escoposExtras: string[] = [],
    private readonly escopoObrigatorio = false,
    private readonly statusEscopoNegado = 403,
    private readonly camposExtras?: () => Record<string, unknown>,
  ) {}

  emitir(body: Record<string, string | undefined>, authorization?: string) {
    let clientId = body.client_id;
    let clientSecret = body.client_secret;
    if (authorization?.startsWith('Basic ')) {
      const [id, ...resto] = Buffer.from(authorization.slice(6), 'base64').toString('utf8').split(':');
      clientId = id;
      clientSecret = resto.join(':');
    }
    if (body.grant_type !== 'client_credentials') {
      throw new PixProblem('RequisicaoInvalida', 400, 'Requisição inválida.', 'grant_type deve ser client_credentials.');
    }
    if (!clientId || !clientSecret || !iguais(clientId, this.config.clientId) || !iguais(clientSecret, this.config.clientSecret)) {
      throw new PixProblem('AcessoNegado', 401, 'Não autenticado.', 'client_id ou client_secret inválidos.');
    }
    if (this.escopoObrigatorio && !body.scope) {
      throw new PixProblem('RequisicaoInvalida', 400, 'Requisição inválida.', 'O parâmetro scope é obrigatório neste banco.');
    }
    const pedidos = (body.scope ?? ESCOPOS.join(' ')).split(/\s+/).filter(Boolean);
    const invalidos = pedidos.filter((e) => !(ESCOPOS as readonly string[]).includes(e) && !this.escoposExtras.includes(e));
    if (invalidos.length) {
      throw new PixProblem('RequisicaoInvalida', 400, 'Requisição inválida.', `Escopos não suportados: ${invalidos.join(', ')}.`);
    }
    const token = randomBytes(24).toString('base64url');
    this.tokens.set(token, { escopos: new Set(pedidos), expiraEm: Date.now() + this.validadeSegundos * 1000 });
    return { access_token: token, token_type: 'Bearer', expires_in: this.validadeSegundos, scope: pedidos.join(' '), ...this.camposExtras?.() };
  }

  /** preHandler do Fastify que exige token com o escopo da operação. */
  exigir(escopo: Escopo) {
    return async (req: FastifyRequest, _reply: FastifyReply) => {
      if (this.config.authDisabled) return;
      const header = req.headers.authorization ?? '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : '';
      const sessao = this.tokens.get(token);
      if (!sessao || sessao.expiraEm < Date.now()) throw Problemas.naoAutenticado();
      if (!sessao.escopos.has(escopo)) {
        const problema = Problemas.acessoNegado(`O token não tem o escopo ${escopo}, exigido por esta operação.`);
        if (this.statusEscopoNegado !== 403) throw new PixProblem(problema.tipo, this.statusEscopoNegado, problema.title, problema.detail);
        throw problema;
      }
    };
  }

  reset() {
    this.tokens.clear();
  }
}
