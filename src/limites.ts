import type { FastifyInstance } from 'fastify';
import { PixProblem } from './errors.js';
import type { LimiteDeTaxa, PerfilBanco } from './perfis/tipos.js';

/**
 * Janela deslizante por rota+método. Usa o relógio real (não o virtual), porque limite de taxa
 * é sobre o ritmo das chamadas do seu sistema, não sobre a data das cobranças.
 */
export class LimitadorDeTaxa {
  private chamadas = new Map<string, number[]>();

  constructor(
    private readonly regras: LimiteDeTaxa[],
    private readonly homologacao: boolean,
    private readonly agora: () => number = Date.now,
  ) {}

  regra(metodo: string, rota: string): LimiteDeTaxa | undefined {
    return this.regras.find((r) => r.rota.test(rota) && (!r.metodos || r.metodos.includes(metodo)));
  }

  /** Registra a chamada; devolve os segundos de espera se o limite estourou. */
  registrar(metodo: string, rota: string): number | undefined {
    const regra = this.regra(metodo, rota);
    if (!regra) return undefined;
    const maximo = this.homologacao && regra.maximoHomologacao !== undefined ? regra.maximoHomologacao : regra.maximo;
    const chave = `${metodo} ${rota}`;
    const agora = this.agora();
    const recentes = (this.chamadas.get(chave) ?? []).filter((t) => agora - t < regra.janelaMs);
    if (recentes.length >= maximo) {
      this.chamadas.set(chave, recentes);
      return Math.max(1, Math.ceil((recentes[0]! + regra.janelaMs - agora) / 1000));
    }
    recentes.push(agora);
    this.chamadas.set(chave, recentes);
    return undefined;
  }

  reset(): void {
    this.chamadas.clear();
  }
}

export function aplicarLimites(app: FastifyInstance, perfil: PerfilBanco, limitador: LimitadorDeTaxa) {
  app.addHook('onRequest', async (req, reply) => {
    const rota = req.routeOptions.url;
    if (!rota || rota.startsWith('/_sim')) return; // rotas de simulação não têm limite
    const espera = limitador.registrar(req.method, rota);
    if (espera === undefined) return;
    reply.header('retry-after', String(espera));
    throw new PixProblem(
      'LimiteDeRequisicoes',
      429,
      'Muitas requisições.',
      `Limite de requisições do ${perfil.nome} atingido nesta rota. Tente de novo em ${espera} s.`,
    );
  });
}
