import { randomBytes, randomUUID } from 'node:crypto';

const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export function randomAlnum(length: number): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += ALNUM[bytes[i]! % ALNUM.length];
  return out;
}

/** ISPB fictício do "PSP" emulado. */
export const ISPB = '99999999';

const stamp = (d: Date) =>
  d.toISOString().replace(/[-:T]/g, '').slice(0, 12); // AAAAMMDDHHmm (UTC)

/** EndToEndId: E + ISPB(8) + AAAAMMDDHHmm(12) + 11 caracteres = 32. */
export const newEndToEndId = (now: Date) => `E${ISPB}${stamp(now)}${randomAlnum(11)}`;

/** ReturnIdentification da devolução: D + ISPB(8) + AAAAMMDDHHmm(12) + 11 = 32. */
export const newRtrId = (now: Date) => `D${ISPB}${stamp(now)}${randomAlnum(11)}`;

/** txid gerado pelo PSP no POST /cob: 32 caracteres alfanuméricos. */
export const newTxid = () => randomUUID().replaceAll('-', '');

export const newLocationToken = () => randomUUID().replaceAll('-', '');

export const TXID_REGEX = /^[a-zA-Z0-9]{26,35}$/;
export const E2EID_REGEX = /^[a-zA-Z0-9]{32}$/;
export const DEVOLUCAO_ID_REGEX = /^[a-zA-Z0-9]{1,35}$/;
export const VALOR_REGEX = /^\d{1,10}\.\d{2}$/;
