import { describe, expect, it } from 'vitest';
import { calcularValorCobv, ultimoDiaDePagamento } from '../src/cobv-calculo.js';
import { diasUteisEntre, ehDiaUtil, pascoa, prorrogar } from '../src/dias.js';

describe('calendário bancário nacional', () => {
  it('Páscoa e feriados móveis', () => {
    expect(pascoa(2026)).toBe('2026-04-05');
    expect(pascoa(2027)).toBe('2027-03-28');
    expect(ehDiaUtil('2026-02-16')).toBe(false); // Carnaval
    expect(ehDiaUtil('2026-04-03')).toBe(false); // Sexta-feira Santa
    expect(ehDiaUtil('2026-06-04')).toBe(false); // Corpus Christi
    expect(ehDiaUtil('2026-11-20')).toBe(false); // Consciência Negra
    expect(ehDiaUtil('2026-12-28')).toBe(true);
  });

  it('vencimento em fim de semana ou feriado vai para o próximo dia útil', () => {
    expect(prorrogar('2026-12-26')).toBe('2026-12-28'); // sábado
    expect(prorrogar('2026-12-25')).toBe('2026-12-28'); // Natal numa sexta
    expect(prorrogar('2026-12-29')).toBe('2026-12-29');
  });

  it('conta dias úteis no intervalo (de, até]', () => {
    expect(diasUteisEntre('2026-12-24', '2026-12-29')).toBe(2); // pula Natal e fim de semana
  });
});

describe('valor da cobrança com vencimento (Manual, Anexo III, seção 4)', () => {
  it('exemplo do manual: desconto fixo de 300,00 até 10/12/2020', () => {
    const valor = { original: '1000.00', desconto: { modalidade: 1, descontoDataFixa: [{ data: '2020-12-10', valorPerc: '300.00' }] } };
    expect(calcularValorCobv(valor, '2020-12-15', '2020-12-10')).toEqual({ original: '1000.00', desconto: '300.00', final: '700.00' });
    expect(calcularValorCobv(valor, '2020-12-15', '2020-12-11').final).toBe('1000.00');
  });

  it('exemplo do manual: 100,00 por dia corrido de antecipação, 3 dias = 300,00', () => {
    const valor = { original: '1000.00', desconto: { modalidade: 3, valorPerc: '100.00' } };
    expect(calcularValorCobv(valor, '2020-12-10', '2020-12-07').desconto).toBe('300.00');
    expect(calcularValorCobv(valor, '2020-12-10', '2020-12-10').desconto).toBeUndefined();
  });

  it('abatimento percentual reduz a base de juros e multa', () => {
    const valor = { original: '100.00', abatimento: { modalidade: 2, valorPerc: '10.00' }, multa: { modalidade: 2, valorPerc: '2.00' } };
    // base 90,00; multa 2% = 1,80
    expect(calcularValorCobv(valor, '2026-12-29', '2026-12-30')).toEqual({ original: '100.00', abatimento: '10.00', multa: '1.80', final: '91.80' });
  });

  it('juros de 1% ao mês em dias corridos: fator 0,000333 por dia, truncado', () => {
    const valor = { original: '1000.00', juros: { modalidade: 3, valorPerc: '1.00' } };
    // 10 dias de atraso: 1000 × 0,000333 × 10 = 3,33
    expect(calcularValorCobv(valor, '2026-12-01', '2026-12-11').juros).toBe('3.33');
  });

  it('juros por valor fixo em dias úteis contam só dias úteis', () => {
    const valor = { original: '100.00', juros: { modalidade: 5, valorPerc: '0.50' } };
    // vence 24/12 (quinta); paga 29/12: dias úteis 28 e 29 = 2
    expect(calcularValorCobv(valor, '2026-12-24', '2026-12-29').juros).toBe('1.00');
  });

  it('multa só depois do vencimento, e vencimento no sábado não gera atraso na segunda', () => {
    const valor = { original: '50.00', multa: { modalidade: 1, valorPerc: '5.00' } };
    expect(calcularValorCobv(valor, '2026-12-26', '2026-12-28').multa).toBeUndefined();
    expect(calcularValorCobv(valor, '2026-12-26', '2026-12-29').multa).toBe('5.00');
  });

  it('último dia de pagamento: vencimento + validade, prorrogados', () => {
    expect(ultimoDiaDePagamento('2020-12-25', 10)).toBe('2021-01-04');
  });
});
