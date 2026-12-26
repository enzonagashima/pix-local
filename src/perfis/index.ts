import { bacen } from './bacen.js';
import { efi } from './efi.js';
import { bradesco } from './bradesco.js';
import { cielo } from './cielo.js';
import { inter } from './inter.js';
import { sicredi } from './sicredi.js';
import type { PerfilBanco } from './tipos.js';

export type { PerfilBanco, Mania, Requisito } from './tipos.js';

/** Perfis disponíveis. Cada banco fica no seu arquivo, com as fontes de cada mania. */
export const PERFIS: Record<string, PerfilBanco> = { bacen, efi, inter, bradesco, sicredi, cielo };

export function obterPerfil(id: string): PerfilBanco {
  const perfil = PERFIS[id];
  if (!perfil) {
    throw new Error(`Perfil "${id}" não existe. Disponíveis: ${Object.keys(PERFIS).join(', ')}.`);
  }
  return perfil;
}
