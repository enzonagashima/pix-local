import type { Clock } from './clock.js';
import type { Config } from './config.js';
import type { Entrega, Store } from './store.js';

const MAX_ENTREGAS_GUARDADAS = 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Entrega notificações em `{webhookUrl}/pix`, como manda a especificação,
 * com novas tentativas e backoff exponencial. Todo o histórico fica visível em GET /_sim/webhooks.
 */
export class WebhookDispatcher {
  private emAndamento = new Set<Promise<void>>();

  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
    private readonly config: Config['webhook'],
  ) {}

  notificar(chave: string, corpo: unknown): Entrega | undefined {
    const webhook = this.store.webhooks.get(chave);
    if (!webhook) return undefined;

    const entrega: Entrega = {
      id: this.store.nextEntregaId(),
      url: `${webhook.webhookUrl.replace(/\/+$/, '')}/pix`,
      chave,
      corpo,
      status: 'pendente',
      tentativas: [],
    };
    this.store.entregas.unshift(entrega);
    this.store.entregas.length = Math.min(this.store.entregas.length, MAX_ENTREGAS_GUARDADAS);

    const tarefa = this.entregar(entrega).finally(() => this.emAndamento.delete(tarefa));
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
          headers: { 'content-type': 'application/json', 'user-agent': 'pix-local' },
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
        await sleep(this.config.intervaloBaseMs * 2 ** (tentativa - 1));
      }
    }
    entrega.status = 'falhou';
  }

  /** Espera as entregas em andamento terminarem (usado nos testes e no desligamento). */
  async aguardar(): Promise<void> {
    while (this.emAndamento.size > 0) await Promise.allSettled([...this.emAndamento]);
  }
}
