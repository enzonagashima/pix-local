import { describe, expect, it } from 'vitest';
import { crc16, dynamicBrCode, parseBrCode } from '../src/brcode.js';

describe('crc16 (CRC16-CCITT-FALSE)', () => {
  it('bate com o vetor de teste padrão do algoritmo', () => {
    expect(crc16('123456789')).toBe('29B1');
  });

  it('sempre devolve 4 dígitos hexadecimais maiúsculos', () => {
    for (const texto of ['', 'a', '000201', 'Pix Local']) expect(crc16(texto)).toMatch(/^[0-9A-F]{4}$/);
  });
});

describe('BR Code dinâmico', () => {
  const codigo = dynamicBrCode({ location: 'localhost:8080/qr/abc123', nomeRecebedor: 'Padaria São João Ltda', cidade: 'São Paulo' });

  it('tem CRC válido e campos obrigatórios do EMV', () => {
    const { campos, crcValido } = parseBrCode(codigo);
    expect(crcValido).toBe(true);
    expect(campos['00']).toBe('01');
    expect(campos['01']).toBe('12');
    expect(campos['53']).toBe('986');
    expect(campos['58']).toBe('BR');
  });

  it('aponta para a URL do payload dentro do GUI br.gov.bcb.pix', () => {
    const conta = parseBrCode(parseBrCode(codigo).campos['26']!).campos;
    expect(conta['00']).toBe('br.gov.bcb.pix');
    expect(conta['25']).toBe('localhost:8080/qr/abc123');
  });

  it('remove acentos e limita nome (25) e cidade (15)', () => {
    const { campos } = parseBrCode(codigo);
    expect(campos['59']).toBe('PADARIA SAO JOAO LTDA');
    expect(campos['60']).toBe('SAO PAULO');
    const longo = parseBrCode(dynamicBrCode({ location: 'x/y', nomeRecebedor: 'A'.repeat(40), cidade: 'B'.repeat(40) })).campos;
    expect(longo['59']).toHaveLength(25);
    expect(longo['60']).toHaveLength(15);
  });

  it('detecta código adulterado', () => {
    const adulterado = codigo.replace('986', '840');
    expect(parseBrCode(adulterado).crcValido).toBe(false);
  });
});
