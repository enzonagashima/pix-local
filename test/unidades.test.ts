import { describe, expect, it } from 'vitest';
import { Clock } from '../src/clock.js';
import { E2EID_REGEX, newEndToEndId, newRtrId, newTxid, TXID_REGEX } from '../src/ids.js';
import { fromCents, toCents } from '../src/money.js';
import { schema, toViolacoes } from '../src/spec.js';

describe('identificadores', () => {
  const agora = new Date('2026-03-05T14:07:00Z');
  it('EndToEndId: E + ISPB + AAAAMMDDHHmm + 11 caracteres', () => {
    const id = newEndToEndId(agora);
    expect(id).toMatch(E2EID_REGEX);
    expect(id.slice(0, 21)).toBe('E99999999202603051407');
  });
  it('rtrId da devolução começa com D', () => {
    expect(newRtrId(agora)).toMatch(/^D99999999202603051407[a-zA-Z0-9]{11}$/);
  });
  it('txid gerado respeita o padrão da spec e não repete', () => {
    const ids = new Set(Array.from({ length: 200 }, newTxid));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(TXID_REGEX);
  });
});

describe('dinheiro em centavos', () => {
  it('converte ida e volta sem erro de ponto flutuante', () => {
    expect(toCents('0.10') + toCents('0.20')).toBe(30);
    expect(fromCents(toCents('1234.56'))).toBe('1234.56');
    expect(fromCents(5)).toBe('0.05');
  });
  it('recusa formatos que a API não aceita', () => {
    for (const v of ['1,00', '1.0', '.50', '-1.00', '1.000']) expect(() => toCents(v)).toThrow(RangeError);
  });
});

describe('relógio virtual', () => {
  it('avança e volta ao normal', () => {
    const c = new Clock();
    const antes = c.now().getTime();
    c.advance(3600);
    expect(c.now().getTime() - antes).toBeGreaterThanOrEqual(3_600_000);
    c.reset();
    expect(c.offsetSeconds).toBe(0);
  });
  it('não volta no tempo', () => {
    expect(() => new Clock().advance(-1)).toThrow(RangeError);
  });
});

describe('violações a partir do schema oficial', () => {
  it('aponta o campo no formato do BACEN', () => {
    const validar = schema('CobSolicitada');
    expect(validar({ valor: { original: 123 }, chave: 'x' })).toBe(false);
    const props = toViolacoes(validar.errors, 'cob').map((v) => v.propriedade);
    expect(props).toContain('cob.valor.original');
  });
  it('campo obrigatório ausente vira propriedade com o nome do campo', () => {
    const validar = schema('CobSolicitada');
    validar({ valor: { original: '1.00' } });
    expect(toViolacoes(validar.errors, 'cob')).toContainEqual({
      propriedade: 'cob.chave',
      razao: 'O campo cob.chave não respeita o _schema_.',
    });
  });
});

describe('correção dos padrões com barras da spec oficial', () => {
  it('CPF válido passa no schema PessoaFisica depois da correção', () => {
    expect(schema('PessoaFisica')({ cpf: '12345678909', nome: 'Fulano' })).toBe(true);
    expect(schema('PessoaFisica')({ cpf: '123', nome: 'Fulano' })).toBe(false);
  });
  it('corrige exatamente os padrões no formato /.../', async () => {
    const { corrigirPadroes } = await import('../src/spec.js');
    const doc = { a: { pattern: '/^\\d{11}$/' }, b: [{ pattern: '^[0-9]{3}$' }], c: { pattern: '/' } };
    expect(corrigirPadroes(doc)).toBe(1);
    expect(doc.a.pattern).toBe('^\\d{11}$');
    expect(doc.b[0]!.pattern).toBe('^[0-9]{3}$');
  });
});
