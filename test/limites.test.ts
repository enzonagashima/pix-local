import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type ConfigParcial } from '../src/app.js';
import { LimitadorDeTaxa } from '../src/limites.js';
import { cobValida, TXID } from './helpers.js';

const abertos: { close(): Promise<unknown> }[] = [];
afterEach(async () => { await Promise.all(abertos.splice(0).map((a) => a.close())); });

const form = { 'content-type': 'application/x-www-form-urlencoded' };
const token = 'client_id=pix-local&client_secret=pix-local&grant_type=client_credentials&scope=cob.write cob.read webhook.read';

async function inter(config: ConfigParcial = {}) {
  const pix = buildApp({ perfil: 'inter', limites: true, ...config });
  abertos.push(pix.app);
  return pix;
}

describe('limitador de taxa', () => {
  it('janela deslizante por rota e método', () => {
    let agora = 0;
    const l = new LimitadorDeTaxa([{ rota: /^\/x/, janelaMs: 1000, maximo: 2 }], false, () => agora);
    expect(l.registrar('GET', '/x')).toBeUndefined();
    expect(l.registrar('GET', '/x')).toBeUndefined();
    expect(l.registrar('GET', '/x')).toBe(1);
    expect(l.registrar('POST', '/x')).toBeUndefined(); // outro contador
    agora = 1001;
    expect(l.registrar('GET', '/x')).toBeUndefined();
  });

  it('usa o limite do sandbox quando há um e a homologação está ligada', () => {
    const regras = [{ rota: /^\//, janelaMs: 60_000, maximo: 3, maximoHomologacao: 1 }];
    const prod = new LimitadorDeTaxa(regras, false);
    const sandbox = new LimitadorDeTaxa(regras, true);
    expect([1, 2, 3, 4].map(() => prod.registrar('GET', '/a'))).toEqual([undefined, undefined, undefined, 60]);
    expect(sandbox.registrar('GET', '/a')).toBeUndefined();
    expect(sandbox.registrar('GET', '/a')).toBeDefined();
  });
});

describe('limites do Inter (PIX_LOCAL_LIMITES=on)', () => {
  it('token: a 6ª chamada no minuto recebe 429 com Retry-After', async () => {
    const { app } = await inter();
    const status = [];
    for (let i = 0; i < 6; i += 1) status.push((await app.inject({ method: 'POST', url: '/oauth/v2/token', headers: form, payload: token })).statusCode);
    expect(status).toEqual([200, 200, 200, 200, 200, 429]);
    const r = await app.inject({ method: 'POST', url: '/oauth/v2/token', headers: form, payload: token });
    expect(r.headers['retry-after']).toMatch(/^\d+$/);
    expect(r.json()).toMatchObject({ status: 429, type: 'https://pix.bcb.gov.br/api/v2/error/LimiteDeRequisicoes' });
  });

  it('sandbox: GET /cob/{txid} limitado a 10 por minuto', async () => {
    const { app } = await inter({ homologacao: true });
    const auth = { authorization: `Bearer ${(await app.inject({ method: 'POST', url: '/oauth/v2/token', headers: form, payload: token })).json().access_token}` };
    await app.inject({ method: 'PUT', url: `/pix/v2/cob/${TXID}`, headers: auth, payload: cobValida() });
    const status = [];
    for (let i = 0; i < 11; i += 1) status.push((await app.inject({ method: 'GET', url: `/pix/v2/cob/${TXID}`, headers: auth })).statusCode);
    expect(status.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(status[10]).toBe(429);
  });

  it('sem PIX_LOCAL_LIMITES nada é limitado, e /_sim nunca é', async () => {
    const { app } = await inter({ limites: false });
    for (let i = 0; i < 8; i += 1) expect((await app.inject({ method: 'POST', url: '/oauth/v2/token', headers: form, payload: token })).statusCode).toBe(200);
    const comLimite = await inter();
    for (let i = 0; i < 30; i += 1) expect((await comLimite.app.inject({ method: 'GET', url: '/_sim/relogio' })).statusCode).toBe(200);
  });
});
