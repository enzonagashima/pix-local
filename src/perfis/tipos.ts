import type { FastifyInstance } from 'fastify';
import type { Auth } from '../auth.js';
import type { PixProblem } from '../errors.js';
import type { PixService } from '../pix-service.js';
import type { Config } from '../config.js';
import type { PixRecebido, Store } from '../store.js';
import type { WebhookDispatcher } from '../webhooks.js';
import type { Violacao } from '../spec.js';

/** Uma diferença documentada entre o banco e a spec do BACEN. Toda mania tem fonte. */
export interface Mania {
  aspecto: string;
  descricao: string;
  /** URL da documentação oficial do banco onde o comportamento está descrito. */
  fonte: string;
}

/** Algo que o banco exige em toda chamada da API (ex.: chave de aplicação em query string). */
export interface Requisito {
  nome: string;
  em: 'cabecalho' | 'query';
  /** Status devolvido quando falta. */
  status: number;
  mensagem: string;
}

/** Limite de requisições documentado pelo banco, aplicado com PIX_LOCAL_LIMITES=on. */
export interface LimiteDeTaxa {
  /** Testada contra o caminho da rota (template do Fastify, com prefixo), ex.: /^\/pix\/v2\/webhook/. */
  rota: RegExp;
  metodos?: string[];
  janelaMs: number;
  maximo: number;
  /** Limite do sandbox, quando o banco documenta um diferente (usado com PIX_LOCAL_HOMOLOGACAO=on). */
  maximoHomologacao?: number;
}

export interface RespostaDeErro {
  corpo: unknown;
  contentType: string;
}

export interface ContextoRotas {
  svc: PixService;
  store: Store;
  auth: Auth;
  config: Config;
  webhooks: WebhookDispatcher;
}

export interface PerfilBanco {
  id: string;
  nome: string;
  resumo: string;
  documentacao: string;
  manias: Mania[];
  rotas: {
    /** Prefixo antes de /cob, /pix e /webhook. A spec do BACEN não define um. */
    prefixo: string;
  };
  oauth: {
    rota: string;
    expiresIn: number;
    /** Escopos próprios do banco, aceitos no pedido de token além dos da spec. */
    escoposExtras?: string[];
    /** O banco recusa pedido de token sem o parâmetro scope. */
    escopoObrigatorio?: boolean;
    /** Status quando o token não tem o escopo da operação (a spec usa 403). */
    statusEscopoNegado?: number;
    /** Status HTTP da resposta do token (a maioria usa 200; a Cielo, 201). */
    statusToken?: number;
    /** Campos extras na resposta do token (ex.: jti no Sicredi). */
    camposExtras?(): Record<string, unknown>;
  };
  requisitos?: Requisito[];
  /** Regras em ordem: vale a primeira que casar. Cada rota+método tem seu próprio contador. */
  limites?: LimiteDeTaxa[];
  webhook: {
    /** Monta a URL chamada a partir da URL cadastrada. A spec manda acrescentar "/pix". */
    montarUrl(webhookUrl: string): string;
    cabecalhosEnviados?: Record<string, string>;
    tentativas?: number;
    intervaloBaseMs?: number;
    /**
     * Tabela de espera antes de cada nova tentativa, em minutos do banco.
     * O emulador comprime o tempo: 1 minuto do banco = PIX_LOCAL_WEBHOOK_INTERVALO_MS (padrão 1 s).
     */
    intervalosMinutos?: number[];
    /** Status do PUT /webhook/{chave} (a spec documenta 200). */
    statusCadastro?: number;
    /** Regras extras no cadastro do webhook (ex.: exigir https ou um cabeçalho). */
    validarCadastro?(url: string, cabecalhos: Record<string, string | string[] | undefined>): Violacao[];
  };
  erros: {
    formatar(problema: PixProblem): RespostaDeErro;
  };
  /** Regras de negócio em que o banco difere da spec. */
  regras?: {
    /** PUT /cob num txid que já existe: a spec trata como revisão; o banco pode recusar. */
    txidExistente?(): PixProblem;
    /** Violações extras no PATCH /cob (ex.: devedor não pode mudar). */
    validarRevisaoCob?(dados: Record<string, unknown>): Violacao[];
    /** GET /pix sem resultado responde 404 em vez de lista vazia. */
    listaPixVazia404?: boolean;
  };
  /** O banco não oferece cobrança com vencimento (/cobv). */
  semCobv?: boolean;
  /** Rotas próprias do banco, registradas sob o mesmo prefixo da API. */
  rotasExtras?(api: FastifyInstance, ctx: ContextoRotas): void;
  /** Comportamentos do ambiente de homologação do banco, ligados com PIX_LOCAL_HOMOLOGACAO=on. */
  homologacao?: {
    /** Cobranças até este valor são pagas sozinhas logo depois de criadas. */
    pagarAutomaticamenteAte?: string;
  };
  /** Ajusta cada Pix no corpo da notificação do webhook (ex.: gnExtras da Efí). */
  ajustarPixNotificado?(pix: Record<string, unknown>, original: PixRecebido): Record<string, unknown>;
  /**
   * Regra do banco para a chave no caminho de /webhook/{chave}. Devolve a chave como o emulador
   * a guarda, ou lança erro (ex.: Inter pede telefone sem "+").
   */
  chaveDoWebhook?(chave: string): string;
  /** Campos que o banco acrescenta às respostas de cobrança. */
  ajustarCob?(cob: Record<string, unknown>): Record<string, unknown>;
}
