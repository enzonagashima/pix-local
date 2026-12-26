export type CobStatus = 'ATIVA' | 'CONCLUIDA' | 'REMOVIDA_PELO_USUARIO_RECEBEDOR' | 'REMOVIDA_PELO_PSP';
export type DevolucaoStatus = 'EM_PROCESSAMENTO' | 'DEVOLVIDO' | 'NAO_REALIZADO';

export interface Loc {
  id: number;
  location: string;
  tipoCob: 'cob' | 'cobv';
  criacao: string;
  token: string;
  txid?: string;
}

export interface Cob {
  txid: string;
  revisao: number;
  status: CobStatus;
  calendario: { criacao: string; expiracao: number };
  locId: number;
  devedor?: { cpf?: string; cnpj?: string; nome?: string };
  valor: { original: string; modalidadeAlteracao?: number };
  chave: string;
  solicitacaoPagador?: string;
  infoAdicionais?: { nome: string; valor: string }[];
  /** Repassado como veio: o emulador não calcula tributos (Split Tributário). */
  tributo?: unknown;
  pix: string[];
}

export interface Cobv {
  txid: string;
  revisao: number;
  status: CobStatus;
  calendario: { criacao: string; dataDeVencimento: string; validadeAposVencimento: number };
  locId: number;
  devedor: { cpf?: string; cnpj?: string; nome: string; [extra: string]: unknown };
  valor: import('./cobv-calculo.js').ValorCobv;
  chave: string;
  solicitacaoPagador?: string;
  infoAdicionais?: { nome: string; valor: string }[];
  pix: string[];
}

export interface Devolucao {
  id: string;
  rtrId: string;
  valor: string;
  natureza: 'ORIGINAL';
  descricao?: string;
  horario: { solicitacao: string; liquidacao?: string };
  status: DevolucaoStatus;
  motivo?: string;
}

export interface Pagador {
  nome: string;
  cpf?: string;
  cnpj?: string;
  /** ISPB da instituição do pagador. */
  codigoBanco?: string;
}

export interface PixRecebido {
  endToEndId: string;
  txid?: string;
  valor: string;
  chave: string;
  horario: string;
  infoPagador?: string;
  /** Quem pagou, quando a simulação informa (alguns bancos mandam isso no webhook). */
  pagador?: Pagador;
  devolucoes: Devolucao[];
}

export interface Webhook {
  chave: string;
  webhookUrl: string;
  criacao: string;
}

export interface Tentativa {
  horario: string;
  status?: number;
  erro?: string;
}

export interface Entrega {
  id: number;
  url: string;
  chave: string;
  corpo: unknown;
  status: 'pendente' | 'entregue' | 'falhou';
  tentativas: Tentativa[];
  /** Cópia criada pelo cenário de caos "duplicar". */
  duplicada?: boolean;
}

/** Estado do emulador, todo em memória: reiniciar o processo (ou POST /_sim/reset) zera tudo. */
export class Store {
  cobs = new Map<string, Cob>();
  cobvs = new Map<string, Cobv>();
  locs = new Map<number, Loc>();
  locsPorToken = new Map<string, Loc>();
  pix = new Map<string, PixRecebido>();
  webhooks = new Map<string, Webhook>();
  entregas: Entrega[] = [];
  private seqLoc = 0;
  private seqEntrega = 0;

  nextLocId(): number {
    this.seqLoc += 1;
    return this.seqLoc;
  }

  nextEntregaId(): number {
    this.seqEntrega += 1;
    return this.seqEntrega;
  }

  reset(): void {
    this.cobs.clear();
    this.cobvs.clear();
    this.locs.clear();
    this.locsPorToken.clear();
    this.pix.clear();
    this.webhooks.clear();
    this.entregas = [];
    this.seqLoc = 0;
    this.seqEntrega = 0;
  }
}
