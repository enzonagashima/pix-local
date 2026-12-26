import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type ConfigParcial } from '../src/app.js';
import { parseBrCode } from '../src/brcode.js';
import { CHAVE, cobValida, TXID } from './helpers.js';

const abertos: { close(): Promise<unknown> }[] = [];
afterEach(async () => { await Promise.all(abertos.splice(0).map((a) => a.close())); });

const basic = { authorization: `Basic ${Buffer.from('pix-local:pix-local').toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' };

async function iniciar(perfil: string, rotaToken: string, config: ConfigParcial = {}, scope?: string) {
  const pix = buildApp({ perfil, devolucaoDelayMs: 5, ...config });
  abertos.push(pix.app);
  const tok = await pix.app.inject({ method: 'POST', url: rotaToken, headers: basic, payload: `grant_type=client_credentials${scope ? `&scope=${scope}` : ''}` });
  return { ...pix, tok, auth: { authorization: `Bearer ${tok.json().access_token}` } };
}

async function receptor() {
  const urls: string[] = [];
  const server = createServer((req, res) => { urls.push(req.url ?? ''); req.resume(); res.end(); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  abertos.push({ close: () => new Promise((r) => server.close(r)) });
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, urls };
}

describe('perfil Bradesco', () => {
  it('rotas sob /v2 e erros com correlationId', async () => {
    const { app, auth } = await iniciar('bradesco', '/oauth/token');
    expect((await app.inject({ method: 'PUT', url: `/v2/cob/${TXID}`, headers: auth, payload: cobValida() })).statusCode).toBe(201);
    const erro = await app.inject({ method: 'GET', url: '/v2/cob/naoexisteabcdefghijklmnopqr', headers: auth });
    expect(erro.statusCode).toBe(404);
    expect(erro.json().correlationId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('txid repetido no PUT /cob: 412 com código 4001', async () => {
    const { app, auth } = await iniciar('bradesco', '/oauth/token');
    await app.inject({ method: 'PUT', url: `/v2/cob/${TXID}`, headers: auth, payload: cobValida() });
    const repetido = await app.inject({ method: 'PUT', url: `/v2/cob/${TXID}`, headers: auth, payload: cobValida() });
    expect(repetido.statusCode).toBe(412);
    expect(repetido.json().detail).toMatch(/^4001/);
  });

  it('PATCH não altera o devedor', async () => {
    const { app, auth } = await iniciar('bradesco', '/oauth/token');
    await app.inject({ method: 'PUT', url: `/v2/cob/${TXID}`, headers: auth, payload: cobValida() });
    const r = await app.inject({ method: 'PATCH', url: `/v2/cob/${TXID}`, headers: auth, payload: { devedor: { cpf: '98765432100', nome: 'Outro' } } });
    expect(r.statusCode).toBe(400);
    expect(r.json().violacoes.map((v: { propriedade: string }) => v.propriedade)).toEqual(['cob.devedor.cpf', 'cob.devedor.nome']);
  });

  it('GET /pix sem resultado responde 404', async () => {
    const { app, auth } = await iniciar('bradesco', '/oauth/token');
    const r = await app.inject({ method: 'GET', url: '/v2/pix?inicio=2020-01-01T00:00:00Z&fim=2099-01-01T00:00:00Z', headers: auth });
    expect(r.statusCode).toBe(404);
  });

  it('PUT /v2/cob-emv/{txid} devolve emv, imagem PNG em base64 e a cobrança', async () => {
    const { app, auth } = await iniciar('bradesco', '/oauth/token');
    const r = await app.inject({ method: 'PUT', url: `/v2/cob-emv/${TXID}`, headers: auth, payload: { ...cobValida(), nomePersonalizacaoQr: 'Minha Loja' } });
    expect(r.statusCode).toBe(201);
    const { emv, base64, cob } = r.json();
    expect(parseBrCode(emv).crcValido).toBe(true);
    expect(Buffer.from(base64, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect(cob.txid).toBe(TXID);
    const longo = await app.inject({ method: 'PUT', url: '/v2/cob-emv/outrotxidabcdefghijklmnopq', headers: auth, payload: { ...cobValida(), nomePersonalizacaoQr: 'Nome grande demais aqui' } });
    expect(longo.statusCode).toBe(400);
  });
});

describe('perfil Sicredi', () => {
  it('rotas sob /api/v2 e token com jti', async () => {
    const { app, auth, tok } = await iniciar('sicredi', '/oauth/token');
    expect(tok.json()).toMatchObject({ expires_in: 3599, jti: expect.any(String) });
    expect((await app.inject({ method: 'PUT', url: `/api/v2/cob/${TXID}`, headers: auth, payload: cobValida() })).statusCode).toBe(201);
  });

  it('escopo não habilitado responde 400, não 403', async () => {
    const { app, auth } = await iniciar('sicredi', '/oauth/token', {}, 'cob.read');
    const r = await app.inject({ method: 'PUT', url: `/api/v2/cob/${TXID}`, headers: auth, payload: cobValida() });
    expect(r.statusCode).toBe(400);
    expect(r.json().correlationId).toBeDefined();
  });

  it('webhook só em https na porta 443', async () => {
    const { app, auth } = await iniciar('sicredi', '/oauth/token');
    const url = `/api/v2/webhook/${encodeURIComponent(CHAVE)}`;
    expect((await app.inject({ method: 'PUT', url, headers: auth, payload: { webhookUrl: 'https://meu.sistema:8443/h' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url, headers: auth, payload: { webhookUrl: 'http://meu.sistema/h' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url, headers: auth, payload: { webhookUrl: 'https://meu.sistema/h' } })).statusCode).toBe(200);
  });
});

describe('perfil Cielo', () => {
  it('token em /v2/oauth/access-token respondendo 201; rotas sob /cielo-pix/v1', async () => {
    const { app, auth, tok } = await iniciar('cielo', '/v2/oauth/access-token');
    expect(tok.statusCode).toBe(201);
    expect((await app.inject({ method: 'PUT', url: `/cielo-pix/v1/cob/${TXID}`, headers: auth, payload: cobValida() })).statusCode).toBe(201);
  });

  it('erros sem violacoes', async () => {
    const { app, auth } = await iniciar('cielo', '/v2/oauth/access-token');
    const r = await app.inject({ method: 'PUT', url: `/cielo-pix/v1/cob/${TXID}`, headers: auth, payload: cobValida({ valor: { original: '1,00' } }) });
    expect(r.statusCode).toBe(400);
    expect(Object.keys(r.json()).sort()).toEqual(['detail', 'status', 'title', 'type']);
  });

  it('webhook na URL cadastrada, sem /pix', async () => {
    const { svc, store } = await iniciar('cielo', '/v2/oauth/access-token');
    const destino = await receptor();
    store.webhooks.set(CHAVE, { chave: CHAVE, webhookUrl: `${destino.base}/hook`, criacao: '' });
    svc.criarCob(cobValida(), TXID);
    svc.pagar(TXID);
    await svc.aguardar();
    expect(destino.urls).toEqual(['/hook']);
  });
});

describe('todos os perfis', () => {
  it('cada mania de cada perfil tem fonte https', async () => {
    const { PERFIS } = await import('../src/perfis/index.js');
    for (const perfil of Object.values(PERFIS)) {
      for (const m of perfil.manias) expect(m.fonte, `${perfil.id}: ${m.aspecto}`).toMatch(/^https:\/\//);
    }
    expect(Object.keys(PERFIS)).toEqual(['bacen', 'efi', 'inter', 'bradesco', 'sicredi', 'cielo']);
  });
});
