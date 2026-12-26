import type { Clock } from './clock.js';
import type { Config } from './config.js';
import type { PerfilBanco } from './perfis/index.js';
import type { Entrega, Store } from './store.js';

const MAX_ENTREGAS_GUARDADAS = 500;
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
  ) {}

  notificar(chave: string, corpo: unknown): Entrega | undefined {
    const webhook = this.store.webhooks.get(chave);
    if (!webhook) return undefined;

    const entrega: Entrega = {
      id: this.store.nextEntregaId(),
      url: this.perfil.montarUrl(webhook.webhookUrl),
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
