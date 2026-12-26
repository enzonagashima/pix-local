import type { Violacao } from './spec.js';

const BASE = 'https://pix.bcb.gov.br/api/v2/error/';

/** Erro no formato RFC 7807 usado pela API Pix. */
export class PixProblem extends Error {
  constructor(
    readonly tipo: string,
    readonly status: number,
    readonly title: string,
    readonly detail?: string,
    readonly violacoes?: Violacao[],
  ) {
    super(detail ?? title);
    this.name = 'PixProblem';
  }

  toJSON() {
    return {
      type: `${BASE}${this.tipo}`,
      title: this.title,
      status: this.status,
      ...(this.detail && { detail: this.detail }),
      ...(this.violacoes?.length && { violacoes: this.violacoes }),
    };
  }
}

const violacao = (propriedade: string, razao: string): Violacao => ({ propriedade, razao });
export { violacao };

export const Problemas = {
  requisicaoInvalida: (detail: string) => new PixProblem('RequisicaoInvalida', 400, 'Requisição inválida.', detail),
  acessoNegado: (detail = 'Requisição de participante autenticado que viola alguma regra de autorização.') =>
    new PixProblem('AcessoNegado', 403, 'Acesso negado.', detail),
  naoAutenticado: () =>
    new PixProblem('AcessoNegado', 401, 'Não autenticado.', 'Envie um token válido no cabeçalho Authorization (POST /oauth/token).'),
  naoEncontrado: () => new PixProblem('NaoEncontrado', 404, 'Não encontrado.', 'Entidade não encontrada.'),

  cobNaoEncontrado: () =>
    new PixProblem('CobNaoEncontrado', 404, 'Cobrança não encontrada.', 'Cobrança não encontrada para o txid informado.'),
  cobOperacaoInvalida: (violacoes: Violacao[]) =>
    new PixProblem(
      'CobOperacaoInvalida',
      400,
      'Cobrança inválida.',
      'A requisição que busca alterar ou criar uma cobrança para pagamento imediato não respeita o _schema_ ou está semanticamente errada.',
      violacoes,
    ),
  cobConsultaInvalida: (violacoes: Violacao[]) =>
    new PixProblem(
      'CobConsultaInvalida',
      400,
      'Consulta inválida.',
      'Os parâmetros de consulta à lista de cobranças para pagamento imediato não respeitam o _schema_ ou não fazem sentido semanticamente.',
      violacoes,
    ),

  cobvNaoEncontrada: () =>
    new PixProblem('CobVNaoEncontrada', 404, 'Cobrança não encontrada.', 'Cobrança com vencimento não encontrada para o txid informado.'),
  cobvOperacaoInvalida: (violacoes: Violacao[]) =>
    new PixProblem('CobVOperacaoInvalida', 400, 'Cobrança inválida.', 'A requisição que busca alterar ou criar uma cobrança com vencimento não respeita o _schema_ ou está semanticamente errada.', violacoes),
  cobvConsultaInvalida: (violacoes: Violacao[]) =>
    new PixProblem('CobVConsultaInvalida', 400, 'Consulta inválida.', 'Os parâmetros de consulta à lista de cobranças com vencimento não respeitam o _schema_ ou não fazem sentido semanticamente.', violacoes),
  cobPayloadOperacaoInvalida: (violacoes: Violacao[]) =>
    new PixProblem('CobPayloadOperacaoInvalida', 400, 'Requisição inválida.', 'A cobrança existe, mas a requisição é inválida.', violacoes),
  pixNaoEncontrado: () => new PixProblem('PixNaoEncontrado', 404, 'Pix não encontrado.', 'Pix não encontrado para o e2eid informado.'),
  pixConsultaInvalida: (violacoes: Violacao[]) =>
    new PixProblem('PixConsultaInvalida', 400, 'Consulta inválida.', 'Os parâmetros de consulta à lista de Pix não respeitam o _schema_ ou não fazem sentido semanticamente.', violacoes),
  devolucaoInvalida: (violacoes: Violacao[]) =>
    new PixProblem(
      'PixDevolucaoInvalida',
      400,
      'Devolução inválida.',
      'A presente requisição de devolução não respeita o _schema_ ou não faz sentido semanticamente.',
      violacoes,
    ),
  devolucaoNaoEncontrada: () =>
    new PixProblem('PixDevolucaoNaoEncontrada', 404, 'Devolução não encontrada.', 'Devolução não encontrada para o id informado.'),

  webhookOperacaoInvalida: (violacoes: Violacao[]) =>
    new PixProblem('WebhookOperacaoInvalida', 400, 'Webhook inválido.', 'A presente requisição busca criar um webhook sem respeitar o _schema_ ou, ainda, apresenta semântica inválida.', violacoes),
  webhookNaoEncontrado: () =>
    new PixProblem('WebhookNaoEncontrado', 404, 'Webhook não encontrado.', 'O webhook denotado por {chave} não encontra-se estabelecido.'),

  cobPayloadNaoEncontrado: () =>
    new PixProblem('CobPayloadNaoEncontrado', 404, 'Payload não encontrado.', 'A cobrança em questão não foi encontrada para a location requisitada.'),

  /** Erros das rotas de simulação (não fazem parte da API Pix). */
  simulacao: (status: number, tipo: string, detail: string) => new PixProblem(tipo, status, 'Simulação recusada.', detail),
};
