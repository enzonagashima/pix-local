import { VALOR_REGEX } from './ids.js';

/** Valores da API Pix são strings "123.45". Contas em centavos inteiros, nunca em float. */
export const toCents = (valor: string): number => {
  if (!VALOR_REGEX.test(valor)) throw new RangeError(`Valor inválido: ${valor}`);
  const [reais, centavos] = valor.split('.') as [string, string];
  return Number(reais) * 100 + Number(centavos);
};

export const fromCents = (cents: number): string => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
