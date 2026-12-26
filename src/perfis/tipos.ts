import type { PixProblem } from '../errors.js';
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

export interface RespostaDeErro {
  corpo: unknown;
  contentType: string;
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
  };
  requisitos?: Requisito[];
  webhook: {
    /** Monta a URL chamada a partir da URL cadastrada. A spec manda acrescentar "/pix". */
    montarUrl(webhookUrl: string): string;
    cabecalhosEnviados?: Record<string, string>;
    tentativas?: number;
    intervaloBaseMs?: number;
    /** Regras extras no cadastro do webhook (ex.: exigir https ou um cabeçalho). */
    validarCadastro?(url: string, cabecalhos: Record<string, string | string[] | undefined>): Violacao[];
  };
  erros: {
    formatar(problema: PixProblem): RespostaDeErro;
  };
  /** Campos que o banco acrescenta às respostas de cobrança. */
  ajustarCob?(cob: Record<string, unknown>): Record<string, unknown>;
}
