/**
 * Datas no formato AAAA-MM-DD e dias úteis bancários nacionais.
 *
 * O Manual de Padrões diz que, sem o código do município do pagador, o PSP recebedor não considera
 * feriados estaduais nem municipais. Ficam os feriados nacionais e os dias sem expediente bancário do
 * calendário nacional (Carnaval, Sexta-feira Santa, Corpus Christi). Ver DECISOES D17.
 */

const DIA_MS = 86_400_000;

export const paraData = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
export const deData = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const somarDias = (iso: string, dias: number): string => deData(paraData(iso) + dias * DIA_MS);
export const diferencaDias = (de: string, ate: string): number => Math.round((paraData(ate) - paraData(de)) / DIA_MS);

/** Data de hoje em Brasília (UTC-3, sem horário de verão desde 2019). */
export const hojeEmBrasilia = (agora: Date): string => deData(agora.getTime() - 3 * 3_600_000);

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function pascoa(ano: number): string {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

const cache = new Map<number, Set<string>>();

export function feriadosNacionais(ano: number): Set<string> {
  let feriados = cache.get(ano);
  if (!feriados) {
    const p = pascoa(ano);
    const fixos = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '12-25', ...(ano >= 2024 ? ['11-20'] : [])];
    feriados = new Set([
      ...fixos.map((md) => `${ano}-${md}`),
      somarDias(p, -48), // Carnaval, segunda
      somarDias(p, -47), // Carnaval, terça
      somarDias(p, -2), // Sexta-feira Santa
      somarDias(p, 60), // Corpus Christi
    ]);
    cache.set(ano, feriados);
  }
  return feriados;
}

export function ehDiaUtil(iso: string): boolean {
  const semana = new Date(paraData(iso)).getUTCDay();
  return semana !== 0 && semana !== 6 && !feriadosNacionais(Number(iso.slice(0, 4))).has(iso);
}

/** Vencimento em fim de semana ou feriado passa para o próximo dia útil. */
export function prorrogar(iso: string): string {
  let d = iso;
  while (!ehDiaUtil(d)) d = somarDias(d, 1);
  return d;
}

/** Dias úteis no intervalo (de, ate]: conta 'ate' e não conta 'de'. */
export function diasUteisEntre(de: string, ate: string): number {
  let n = 0;
  for (let d = somarDias(de, 1); paraData(d) <= paraData(ate); d = somarDias(d, 1)) if (ehDiaUtil(d)) n += 1;
  return n;
}
