import { bacen } from './perfis/bacen.js';
import type { PerfilBanco } from './perfis/index.js';
import type { Clock } from './clock.js';
import type { Config } from './config.js';
import { dynamicBrCode } from './brcode.js';
import { Problemas, violacao } from './errors.js';
import {
  DEVOLUCAO_ID_REGEX,
  E2EID_REGEX,
  newEndToEndId,
  newLocationToken,
  newRtrId,
  newTxid,
  TXID_REGEX,
  VALOR_REGEX,
} from './ids.js';
import { fromCents, toCents } from './money.js';
import { schema, toViolacoes, type Violacao } from './spec.js';
import type { Cob, CobStatus, Devolucao, Loc, Pagador, PixRecebido, Store, Webhook } from './store.js';
import type { WebhookDispatcher } from './webhooks.js';

const DIA_MS = 24 * 60 * 60 * 1000;
const JANELA_DEVOLUCAO_DIAS = 90;
const EXPIRACAO_PADRAO = 86_400;
type Body = Record<string, unknown>;

export type CenarioDevolucao = 'nao-realizado' | undefined;

export interface ListQuery {
  inicio?: string;
  fim?: string;
  cpf?: string;
  cnpj?: string;
  status?: string;
  txid?: string;
  'paginacao.paginaAtual'?: string;
  'paginacao.itensPorPagina'?: string;
}

function validarSchema(nome: string, corpo: unknown, prefixo: string): Violacao[] {
  const validar = schema(nome);
  return validar(corpo) ? [] : toViolacoes(validar.errors, prefixo);
}

function paginar<T>(itens: T[], query: ListQuery, erro: (v: Violacao[]) => Error) {
  const paginaAtual = Number(query['paginacao.paginaAtual'] ?? 0);
  const itensPorPagina = Number(query['paginacao.itensPorPagina'] ?? 100);
  const violacoes: Violacao[] = [];
  if (!Number.isInteger(paginaAtual) || paginaAtual < 0) {
    violacoes.push(violacao('paginacao.paginaAtual', 'O parâmetro paginacao.paginaAtual é negativo ou não é inteiro.'));
  }
  if (!Number.isInteger(itensPorPagina) || itensPorPagina < 1 || itensPorPagina > 1000) {
    violacoes.push(violacao('paginacao.itensPorPagina', 'O parâmetro paginacao.itensPorPagina deve estar entre 1 e 1000.'));
  }
  if (violacoes.length) throw erro(violacoes);
  return {
    pagina: itens.slice(paginaAtual * itensPorPagina, (paginaAtual + 1) * itensPorPagina),
    paginacao: {
      paginaAtual,
      itensPorPagina,
      quantidadeDePaginas: Math.ceil(itens.length / itensPorPagina),
      quantidadeTotalDeItens: itens.length,
    },
  };
}

function periodo(query: ListQuery, erro: (v: Violacao[]) => Error) {
  const violacoes: Violacao[] = [];
  const inicio = Date.parse(query.inicio ?? '');
  const fim = Date.parse(query.fim ?? '');
  if (!query.inicio || Number.isNaN(inicio)) violacoes.push(violacao('inicio', 'O parâmetro inicio é obrigatório e deve ser um timestamp RFC 3339.'));
  if (!query.fim || Number.isNaN(fim)) violacoes.push(violacao('fim', 'O parâmetro fim é obrigatório e deve ser um timestamp RFC 3339.'));
  if (!violacoes.length && fim < inicio) violacoes.push(violacao('fim', 'O timestamp representado pelo parâmetro fim é anterior ao timestamp representado pelo parâmetro inicio.'));
  if (query.cpf && query.cnpj) violacoes.push(violacao('cpf', 'Ambos os parâmetros cpf e cnpj estão preenchidos.'));
  if (violacoes.length) throw erro(violacoes);
  return { inicio, fim };
}

export class PixService {
  private devolucoesPendentes = new Set<Promise<void>>();

  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
    private readonly config: Config,
    private readonly webhooks: WebhookDispatcher,
    private readonly perfil: PerfilBanco = bacen,
  ) {}

  // ---------------------------------------------------------------- Cobranças

  criarCob(body: unknown, txidInformado?: string): { cob: Cob; criada: boolean } {
    const violacoes: Violacao[] = [];
    if (txidInformado !== undefined && !TXID_REGEX.test(txidInformado)) {
      violacoes.push(violacao('txid', 'O txid deve ter de 26 a 35 caracteres alfanuméricos.'));
    }
    violacoes.push(...validarSchema('CobSolicitada', body, 'cob'));
    const dados = (body ?? {}) as Body;
    violacoes.push(...this.regrasDeNegocioCob(dados));

    const txid = txidInformado ?? newTxid();
    const existente = this.store.cobs.get(txid);
    if (existente && this.perfil.regras?.txidExistente) throw this.perfil.regras.txidExistente();
    if (existente && existente.status !== 'ATIVA') {
      violacoes.push(violacao('cob.status', 'A cobrança já existe, não está no status ATIVA, e a presente requisição busca alterá-la.'));
    }
    if (violacoes.length) throw Problemas.cobOperacaoInvalida(violacoes);

    const now = this.clock.now().toISOString();
    const calendario = (dados.calendario ?? {}) as Body;
    const loc = existente ? this.store.locs.get(existente.locId)! : this.criarLoc(txid, now);

    const cob: Cob = {
      txid,
      revisao: existente ? existente.revisao + 1 : 0,
      status: 'ATIVA',
      calendario: {
        criacao: existente?.calendario.criacao ?? now,
        expiracao: Number(calendario.expiracao ?? EXPIRACAO_PADRAO),
      },
      locId: loc.id,
      valor: dados.valor as Cob['valor'],
      chave: dados.chave as string,
      ...(dados.devedor !== undefined && { devedor: dados.devedor as Cob['devedor'] }),
      ...(dados.solicitacaoPagador !== undefined && { solicitacaoPagador: dados.solicitacaoPagador as string }),
      ...(dados.infoAdicionais !== undefined && { infoAdicionais: dados.infoAdicionais as Cob['infoAdicionais'] }),
      ...(dados.tributo !== undefined && { tributo: dados.tributo }),
      pix: existente?.pix ?? [],
    };
    this.store.cobs.set(txid, cob);
    this.pagamentoAutomaticoDeHomologacao(cob);
    return { cob, criada: !existente };
  }

  revisarCob(txid: string, body: unknown): Cob {
    const cob = this.cobOuErro(txid);
    const dados = (body ?? {}) as Body;
    const violacoes = validarSchema('CobRevisada', body, 'cob');

    if (cob.status !== 'ATIVA') {
      violacoes.push(violacao('cob.status', 'A cobrança não está ATIVA, e a presente requisição busca alterá-la.'));
    }
    if (dados.status === 'REMOVIDA_PELO_USUARIO_RECEBEDOR' && Object.keys(dados).length > 1) {
      violacoes.push(
        violacao('cob.status', 'Não é possível remover a cobrança e, ao mesmo tempo, alterar outros campos.'),
      );
    }
    if (dados.status !== undefined && dados.status !== 'REMOVIDA_PELO_USUARIO_RECEBEDOR') {
      violacoes.push(violacao('cob.status', 'O campo cob.status não respeita o _schema_.'));
    }
    violacoes.push(...this.regrasDeNegocioCob(dados, true));
    violacoes.push(...(this.perfil.regras?.validarRevisaoCob?.(dados) ?? []));
    if (violacoes.length) throw Problemas.cobOperacaoInvalida(violacoes);

    if (dados.status === 'REMOVIDA_PELO_USUARIO_RECEBEDOR') {
      cob.status = 'REMOVIDA_PELO_USUARIO_RECEBEDOR';
    } else {
      const calendario = dados.calendario as Body | undefined;
      if (calendario?.expiracao !== undefined) cob.calendario.expiracao = Number(calendario.expiracao);
      if (dados.valor !== undefined) cob.valor = { ...cob.valor, ...(dados.valor as Cob['valor']) };
      if (dados.chave !== undefined) cob.chave = dados.chave as string;
      if (dados.devedor !== undefined) cob.devedor = dados.devedor as Cob['devedor'];
      if (dados.solicitacaoPagador !== undefined) cob.solicitacaoPagador = dados.solicitacaoPagador as string;
      if (dados.infoAdicionais !== undefined) cob.infoAdicionais = dados.infoAdicionais as Cob['infoAdicionais'];
    }
    cob.revisao += 1;
    return cob;
  }

  consultarCob(txid: string): Cob {
    return this.cobOuErro(txid);
  }

  listarCobs(query: ListQuery) {
    const { inicio, fim } = periodo(query, Problemas.cobConsultaInvalida);
    const status = query.status as CobStatus | undefined;
    const filtradas = [...this.store.cobs.values()].filter((cob) => {
      const criacao = Date.parse(cob.calendario.criacao);
      return (
        criacao >= inicio &&
        criacao <= fim &&
        (!status || cob.status === status) &&
        (!query.cpf || cob.devedor?.cpf === query.cpf) &&
        (!query.cnpj || cob.devedor?.cnpj === query.cnpj)
      );
    });
    const { pagina, paginacao } = paginar(filtradas, query, Problemas.cobConsultaInvalida);
    return {
      parametros: {
        inicio: new Date(inicio).toISOString(),
        fim: new Date(fim).toISOString(),
        ...(status && { status }),
        ...(query.cpf && { cpf: query.cpf }),
        ...(query.cnpj && { cnpj: query.cnpj }),
        paginacao,
      },
      cobs: pagina,
    };
  }

  expirada(cob: Cob): boolean {
    const limite = Date.parse(cob.calendario.criacao) + cob.calendario.expiracao * 1000;
    return this.clock.now().getTime() > limite;
  }

  locDa(cob: Cob): Loc {
    return this.store.locs.get(cob.locId)!;
  }

  pixCopiaECola(cob: Cob): string {
    return dynamicBrCode({
      location: this.locDa(cob).location,
      nomeRecebedor: this.config.nomeRecebedor,
      cidade: this.config.cidadeRecebedor,
    });
  }

  // ---------------------------------------------------------------- Simulação de pagamento

  pagar(txid: string, body: { valor?: string; infoPagador?: string; pagador?: Pagador } = {}): PixRecebido {
    const cob = this.cobOuErro(txid);
    if (cob.status !== 'ATIVA') {
      throw Problemas.simulacao(409, 'CobNaoAtiva', `A cobrança está ${cob.status} e não pode receber pagamento.`);
    }
    if (this.expirada(cob)) {
      throw Problemas.simulacao(409, 'CobExpirada', 'A cobrança expirou: o QR Code não aceita mais pagamento.');
    }
    const valor = body.valor ?? cob.valor.original;
    if (!VALOR_REGEX.test(valor) || toCents(valor) <= 0) {
      throw Problemas.simulacao(400, 'ValorInvalido', 'O valor pago deve estar no formato 0.00 e ser maior que zero.');
    }
    if (valor !== cob.valor.original && cob.valor.modalidadeAlteracao !== 1) {
      throw Problemas.simulacao(
        409,
        'ValorDivergente',
        `A cobrança não permite alterar o valor (modalidadeAlteracao diferente de 1). Valor esperado: ${cob.valor.original}.`,
      );
    }

    const pix: PixRecebido = {
      endToEndId: newEndToEndId(this.clock.now()),
      txid,
      valor,
      chave: cob.chave,
      horario: this.clock.now().toISOString(),
      ...(body.infoPagador && { infoPagador: body.infoPagador }),
      ...(body.pagador && { pagador: body.pagador }),
      devolucoes: [],
    };
    this.store.pix.set(pix.endToEndId, pix);
    cob.pix.push(pix.endToEndId);
    cob.status = 'CONCLUIDA';
    this.webhooks.notificar(cob.chave, this.corpoWebhook(pix));
    return pix;
  }

  // ---------------------------------------------------------------- Pix recebidos

  consultarPix(e2eid: string): PixRecebido {
    const pix = E2EID_REGEX.test(e2eid) ? this.store.pix.get(e2eid) : undefined;
    if (!pix) throw Problemas.pixNaoEncontrado();
    return pix;
  }

  listarPix(query: ListQuery & { txIdPresente?: string; devolucaoPresente?: string }) {
    const { inicio, fim } = periodo(query, Problemas.pixConsultaInvalida);
    const filtrados = [...this.store.pix.values()].filter((pix) => {
      const horario = Date.parse(pix.horario);
      return (
        horario >= inicio &&
        horario <= fim &&
        (!query.txid || pix.txid === query.txid) &&
        (query.txIdPresente === undefined || (query.txIdPresente === 'true') === Boolean(pix.txid)) &&
        (query.devolucaoPresente === undefined || (query.devolucaoPresente === 'true') === pix.devolucoes.length > 0)
      );
    });
    if (!filtrados.length && this.perfil.regras?.listaPixVazia404) throw Problemas.pixNaoEncontrado();
    const { pagina, paginacao } = paginar(filtrados, query, Problemas.pixConsultaInvalida);
    return {
      parametros: { inicio: new Date(inicio).toISOString(), fim: new Date(fim).toISOString(), paginacao },
      pix: pagina.map((p) => this.pixJson(p)),
    };
  }

  solicitarDevolucao(e2eid: string, id: string, body: unknown, cenario?: CenarioDevolucao): Devolucao {
    const pix = this.consultarPix(e2eid);
    const violacoes: Violacao[] = [];
    if (!DEVOLUCAO_ID_REGEX.test(id)) violacoes.push(violacao('id', 'O id da devolução deve ter de 1 a 35 caracteres alfanuméricos.'));
    violacoes.push(...validarSchema('DevolucaoSolicitada', body, 'devolucao'));

    const dados = (body ?? {}) as Body;
    const valor = typeof dados.valor === 'string' ? dados.valor : '';
    if (valor && !VALOR_REGEX.test(valor)) {
      violacoes.push(violacao('devolucao.valor', 'O campo devolucao.valor não respeita o _schema_.'));
    } else if (valor && toCents(valor) === 0) {
      violacoes.push(violacao('devolucao.valor', 'O campo devolucao.valor é zero.'));
    }
    if (pix.devolucoes.some((d) => d.id === id)) {
      violacoes.push(violacao('id', 'A presente requisição de devolução apresenta um {id} já utilizado por outra requisição de devolução para o {e2eid} em questão.'));
    }
    if (!violacoes.length && valor) {
      const jaDevolvido = pix.devolucoes
        .filter((d) => d.status !== 'NAO_REALIZADO')
        .reduce((soma, d) => soma + toCents(d.valor), 0);
      if (jaDevolvido + toCents(valor) > toCents(pix.valor)) {
        violacoes.push(
          violacao(
            'devolucao.valor',
            `A presente requisição de devolução, em conjunto com as demais prévias devoluções, excederia o valor do pix originário. Disponível para devolução: ${fromCents(toCents(pix.valor) - jaDevolvido)}.`,
          ),
        );
      }
    }
    const idadeDias = (this.clock.now().getTime() - Date.parse(pix.horario)) / DIA_MS;
    if (idadeDias > JANELA_DEVOLUCAO_DIAS) {
      violacoes.push(violacao('devolucao', `A presente requisição de devolução viola a janela de tempo permitida (${JANELA_DEVOLUCAO_DIAS} dias desde a liquidação do pix).`));
    }
    if (violacoes.length) throw Problemas.devolucaoInvalida(violacoes);

    const devolucao: Devolucao = {
      id,
      rtrId: newRtrId(this.clock.now()),
      valor,
      natureza: 'ORIGINAL',
      ...(typeof dados.descricao === 'string' && { descricao: dados.descricao }),
      horario: { solicitacao: this.clock.now().toISOString() },
      status: 'EM_PROCESSAMENTO',
    };
    pix.devolucoes.push(devolucao);
    this.processarDevolucao(pix, devolucao, cenario);
    return devolucao;
  }

  consultarDevolucao(e2eid: string, id: string): Devolucao {
    const devolucao = this.consultarPix(e2eid).devolucoes.find((d) => d.id === id);
    if (!devolucao) throw Problemas.devolucaoNaoEncontrada();
    return devolucao;
  }

  /** Imita o sandbox do banco que paga sozinho cobranças pequenas (ex.: Efí, até R$ 10,00). */
  private pagamentoAutomaticoDeHomologacao(cob: Cob) {
    const limite = this.perfil.homologacao?.pagarAutomaticamenteAte;
    if (!this.config.homologacao || !limite || toCents(cob.valor.original) > toCents(limite)) return;
    const tarefa = new Promise<void>((resolve) => {
      setTimeout(() => {
        const atual = this.store.cobs.get(cob.txid);
        if (atual?.status === 'ATIVA' && !this.expirada(atual)) this.pagar(cob.txid);
        resolve();
      }, this.config.devolucaoDelayMs);
    }).finally(() => this.devolucoesPendentes.delete(tarefa));
    this.devolucoesPendentes.add(tarefa);
  }

  /** A liquidação é assíncrona: depois de um tempo a devolução chega ao status final e o webhook avisa. */
  private processarDevolucao(pix: PixRecebido, devolucao: Devolucao, cenario: CenarioDevolucao) {
    const tarefa = new Promise<void>((resolve) => {
      setTimeout(() => {
        if (cenario === 'nao-realizado') {
          devolucao.status = 'NAO_REALIZADO';
          devolucao.motivo = 'Devolução recusada pelo cenário de simulação nao-realizado.';
        } else {
          devolucao.status = 'DEVOLVIDO';
          devolucao.horario.liquidacao = this.clock.now().toISOString();
        }
        if (pix.txid) this.webhooks.notificar(pix.chave, this.corpoWebhook(pix));
        resolve();
      }, this.config.devolucaoDelayMs);
    }).finally(() => this.devolucoesPendentes.delete(tarefa));
    this.devolucoesPendentes.add(tarefa);
  }

  // ---------------------------------------------------------------- Webhooks

  configurarWebhook(chaveInformada: string, body: unknown, cabecalhos: Record<string, string | string[] | undefined> = {}): Webhook {
    const chave = this.chaveWebhook(chaveInformada);
    const violacoes = validarSchema('WebhookSolicitado', body, 'webhook');
    if (!this.config.chaves.includes(chave)) {
      violacoes.push(violacao('chave', 'O parâmetro {chave} não corresponde a uma chave DICT pertencente a este usuário recebedor.'));
    }
    const url = (body as Body | undefined)?.webhookUrl;
    if (typeof url === 'string' && !/^https?:\/\/[^\s]+$/.test(url)) {
      violacoes.push(violacao('webhook.webhookUrl', 'Campo webhook.webhookUrl não respeita o _schema_.'));
    }
    if (typeof url === 'string' && this.perfil.webhook.validarCadastro) {
      violacoes.push(...this.perfil.webhook.validarCadastro(url, cabecalhos));
    }
    if (violacoes.length) throw Problemas.webhookOperacaoInvalida(violacoes);

    const webhook: Webhook = {
      chave,
      webhookUrl: url as string,
      criacao: this.store.webhooks.get(chave)?.criacao ?? this.clock.now().toISOString(),
    };
    this.store.webhooks.set(chave, webhook);
    return webhook;
  }

  consultarWebhook(chave: string) {
    const webhook = this.store.webhooks.get(this.chaveWebhook(chave));
    if (!webhook) throw Problemas.webhookNaoEncontrado();
    return this.webhookJson(webhook);
  }

  /** `chave` como no exemplo oficial e nos PSPs reais; `cnpj` porque o schema WebhookCompleto o exige. */
  webhookJson(webhook: Webhook) {
    return { webhookUrl: webhook.webhookUrl, chave: webhook.chave, cnpj: this.config.cnpjRecebedor, criacao: webhook.criacao };
  }

  removerWebhook(chave: string): void {
    if (!this.store.webhooks.delete(this.chaveWebhook(chave))) throw Problemas.webhookNaoEncontrado();
  }

  listarWebhooks(query: ListQuery) {
    const todos = [...this.store.webhooks.values()];
    const { pagina, paginacao } = paginar(todos, query, Problemas.requisicaoInvalida.bind(null, 'Paginação inválida.') as never);
    return {
      parametros: {
        ...(query.inicio && { inicio: query.inicio }),
        ...(query.fim && { fim: query.fim }),
        paginacao,
      },
      webhooks: pagina.map((w) => this.webhookJson(w)),
    };
  }

  // ---------------------------------------------------------------- Payload do QR Code

  payloadPorToken(token: string) {
    const loc = this.store.locsPorToken.get(token);
    const cob = loc?.txid && loc.tipoCob === 'cob' ? this.store.cobs.get(loc.txid) : undefined;
    if (!cob) throw Problemas.cobPayloadNaoEncontrado();
    return {
      calendario: {
        criacao: cob.calendario.criacao,
        apresentacao: this.clock.now().toISOString(),
        expiracao: cob.calendario.expiracao,
      },
      txid: cob.txid,
      revisao: cob.revisao,
      status: cob.status,
      valor: { original: cob.valor.original, modalidadeAlteracao: cob.valor.modalidadeAlteracao ?? 0 },
      chave: cob.chave,
      ...(cob.devedor && { devedor: cob.devedor }),
      ...(cob.solicitacaoPagador && { solicitacaoPagador: cob.solicitacaoPagador }),
      ...(cob.infoAdicionais && { infoAdicionais: cob.infoAdicionais }),
    };
  }

  // ---------------------------------------------------------------- Representações

  /** Corpo da notificação: {pix: [...]} como na spec, com o ajuste do banco quando houver. */
  corpoWebhook(pix: PixRecebido) {
    const json = this.pixJson(pix);
    return { pix: [this.perfil.ajustarPixNotificado ? this.perfil.ajustarPixNotificado(json, pix) : json] };
  }

  private chaveWebhook(chave: string): string {
    return this.perfil.chaveDoWebhook ? this.perfil.chaveDoWebhook(chave) : chave;
  }

  pixJson(pix: PixRecebido) {
    return {
      endToEndId: pix.endToEndId,
      ...(pix.txid && { txid: pix.txid }),
      valor: pix.valor,
      chave: pix.chave,
      horario: pix.horario,
      ...(pix.infoPagador && { infoPagador: pix.infoPagador }),
      ...(pix.devolucoes.length > 0 && { devolucoes: pix.devolucoes }),
    };
  }

  cobJson(cob: Cob) {
    const json = this.cobJsonSpec(cob);
    return this.perfil.ajustarCob ? this.perfil.ajustarCob(json) : json;
  }

  private cobJsonSpec(cob: Cob): Record<string, unknown> {
    const loc = this.locDa(cob);
    return {
      calendario: cob.calendario,
      txid: cob.txid,
      revisao: cob.revisao,
      loc: { id: loc.id, location: loc.location, tipoCob: loc.tipoCob, criacao: loc.criacao, txid: cob.txid },
      location: loc.location,
      status: cob.status,
      ...(cob.devedor && { devedor: cob.devedor }),
      valor: cob.valor,
      chave: cob.chave,
      ...(cob.solicitacaoPagador && { solicitacaoPagador: cob.solicitacaoPagador }),
      ...(cob.infoAdicionais && { infoAdicionais: cob.infoAdicionais }),
      ...(cob.tributo !== undefined && { tributo: cob.tributo }),
      pixCopiaECola: this.pixCopiaECola(cob),
      ...(cob.pix.length > 0 && { pix: cob.pix.map((e2e) => this.pixJson(this.store.pix.get(e2e)!)) }),
    };
  }

  /** Espera devoluções e webhooks em andamento (testes e desligamento). */
  async aguardar(): Promise<void> {
    while (this.devolucoesPendentes.size > 0) await Promise.allSettled([...this.devolucoesPendentes]);
    await this.webhooks.aguardar();
  }

  // ---------------------------------------------------------------- Internos

  private regrasDeNegocioCob(dados: Body, parcial = false): Violacao[] {
    const violacoes: Violacao[] = [];
    const calendario = dados.calendario as Body | undefined;
    if (calendario?.expiracao !== undefined && Number(calendario.expiracao) <= 0) {
      violacoes.push(violacao('cob.calendario.expiracao', 'O campo cob.calendario.expiracao é igual ou menor que zero.'));
    }
    const original = (dados.valor as Body | undefined)?.original;
    if (typeof original === 'string') {
      if (!VALOR_REGEX.test(original)) {
        violacoes.push(violacao('cob.valor.original', 'O campo cob.valor.original não respeita o _schema_.'));
      } else if (toCents(original) === 0) {
        violacoes.push(violacao('cob.valor.original', 'O campo cob.valor.original é zero.'));
      }
    }
    const chave = dados.chave;
    if (typeof chave === 'string' && !this.config.chaves.includes(chave)) {
      violacoes.push(violacao('cob.chave', 'O campo cob.chave corresponde a uma conta que não pertence a este usuário recebedor.'));
    }
    if (!parcial && dados.loc !== undefined) {
      violacoes.push(violacao('cob.loc.id', 'O location referenciado por loc.id inexiste.'));
    }
    return violacoes;
  }

  private criarLoc(txid: string, criacao: string): Loc {
    const token = newLocationToken();
    const loc: Loc = {
      id: this.store.nextLocId(),
      location: `${this.config.publicHost}/qr/${token}`,
      tipoCob: 'cob',
      criacao,
      token,
      txid,
    };
    this.store.locs.set(loc.id, loc);
    this.store.locsPorToken.set(token, loc);
    return loc;
  }

  private cobOuErro(txid: string): Cob {
    const cob = this.store.cobs.get(txid);
    if (!cob) throw Problemas.cobNaoEncontrado();
    return cob;
  }
}
