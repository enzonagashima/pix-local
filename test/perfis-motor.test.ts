import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { PERFIS } from '../src/perfis/index.js';
import type { PerfilBanco } from '../src/perfis/tipos.js';
import { CHAVE, cobValida, TXID } from './helpers.js';

/** Banco fictício que usa todos os pontos de ajuste do mecanismo. */
const ficticio: PerfilBanco = {
  id: 'ficticio',
  nome: 'Banco Fictício',
  resumo: 'Só para testar o mecanismo de perfis.',
  documentacao: 'https://exemplo.invalid',
  manias: [{ aspecto: 'rotas.prefixo', descricao: 'Usa /v9.', fonte: 'https://exemplo.invalid/rotas' }],
  rotas: { prefixo: '/v9' },
  oauth: { rota: '/auth/v9/token', expiresIn: 600 },
  requisitos: [{ nome: 'app-key', em: 'query', status: 401, mensagem: 'Falta app-key.' }],
  webhook: {
    montarUrl: (url) => url, // sem sufixo /pix
    cabecalhosEnviados: { 'x-banco': 'ficticio' },
    tentativas: 1,
    validarCadastro: (url) => (url.startsWith('https://') ? [] : [{ propriedade: 'webhook.webhookUrl', razao: 'Só https.' }]),
  },
  erros: {
    formatar: (p) => ({ corpo: { codigo: p.tipo, mensagem: p.detail ?? p.title }, contentType: 'application/json' }),
  },
  ajustarCob: (cob) => ({ ...cob, linkPagamento: `https://pagar.invalid/${String(cob.txid)}` }),
};

beforeAll(() => { PERFIS.ficticio = ficticio; });
afterAll(() => { delete PERFIS.ficticio; });

async function iniciar() {
  const pix = buildApp({ perfil: 'ficticio', devolucaoDelayMs: 5 });
  const tok = await pix.app.inject({
    method: 'POST', url: '/auth/v9/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: 'grant_type=client_credentials&client_id=pix-local&client_secret=pix-local',
  });
  const auth = { authorization: `Bearer ${tok.json().access_token}` };
  return { ...pix, tok, auth };
}

describe('mecanismo de perfis', () => {
  it('perfil inexistente explica quais existem', () => {
    expect(() => buildApp({ perfil: 'nada' })).toThrow(/Disponíveis: bacen/);
  });

  it('token na rota do banco, com a validade do banco', async () => {
    const { tok, app } = await iniciar();
    expect(tok.statusCode).toBe(200);
    expect(tok.json().expires_in).toBe(600);
    expect((await app.inject({ method: 'POST', url: '/oauth/token' })).statusCode).toBe(404);
    await app.close();
  });

  it('rotas sob o prefixo, e a rota sem prefixo não existe', async () => {
    const { app, auth } = await iniciar();
    const ok = await app.inject({ method: 'PUT', url: `/v9/cob/${TXID}?app-key=x`, headers: auth, payload: cobValida() });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().linkPagamento).toBe(`https://pagar.invalid/${TXID}`);
    expect((await app.inject({ method: 'PUT', url: `/cob/${TXID}`, headers: auth, payload: cobValida() })).statusCode).toBe(404);
    await app.close();
  });

  it('requisito ausente e erros no formato do banco', async () => {
    const { app, auth } = await iniciar();
    const semChave = await app.inject({ method: 'GET', url: `/v9/cob/${TXID}`, headers: auth });
    expect(semChave.statusCode).toBe(401);
    expect(semChave.json()).toEqual({ codigo: 'RequisicaoInvalida', mensagem: 'Falta app-key.' });
    const naoAchou = await app.inject({ method: 'GET', url: `/v9/cob/${TXID}?app-key=x`, headers: auth });
    expect(naoAchou.headers['content-type']).toContain('application/json');
    expect(naoAchou.json().codigo).toBe('CobNaoEncontrado');
    await app.close();
  });

  it('cadastro de webhook com regra do banco, URL sem /pix e cabeçalho próprio', async () => {
    const { app, auth, svc, store } = await iniciar();
    const http = await app.inject({ method: 'PUT', url: `/v9/webhook/${encodeURIComponent(CHAVE)}?app-key=x`, headers: auth, payload: { webhookUrl: 'http://a.b/c' } });
    expect(http.statusCode).toBe(400);
    expect(http.json().codigo).toBe('WebhookOperacaoInvalida');

    const recebidos: { url?: string; headers: IncomingHttpHeaders }[] = [];
    const server = createServer((req, res) => { recebidos.push({ url: req.url, headers: req.headers }); req.resume(); res.end(); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const porta = (server.address() as AddressInfo).port;
    // o fictício só aceita https no cadastro; para testar a entrega localmente, gravamos direto no estado
    store.webhooks.set(CHAVE, { chave: CHAVE, webhookUrl: `http://127.0.0.1:${porta}/meu-hook`, criacao: new Date().toISOString() });

    svc.criarCob(cobValida(), TXID);
    svc.pagar(TXID);
    await svc.aguardar();
    await new Promise<void>((r) => server.close(() => r()));

    expect(recebidos).toHaveLength(1);
    expect(recebidos[0]!.url).toBe('/meu-hook');
    expect(recebidos[0]!.headers['x-banco']).toBe('ficticio');
    expect(store.entregas[0]!.tentativas).toHaveLength(1);
    await app.close();
  });

  it('GET /_sim/perfil descreve o banco e lista as manias com fonte', async () => {
    const { app } = await iniciar();
    const r = (await app.inject({ method: 'GET', url: '/_sim/perfil' })).json();
    expect(r).toMatchObject({ id: 'ficticio', prefixo: '/v9', rotaToken: '/auth/v9/token', validadeToken: 600 });
    expect(r.manias[0].fonte).toMatch(/^https:\/\//);
    const todos = (await app.inject({ method: 'GET', url: '/_sim/perfis' })).json();
    expect(todos.map((p: { id: string }) => p.id)).toContain('bacen');
    await app.close();
  });
});
