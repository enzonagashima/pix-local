import { afterEach, expect } from 'vitest';
import { buildApp, type PixLocal } from '../src/app.js';
import type { ConfigParcial } from '../src/app.js';
import { validarContrato } from './contrato.js';

export const CHAVE = 'pixlocal@exemplo.com.br';
export const TXID = 'pedido42abcdefghijklmnopqrstu';

const abertos: PixLocal[] = [];
afterEach(async () => {
  await Promise.all(abertos.splice(0).map((p) => p.app.close()));
});

export async function iniciar(config: ConfigParcial = {}) {
  const pix = buildApp({ devolucaoDelayMs: 10, webhook: { maxTentativas: 3, intervaloBaseMs: 10, timeoutMs: 1000 }, ...config });
  abertos.push(pix);
  const tok = await pix.app.inject({
    method: 'POST',
    url: '/oauth/token',
    headers: {
      authorization: `Basic ${Buffer.from('pix-local:pix-local').toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    payload: 'grant_type=client_credentials',
  });
  const token = tok.json().access_token as string;

  /**
   * Chama a API e valida a resposta contra a spec oficial.
   * `rota` é o template da spec (ex.: /cob/{txid}); `params` preenche as variáveis.
   */
  async function api(metodo: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE', rota: string, opts: { params?: Record<string, string>; body?: unknown; query?: Record<string, string>; headers?: Record<string, string> } = {}) {
    let url = rota;
    for (const [k, v] of Object.entries(opts.params ?? {})) url = url.replace(`{${k}}`, encodeURIComponent(v));
    if (opts.query) url += `?${new URLSearchParams(opts.query)}`;
    const res = await pix.app.inject({
      method: metodo,
      url,
      headers: { authorization: `Bearer ${token}`, ...opts.headers },
      ...(opts.body !== undefined && { payload: opts.body as object }),
    });
    const corpo = res.body ? res.json() : undefined;
    expect(validarContrato(metodo, rota, res.statusCode, corpo), `${metodo} ${url} -> ${res.statusCode}`).toEqual([]);
    return { status: res.statusCode, corpo, headers: res.headers };
  }

  return { ...pix, token, api };
}

export const cobValida = (extra: Record<string, unknown> = {}) => ({
  calendario: { expiracao: 3600 },
  devedor: { cpf: '12345678909', nome: 'Francisco da Silva' },
  valor: { original: '123.45' },
  chave: CHAVE,
  solicitacaoPagador: 'Serviço realizado.',
  ...extra,
});
