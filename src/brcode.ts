/**
 * BR Code (Pix Copia e Cola) no padrão EMV QRCPS, conforme o Manual de Padrões
 * para Iniciação do Pix. Para cobrança dinâmica o QR aponta para a URL do payload.
 */

/** CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF), como exige o campo 63. */
export function crc16(payload: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(payload, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

const field = (id: string, value: string) => {
  const length = Buffer.byteLength(value, 'utf8');
  if (length > 99) throw new RangeError(`Campo ${id} excede 99 bytes`);
  return `${id}${String(length).padStart(2, '0')}${value}`;
};

/** Remove acentos e caracteres fora do conjunto aceito pelos apps de banco. */
const sanitize = (text: string, max: number) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^A-Za-z0-9 .\-]/g, '')
    .toUpperCase()
    .slice(0, max)
    .trim();

export interface DynamicBrCode {
  /** URL do payload, sem esquema (ex.: localhost:8080/qr/abc). */
  location: string;
  nomeRecebedor: string;
  cidade: string;
}

export function dynamicBrCode({ location, nomeRecebedor, cidade }: DynamicBrCode): string {
  const body =
    field('00', '01') + // Payload Format Indicator
    field('01', '12') + // Point of Initiation Method: 12 = QR dinâmico de uso único
    field('26', field('00', 'br.gov.bcb.pix') + field('25', location)) +
    field('52', '0000') + // Merchant Category Code
    field('53', '986') + // Moeda: real
    field('58', 'BR') +
    field('59', sanitize(nomeRecebedor, 25) || 'RECEBEDOR') +
    field('60', sanitize(cidade, 15) || 'BRASIL') +
    field('62', field('05', '***')) + // txid fica no payload JSON, não no QR
    '6304';
  return body + crc16(body);
}

/** Lê um BR Code em pares id/valor e confere o CRC. Útil para testes e para o painel. */
export function parseBrCode(code: string): { campos: Record<string, string>; crcValido: boolean } {
  const campos: Record<string, string> = {};
  let i = 0;
  while (i < code.length) {
    const id = code.slice(i, i + 2);
    const len = Number(code.slice(i + 2, i + 4));
    if (!Number.isInteger(len)) throw new SyntaxError(`Tamanho inválido no campo ${id}`);
    campos[id] = code.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  const semCrc = code.slice(0, -4);
  return { campos, crcValido: crc16(semCrc) === code.slice(-4) };
}
