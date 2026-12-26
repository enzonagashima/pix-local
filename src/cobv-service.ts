import type { Clock } from './clock.js';
import type { Config } from './config.js';
import { dynamicBrCode } from './brcode.js';
import { calcularValorCobv, ultimoDiaDePagamento, type ValorCobv } from './cobv-calculo.js';
import { hojeEmBrasilia } from './dias.js';
import { Problemas, violacao } from './errors.js';
import { newEndToEndId, newLocationToken, TXID_REGEX, VALOR_REGEX } from './ids.js';
import { toCents } from './money.js';
import type { ListQuery, PixService } from './pix-service.js';
import { schema, toViolacoes, type Violacao } from './spec.js';
import type { Cobv, Loc, Pagador, PixRecebido, Store } from './store.js';
import type { WebhookDispatcher } from './webhooks.js';

type Body = Record<string, unknown>;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const VALIDADE_PADRAO = 30;

function validarSchema(nome: string, corpo: unknown): Violacao[] {
  const validar = schema(nome);
  return validar(corpo) ? [] : toViolacoes(validar.errors, 'cobv');
}

/** Cobrança com vencimento (/cobv): cadastro, revisão, consulta, payload com valor calculado e pagamento simulado. */
export class CobvService {
  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
    private readonly config: Config,
    private readonly webhooks: WebhookDispatcher,
    private readonly pixSvc: PixService,
  ) {}

  hoje(): string {
    return hojeEmBrasilia(this.clock.now());
  }

  criar(body: unknown, txid: string): { cobv: Cobv; criada: boolean } {
    const violacoes: Violacao[] = [];
    if (!TXID_REGEX.test(txid)) violacoes.push(violacao('txid', 'O txid deve ter de 26 a 35 caracteres alfanuméricos.'));
    violacoes.push(...validarSchema('CobVSolicitada', body));
    const dados = (body ?? {}) as Body;
    const existente = this.store.cobvs.get(txid);
    const criacao = existente?.calendario.criacao ?? this.clock.now().toISOString();
    violacoes.push(...this.regras(dados, criacao));
    if (existente && existente.status !== 'ATIVA') {
      violacoes.push(violacao('cobv.status', 'A cobrança já existe, não está ATIVA, e a presente requisição busca alterá-la.'));
    }
    if (violacoes.length) throw Problemas.cobvOperacaoInvalida(violacoes);

    const calendario = dados.calendario as Body;
    const loc = existente ? this.store.locs.get(existente.locId)! : this.criarLoc(txid, criacao);
    const cobv: Cobv = {
      txid,
      revisao: existente ? existente.revisao + 1 : 0,
      status: 'ATIVA',
      calendario: {
        criacao,
        dataDeVencimento: calendario.dataDeVencimento as string,
        validadeAposVencimento: Number(calendario.validadeAposVencimento ?? VALIDADE_PADRAO),
      },
      locId: loc.id,
      devedor: dados.devedor as Cobv['devedor'],
      valor: dados.valor as ValorCobv,
      chave: dados.chave as string,
      ...(dados.solicitacaoPagador !== undefined && { solicitacaoPagador: dados.solicitacaoPagador as string }),
      ...(dados.infoAdicionais !== undefined && { infoAdicionais: dados.infoAdicionais as Cobv['infoAdicionais'] }),
      pix: existente?.pix ?? [],
    };
    this.store.cobvs.set(txid, cobv);
    return { cobv, criada: !existente };
  }

  revisar(txid: string, body: unknown): Cobv {
    const cobv = this.consultar(txid);
    const dados = (body ?? {}) as Body;
    const violacoes = validarSchema('CobVRevisada', body);
    if (cobv.status !== 'ATIVA') violacoes.push(violacao('cobv.status', 'A cobrança não está ATIVA, e a presente requisição busca alterá-la.'));
    if (dados.status === 'REMOVIDA_PELO_USUARIO_RECEBEDOR' && Object.keys(dados).length > 1) {
      violacoes.push(violacao('cobv.status', 'Não é possível remover a cobrança e, ao mesmo tempo, alterar outros campos.'));
    }
    if (dados.status !== undefined && dados.status !== 'REMOVIDA_PELO_USUARIO_RECEBEDOR') {
      violacoes.push(violacao('cobv.status', 'O campo cobv.status não respeita o _schema_.'));
    }
    // As regras valem para o resultado da revisão (ex.: desconto novo contra o vencimento atual)
    const calendario = { ...cobv.calendario, ...(dados.calendario as Body | undefined) };
    const valor = { ...cobv.valor, ...(dados.valor as Body | undefined) };
    if (dados.status === undefined) {
      violacoes.push(...this.regras({ ...dados, calendario, valor, chave: dados.chave ?? cobv.chave }, cobv.calendario.criacao));
    }
    if (violacoes.length) throw Problemas.cobvOperacaoInvalida(violacoes);

    if (dados.status === 'REMOVIDA_PELO_USUARIO_RECEBEDOR') {
      cobv.status = 'REMOVIDA_PELO_USUARIO_RECEBEDOR';
    } else {
      cobv.calendario = calendario as Cobv['calendario'];
      cobv.valor = valor as ValorCobv;
      if (dados.chave !== undefined) cobv.chave = dados.chave as string;
      if (dados.devedor !== undefined) cobv.devedor = { ...cobv.devedor, ...(dados.devedor as Body) } as Cobv['devedor'];
      if (dados.solicitacaoPagador !== undefined) cobv.solicitacaoPagador = dados.solicitacaoPagador as string;
      if (dados.infoAdicionais !== undefined) cobv.infoAdicionais = dados.infoAdicionais as Cobv['infoAdicionais'];
    }
    cobv.revisao += 1;
    return cobv;
  }

  consultar(txid: string): Cobv {
    const cobv = this.store.cobvs.get(txid);
    if (!cobv) throw Problemas.cobvNaoEncontrada();
    return cobv;
  }

  listar(query: ListQuery) {
    const violacoes: Violacao[] = [];
    const inicio = Date.parse(query.inicio ?? '');
    const fim = Date.parse(query.fim ?? '');
    if (Number.isNaN(inicio)) violacoes.push(violacao('inicio', 'O parâmetro inicio é obrigatório e deve ser um timestamp RFC 3339.'));
    if (Number.isNaN(fim)) violacoes.push(violacao('fim', 'O parâmetro fim é obrigatório e deve ser um timestamp RFC 3339.'));
    if (!violacoes.length && fim < inicio) violacoes.push(violacao('fim', 'O timestamp representado pelo parâmetro fim é anterior ao timestamp representado pelo parâmetro inicio.'));
    if (query.cpf && query.cnpj) violacoes.push(violacao('cpf', 'Ambos os parâmetros cpf e cnpj estão preenchidos.'));
    const paginaAtual = Number(query['paginacao.paginaAtual'] ?? 0);
    const itensPorPagina = Number(query['paginacao.itensPorPagina'] ?? 100);
    if (!Number.isInteger(paginaAtual) || paginaAtual < 0) violacoes.push(violacao('paginacao.paginaAtual', 'O parâmetro paginacao.paginaAtual é negativo.'));
    if (!Number.isInteger(itensPorPagina) || itensPorPagina < 1 || itensPorPagina > 1000) violacoes.push(violacao('paginacao.itensPorPagina', 'O parâmetro paginacao.itensPorPagina deve estar entre 1 e 1000.'));
    if (violacoes.length) throw Problemas.cobvConsultaInvalida(violacoes);

    const todas = [...this.store.cobvs.values()].filter((c) => {
      const criacao = Date.parse(c.calendario.criacao);
      return (
        criacao >= inicio && criacao <= fim &&
        (!query.status || c.status === query.status) &&
        (!query.cpf || c.devedor.cpf === query.cpf) &&
        (!query.cnpj || c.devedor.cnpj === query.cnpj)
      );
    });
    return {
      parametros: {
        inicio: new Date(inicio).toISOString(),
        fim: new Date(fim).toISOString(),
        paginacao: { paginaAtual, itensPorPagina, quantidadeDePaginas: Math.ceil(todas.length / itensPorPagina), quantidadeTotalDeItens: todas.length },
      },
      cobs: todas.slice(paginaAtual * itensPorPagina, (paginaAtual + 1) * itensPorPagina).map((c) => this.json(c)),
    };
  }

  // ------------------------------------------------------------ Payload e pagamento

  /** Payload do QR Code da cobv, com o valor final calculado para a data de pagamento (DPP). */
  payload(token: string, query: { DPP?: string; codMun?: string }) {
    const loc = this.store.locsPorToken.get(token);
    const cobv = loc?.txid && loc.tipoCob === 'cobv' ? this.store.cobvs.get(loc.txid) : undefined;
    if (!cobv) throw Problemas.cobPayloadNaoEncontrado();

    const violacoes: Violacao[] = [];
    if (query.codMun !== undefined && !/^\d{7}$/.test(query.codMun)) violacoes.push(violacao('codMun', 'codMun não respeita o _schema_.'));
    if (query.DPP !== undefined && !DATA.test(query.DPP)) violacoes.push(violacao('DPP', 'DPP não respeita o _schema_.'));
    const hoje = this.hoje();
    const ultimo = ultimoDiaDePagamento(cobv.calendario.dataDeVencimento, cobv.calendario.validadeAposVencimento);
    // Sem DPP: o vencimento, se ainda não venceu; a data da consulta, se já venceu (Manual, 2.7.1.2)
    const dpp = query.DPP ?? (hoje <= cobv.calendario.dataDeVencimento ? cobv.calendario.dataDeVencimento : hoje);
    if (!violacoes.length && dpp < hoje) violacoes.push(violacao('DPP', 'DPP anterior ao momento presente.'));
    if (!violacoes.length && dpp > ultimo) violacoes.push(violacao('DPP', 'DPP superior à validade da cobrança.'));
    if (violacoes.length) throw Problemas.cobPayloadOperacaoInvalida(violacoes);

    return {
      calendario: {
        criacao: cobv.calendario.criacao,
        apresentacao: this.clock.now().toISOString(),
        dataDeVencimento: cobv.calendario.dataDeVencimento,
        validadeAposVencimento: cobv.calendario.validadeAposVencimento,
      },
      txid: cobv.txid,
      revisao: cobv.revisao,
      status: cobv.status,
      valor: calcularValorCobv(cobv.valor, cobv.calendario.dataDeVencimento, dpp),
      chave: cobv.chave,
      devedor: cobv.devedor,
      recebedor: this.recebedor(),
      ...(cobv.solicitacaoPagador && { solicitacaoPagador: cobv.solicitacaoPagador }),
      ...(cobv.infoAdicionais && { infoAdicionais: cobv.infoAdicionais }),
    };
  }

  /** O "cliente" paga na data informada (ou hoje, pelo relógio do emulador), o valor final calculado. */
  pagar(txid: string, body: { data?: string; infoPagador?: string; pagador?: Pagador } = {}): PixRecebido {
    const cobv = this.consultar(txid);
    if (cobv.status !== 'ATIVA') throw Problemas.simulacao(409, 'CobNaoAtiva', `A cobrança está ${cobv.status} e não pode receber pagamento.`);
    const data = body.data ?? this.hoje();
    if (!DATA.test(data)) throw Problemas.simulacao(400, 'DataInvalida', 'data deve estar no formato AAAA-MM-DD.');
    const ultimo = ultimoDiaDePagamento(cobv.calendario.dataDeVencimento, cobv.calendario.validadeAposVencimento);
    if (data > ultimo) throw Problemas.simulacao(409, 'CobExpirada', `A cobrança só podia ser paga até ${ultimo}.`);
    const { final } = calcularValorCobv(cobv.valor, cobv.calendario.dataDeVencimento, data);

    const pix: PixRecebido = {
      endToEndId: newEndToEndId(this.clock.now()),
      txid,
      valor: final,
      chave: cobv.chave,
      horario: this.clock.now().toISOString(),
      ...(body.infoPagador && { infoPagador: body.infoPagador }),
      ...(body.pagador && { pagador: body.pagador }),
      devolucoes: [],
    };
    this.store.pix.set(pix.endToEndId, pix);
    cobv.pix.push(pix.endToEndId);
    cobv.status = 'CONCLUIDA';
    this.webhooks.notificar(cobv.chave, this.pixSvc.corpoWebhook(pix));
    return pix;
  }

  // ------------------------------------------------------------ Representação

  json(cobv: Cobv) {
    const loc = this.store.locs.get(cobv.locId)!;
    return {
      calendario: cobv.calendario,
      txid: cobv.txid,
      revisao: cobv.revisao,
      loc: { id: loc.id, location: loc.location, tipoCob: loc.tipoCob, criacao: loc.criacao, txid: cobv.txid },
      location: loc.location,
      status: cobv.status,
      devedor: cobv.devedor,
      recebedor: this.recebedor(),
      valor: cobv.valor,
      chave: cobv.chave,
      ...(cobv.solicitacaoPagador && { solicitacaoPagador: cobv.solicitacaoPagador }),
      ...(cobv.infoAdicionais && { infoAdicionais: cobv.infoAdicionais }),
      pixCopiaECola: dynamicBrCode({ location: loc.location, nomeRecebedor: this.config.nomeRecebedor, cidade: this.config.cidadeRecebedor }),
      ...(cobv.pix.length > 0 && { pix: cobv.pix.map((e2e) => this.pixSvc.pixJson(this.store.pix.get(e2e)!)) }),
    };
  }

  private recebedor() {
    return {
      cnpj: this.config.cnpjRecebedor,
      nome: this.config.nomeRecebedor,
      logradouro: this.config.enderecoRecebedor.logradouro,
      cidade: this.config.cidadeRecebedor,
      uf: this.config.enderecoRecebedor.uf,
      cep: this.config.enderecoRecebedor.cep,
    };
  }

  private criarLoc(txid: string, criacao: string): Loc {
    const token = newLocationToken();
    const loc: Loc = { id: this.store.nextLocId(), location: `${this.config.publicHost}/qr/cobv/${token}`, tipoCob: 'cobv', criacao, token, txid };
    this.store.locs.set(loc.id, loc);
    this.store.locsPorToken.set(token, loc);
    return loc;
  }

  /** Regras semânticas da spec para PUT/PATCH /cobv (lista de violações de CobVOperacaoInvalida). */
  private regras(dados: Body, criacao: string): Violacao[] {
    const v: Violacao[] = [];
    const calendario = (dados.calendario ?? {}) as Body;
    const vencimento = calendario.dataDeVencimento as string | undefined;
    if (typeof vencimento === 'string' && DATA.test(vencimento) && vencimento < criacao.slice(0, 10)) {
      v.push(violacao('cobv.calendario.dataDeVencimento', 'O campo cobv.calendario.dataDeVencimento é anterior à data de criação da cobrança.'));
    }
    if (calendario.validadeAposVencimento !== undefined && Number(calendario.validadeAposVencimento) < 0) {
      v.push(violacao('cobv.calendario.validadeAposVencimento', 'O campo cobv.calendario.validadeAposVencimento é menor do que zero.'));
    }
    if (typeof dados.chave === 'string' && !this.config.chaves.includes(dados.chave)) {
      v.push(violacao('cobv.chave', 'O campo cobv.chave corresponde a uma conta que não pertence a este usuário recebedor.'));
    }

    const valor = (dados.valor ?? {}) as ValorCobv & Body;
    if (typeof valor.original !== 'string') return v;
    if (!VALOR_REGEX.test(valor.original)) {
      v.push(violacao('cobv.valor.original', 'O campo cobv.valor.original não respeita o _schema_.'));
      return v;
    }
    const original = toCents(valor.original);
    if (original === 0) v.push(violacao('cobv.valor.original', 'O campo cobv.valor.original apresenta o valor zero.'));
    const passaDoTodo = (modalidadeValor: boolean, valorPerc: string) =>
      VALOR_REGEX.test(valorPerc) && (modalidadeValor ? toCents(valorPerc) >= original : toCents(valorPerc) >= 10_000);

    if (valor.abatimento && passaDoTodo(valor.abatimento.modalidade === 1, valor.abatimento.valorPerc)) {
      v.push(violacao('cobv.valor.abatimento', 'O objeto cobv.valor.abatimento representa um valor maior ou igual ao valor da cobrança original ou maior ou igual a 100%.'));
    }
    const d = valor.desconto;
    if (d) {
      const fixa = d.modalidade === 1 || d.modalidade === 2;
      if (fixa && d.valorPerc !== undefined) v.push(violacao('cobv.valor.desconto', 'O objeto cobv.valor.desconto apresenta modalidade 1 ou 2, porém cobv.valor.desconto.valorPerc encontra-se preenchido.'));
      if (fixa && !d.descontoDataFixa?.length) v.push(violacao('cobv.valor.desconto', 'O objeto cobv.valor.desconto apresenta modalidade 1 ou 2, porém o array cobv.valor.desconto.descontoDataFixa está vazio ou nulo.'));
      if (!fixa && d.valorPerc === undefined) v.push(violacao('cobv.valor.desconto', 'O objeto cobv.valor.desconto apresenta modalidade de 3 a 6, porém cobv.valor.desconto.valorPerc não está preenchido.'));
      if (!fixa && d.descontoDataFixa !== undefined) v.push(violacao('cobv.valor.desconto', 'O objeto cobv.valor.desconto apresenta modalidade de 3 a 6, porém cobv.valor.desconto.descontoDataFixa está preenchido.'));
      const elementos = fixa ? (d.descontoDataFixa ?? []).map((f) => f.valorPerc) : d.valorPerc ? [d.valorPerc] : [];
      if (elementos.some((e) => passaDoTodo(d.modalidade === 1 || d.modalidade === 3 || d.modalidade === 4, e))) {
        v.push(violacao('cobv.valor.desconto', 'O objeto cobv.valor.desconto apresenta algum elemento de desconto que representa um valor maior ou igual ao valor da cobrança original ou maior ou igual a 100%.'));
      }
      if (fixa && typeof vencimento === 'string' && (d.descontoDataFixa ?? []).some((f) => f.data > vencimento)) {
        v.push(violacao('cobv.valor.desconto', 'O objeto cobv.valor.desconto apresenta algum elemento cuja data seja posterior à data de vencimento.'));
      }
    }
    return v;
  }
}
