import { diasUteisEntre, diferencaDias, prorrogar, somarDias } from './dias.js';
import { fromCents, toCents } from './money.js';

/**
 * Valor final da cobrança com vencimento (Manual de Padrões para Iniciação do Pix, Anexo III, seção 4):
 *
 *   Vf = Vo − Va − Vd + Vj + Vm        (Eq. 1)
 *
 * Va, Vd, Vj e Vm são truncados em centavos e o fator de juros em 6 casas. Desconto e juros usam
 * (Vo − Va) como base. Contas em inteiros (BigInt) para não perder centavos. Ver DECISOES D17.
 */

export interface ValorCobv {
  original: string;
  multa?: { modalidade: number; valorPerc: string };
  juros?: { modalidade: number; valorPerc: string };
  abatimento?: { modalidade: number; valorPerc: string };
  desconto?: { modalidade: number; valorPerc?: string; descontoDataFixa?: { data: string; valorPerc: string }[] };
}

export interface ValorCalculado {
  original: string;
  abatimento?: string;
  desconto?: string;
  juros?: string;
  multa?: string;
  final: string;
}

/** Percentual "1.50" em centésimos (150n). */
const centesimos = (perc: string) => BigInt(toCents(perc));
const cent = (valor: string) => BigInt(toCents(valor));
/** base × percentual / 100, truncado em centavos. */
const percentualDe = (baseCentavos: bigint, perc: string) => (baseCentavos * centesimos(perc)) / 10_000n;

const DIVISOR_JUROS: Record<number, number> = { 2: 1, 3: 30, 4: 360, 6: 1, 7: 21, 8: 252 };

export function calcularValorCobv(valor: ValorCobv, dataDeVencimento: string, dataDoPagamento: string): ValorCalculado {
  const vencimento = prorrogar(dataDeVencimento);
  const vo = cent(valor.original);

  // Abatimento (Eq. 2): vale sempre
  let va = 0n;
  if (valor.abatimento) va = valor.abatimento.modalidade === 1 ? cent(valor.abatimento.valorPerc) : percentualDe(vo, valor.abatimento.valorPerc);
  const base = vo - va;

  const diasCorridosAntes = Math.max(0, diferencaDias(dataDoPagamento, vencimento));
  const diasCorridosDepois = Math.max(0, diferencaDias(vencimento, dataDoPagamento));
  const diasUteisAntes = diasCorridosAntes > 0 ? diasUteisEntre(dataDoPagamento, vencimento) : 0;
  const diasUteisDepois = diasCorridosDepois > 0 ? diasUteisEntre(vencimento, dataDoPagamento) : 0;

  // Desconto (Eq. 3 a 7)
  let vd = 0n;
  const d = valor.desconto;
  if (d) {
    if (d.modalidade === 1 || d.modalidade === 2) {
      const faixa = [...(d.descontoDataFixa ?? [])]
        .map((f) => ({ ...f, data: prorrogar(f.data) }))
        .sort((x, y) => x.data.localeCompare(y.data))
        .find((f) => f.data >= dataDoPagamento);
      if (faixa) vd = d.modalidade === 1 ? cent(faixa.valorPerc) : percentualDe(base, faixa.valorPerc);
    } else if (d.valorPerc) {
      const dias = BigInt(d.modalidade === 3 || d.modalidade === 5 ? diasCorridosAntes : diasUteisAntes);
      vd = d.modalidade <= 4 ? cent(d.valorPerc) * dias : (base * centesimos(d.valorPerc) * dias) / 10_000n;
    }
  }

  // Juros (Eq. 8 a 11)
  let vj = 0n;
  const j = valor.juros;
  if (j && diasCorridosDepois > 0) {
    const diasUteis = j.modalidade >= 5;
    const dias = BigInt(diasUteis ? diasUteisDepois : diasCorridosDepois);
    if (j.modalidade === 1 || j.modalidade === 5) {
      vj = cent(j.valorPerc) * dias;
    } else {
      // fator = percentual / 100 / n, truncado em 6 casas: em milionésimos = centésimos × 100 / n
      const fatorMicro = (centesimos(j.valorPerc) * 100n) / BigInt(DIVISOR_JUROS[j.modalidade]!);
      vj = (base * fatorMicro * dias) / 1_000_000n;
    }
  }

  // Multa (Eq. 12 a 14): k = 1 se houve atraso
  let vm = 0n;
  const m = valor.multa;
  if (m && diasCorridosDepois > 0) vm = m.modalidade === 1 ? cent(m.valorPerc) : percentualDe(base, m.valorPerc);

  const vf = vo - va - vd + vj + vm;
  const s = (c: bigint) => fromCents(Number(c));
  return {
    original: valor.original,
    ...(va > 0n && { abatimento: s(va) }),
    ...(vd > 0n && { desconto: s(vd) }),
    ...(vj > 0n && { juros: s(vj) }),
    ...(vm > 0n && { multa: s(vm) }),
    final: s(vf > 0n ? vf : 0n),
  };
}

/**
 * Último dia em que a cobrança pode ser paga: a validade conta da data de vencimento informada, e só o
 * resultado é prorrogado para dia útil. É o que o exemplo da própria spec exige (vence 2020-12-25,
 * validade 10: 2021-01-05 já é inválido, então o último dia é 2021-01-04).
 */
export const ultimoDiaDePagamento = (dataDeVencimento: string, validadeAposVencimento: number): string =>
  prorrogar(somarDias(dataDeVencimento, validadeAposVencimento));
