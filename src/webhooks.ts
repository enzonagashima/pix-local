import type { Clock } from './clock.js';
import type { Config } from './config.js';
import type { PerfilBanco } from './perfis/index.js';
import type { Entrega, Store } from './store.js';

const MAX_ENTREGAS_GUARDADAS = 500;

/**
 * Caos controlado nas notificações, para testar o que costuma quebrar em produção:
 * webhook que chega atrasado, chega duas vezes ou chega fora de ordem.
 */
export interface Caos {
  /** Espera fixa antes de cada entrega. */
  atrasoMs: number;
  /** Probabilidade (0 a 1) de a mesma notificação ser entregue duas vezes. */
  duplicar: number;
  /** Espera extra aleatória entre 0 e este valor: notificações seguidas podem chegar invertidas. */
  desordemMs: number;
}

export const SEM_CAOS: Caos = { atrasoMs: 0, duplicar: 0, desordemMs: 0 };

/** Lê PIX_LOCAL_CAOS no formato "atraso=2000,duplicar=0.3,desordem=5000". */
export function lerCaos(texto: string | undefined): Caos {
  const caos = { ...SEM_CAOS };
  for (const parte of (texto ?? '').split(',').map((p) => p.trim()).filter(Boolean)) {
    const [nome, valor] = parte.split('=');
    const numero = Number(valor);
    if (!Number.isFinite(numero) || numero < 0) throw new Error(`PIX_LOCAL_CAOS: valor inválido em "${parte}"`);
    if (nome === 'atraso') caos.atrasoMs = numero;
    else if (nome === 'duplicar') caos.duplicar = Math.min(numero, 1);
    else if (nome === 'desordem') caos.desordemMs = numero;
    else throw new Error(`PIX_LOCAL_CAOS: opção desconhecida "${nome}" (use atraso, duplicar, desordem)`);
  }
  return caos;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Entrega notificações na URL que o perfil monta (na spec, `{webhookUrl}/pix`),
 * com novas tentativas e backoff exponencial. Todo o histórico fica visível em GET /_sim/webhooks.
 */
export class WebhookDispatcher {
  private emAndamento = new Set<Promise<void>>();

  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
    private readonly config: Config['webhook'],
    private readonly perfil: PerfilBanco['webhook'],
    public caos: Caos = { ...SEM_CAOS },
    private readonly aleatorio: () => number = Math.random,
  ) {}

  notificar(chave: string, corpo: unknown): Entrega | undefined {
    const webhook = this.store.webhooks.get(chave);
    if (!webhook) return undefined;
    const entrega = this.agendar(chave, webhook.webhookUrl, corpo, false);
    if (this.caos.duplicar > 0 && this.aleatorio() < this.caos.duplicar) this.agendar(chave, webhook.webhookUrl, corpo, true);
    return entrega;
  }

  private agendar(chave: string, webhookUrl: string, corpo: unknown, duplicada: boolean): Entrega {
    const webhook = { webhookUrl };

    const entrega: Entrega = {
      id: this.store.nextEntregaId(),
      url: this.perfil.montarUrl(webhook.webhookUrl),
      chave,
      corpo,
      status: 'pendente',
      tentativas: [],
      ...(duplicada && { duplicada: true }),
    };
    this.store.entregas.unshift(entrega);
    this.store.entregas.length = Math.min(this.store.entregas.length, MAX_ENTREGAS_GUARDADAS);

    const espera = this.caos.atrasoMs + (this.caos.desordemMs > 0 ? Math.floor(this.aleatorio() * this.caos.desordemMs) : 0);
    const tarefa = (espera > 0 ? sleep(espera).then(() => this.entregar(entrega)) : this.entregar(entrega)).finally(() => this.emAndamento.delete(tarefa));
    this.emAndamento.add(tarefa);
    return entrega;
  }

  private async entregar(entrega: Entrega): Promise<void> {
    for (let tentativa = 1; tentativa <= this.config.maxTentativas; tentativa += 1) {
      const registro: Entrega['tentativas'][number] = { horario: this.clock.now().toISOString() };
      entrega.tentativas.push(registro);
      try {
        const res = await fetch(entrega.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'user-agent': 'pix-local', ...this.perfil.cabecalhosEnviados },
          body: JSON.stringify(entrega.corpo),
          signal: AbortSignal.timeout(this.config.timeoutMs),
        });
        registro.status = res.status;
        if (res.ok) {
          entrega.status = 'entregue';
          return;
        }
        registro.erro = `HTTP ${res.status}`;
      } catch (error) {
        registro.erro = (error as Error).cause ? String((error as Error).cause) : (error as Error).message;
      }
      if (tentativa < this.config.maxTentativas) {
        const tabela = this.perfil.intervalosMinutos;
        const espera = tabela ? (tabela[tentativa] ?? tabela[tabela.length - 1]!) * this.config.intervaloBaseMs : this.config.intervaloBaseMs * 2 ** (tentativa - 1);
        await sleep(espera);
      }
    }
    entrega.status = 'falhou';
  }

  /** Espera as entregas em andamento terminarem (usado nos testes e no desligamento). */
  async aguardar(): Promise<void> {
    while (this.emAndamento.size > 0) await Promise.allSettled([...this.emAndamento]);
  }
}
