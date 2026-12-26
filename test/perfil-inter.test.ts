import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type ConfigParcial } from '../src/app.js';
import { CHAVE, cobValida, TXID } from './helpers.js';

const abertos: { close(): Promise<unknown> }[] = [];
afterEach(async () => { await Promise.all(abertos.splice(0).map((a) => a.close())); });

const form = { 'content-type': 'application/x-www-form-urlencoded' };
const credenciais = 'client_id=pix-local&client_secret=pix-local&grant_type=client_credentials';

async function inter(config: ConfigParcial = {}) {
  const pix = buildApp({ perfil: 'inter', devolucaoDelayMs: 5, ...config });
  abertos.push(pix.app);
  const tok = await pix.app.inject({ method: 'POST', url: '/oauth/v2/token', headers: form, payload: `${credenciais}&scope=cob.write cob.read pix.write pix.read webhook.write webhook.read` });
  return { ...pix, tok, auth: { authorization: `Bearer ${tok.json().access_token}` } };
}

/** Receptor "https" de mentira: o Inter só aceita https no cadastro, então gravamos a URL http direto no estado. */
async function receptor(respostas: number[] = []) {
  const urls: string[] = [];
  const server = createServer((req, res) => { urls.push(req.url ?? ''); req.resume(); res.statusCode = respostas.shift() ?? 200; res.end(); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  abertos.push({ close: () => new Promise((r) => server.close(r)) });
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, urls };
}

describe('perfil Inter', () => {
  it('token em /oauth/v2/token, com scope obrigatório e validade de uma hora', async () => {
    const { app, tok } = await inter();
    expect(tok.statusCode).toBe(200);
    expect(tok.json().expires_in).toBe(3600);
    const semScope = await app.inject({ method: 'POST', url: '/oauth/v2/token', headers: form, payload: credenciais });
    expect(semScope.statusCode).toBe(400);
    expect(semScope.json().detail).toContain('scope');
    expect((await app.inject({ method: 'POST', url: '/oauth/token', headers: form, payload: credenciais })).statusCode).toBe(404);
  });

  it('rotas sob /pix/v2 e erros no formato RFC 7807 do BACEN', async () => {
    const { app, auth } = await inter();
    expect((await app.inject({ method: 'PUT', url: `/pix/v2/cob/${TXID}`, headers: auth, payload: cobValida() })).statusCode).toBe(201);
    const ruim = await app.inject({ method: 'GET', url: '/pix/v2/cob/naoexisteabcdefghijklmnopqr', headers: auth });
    expect(ruim.headers['content-type']).toContain('application/problem+json');
    expect(ruim.json().type).toBe('https://pix.bcb.gov.br/api/v2/error/CobNaoEncontrado');
  });

  it('x-conta-corrente é opcional, mas recusa zeros à esquerda', async () => {
    const { app, auth } = await inter();
    const url = `/pix/v2/cob/${TXID}`;
    expect((await app.inject({ method: 'PUT', url, headers: { ...auth, 'x-conta-corrente': '123456' }, payload: cobValida() })).statusCode).toBe(201);
    expect((await app.inject({ method: 'GET', url, headers: { ...auth, 'x-conta-corrente': '0123' } })).statusCode).toBe(400);
  });

  it('cadastro de webhook: só https, e responde 204', async () => {
    const { app, auth } = await inter();
    const chave = `/pix/v2/webhook/${encodeURIComponent(CHAVE)}`;
    expect((await app.inject({ method: 'PUT', url: chave, headers: auth, payload: { webhookUrl: 'http://meu.sistema/hook' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: chave, headers: auth, payload: { webhookUrl: 'https://meu.sistema/hook' } })).statusCode).toBe(204);
  });

  it('reenvio: a primeira tentativa e mais 4 (20, 30, 60, 120 min)', async () => {
    const { svc, store } = await inter({ webhook: { intervaloBaseMs: 1 } });
    const destino = await receptor([500, 500, 500, 500, 500, 500]);
    store.webhooks.set(CHAVE, { chave: CHAVE, webhookUrl: `${destino.base}/hook`, criacao: new Date().toISOString() });
    svc.criarCob(cobValida(), TXID);
    svc.pagar(TXID);
    await svc.aguardar();
    expect(destino.urls).toEqual(Array(5).fill('/hook/pix'));
    expect(store.entregas[0]!.status).toBe('falhou');
  });

  it('callbacks: consulta paginada e reenvio por txid', async () => {
    const { app, auth, svc, store } = await inter();
    const destino = await receptor();
    store.webhooks.set(CHAVE, { chave: CHAVE, webhookUrl: `${destino.base}/hook`, criacao: new Date().toISOString() });
    svc.criarCob(cobValida(), TXID);
    svc.pagar(TXID);
    await svc.aguardar();

    const periodo = 'dataHoraInicio=2020-01-01T00:00Z&dataHoraFim=2099-01-01T00:00Z';
    const lista = await app.inject({ method: 'GET', url: `/pix/v2/webhook/callbacks?${periodo}&txid=${TXID}`, headers: auth });
    expect(lista.statusCode).toBe(200);
    expect(lista.json()).toMatchObject({ totalElementos: 1, totalPaginas: 1, primeiraPagina: true, ultimaPagina: true });
    expect(lista.json().data[0]).toMatchObject({ txid: TXID, status: 'entregue' });
    expect((await app.inject({ method: 'GET', url: '/pix/v2/webhook/callbacks', headers: auth })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `/pix/v2/webhook/callbacks?${periodo}&tamanhoPagina=5`, headers: auth })).statusCode).toBe(400);

    const retry = await app.inject({ method: 'POST', url: '/pix/v2/webhook/callbacks/retry', headers: auth, payload: { txId: [TXID, 'outroabcdefghijklmnopqrstuv'], chavePix: CHAVE } });
    expect(retry.json()).toEqual({ foundIds: [TXID] });
    await svc.aguardar();
    expect(destino.urls).toEqual(['/hook/pix', '/hook/pix']);
  });

  it('sandbox: rotas de pagamento só existem com PIX_LOCAL_HOMOLOGACAO=on', async () => {
    const semSandbox = await inter();
    await semSandbox.app.inject({ method: 'PUT', url: `/pix/v2/cob/${TXID}`, headers: semSandbox.auth, payload: cobValida() });
    expect((await semSandbox.app.inject({ method: 'POST', url: `/pix/v2/cob/pagar/${TXID}`, headers: semSandbox.auth, payload: { valor: 123.45 } })).statusCode).toBe(404);

    const { app, auth, store } = await inter({ homologacao: true });
    const cob = (await app.inject({ method: 'PUT', url: `/pix/v2/cob/${TXID}`, headers: auth, payload: cobValida() })).json();
    const pago = await app.inject({ method: 'POST', url: `/pix/v2/cob/pagar/${TXID}`, headers: auth, payload: { valor: 123.45 } });
    expect(pago.statusCode).toBe(201);
    expect(pago.json().e2e).toMatch(/^E[a-zA-Z0-9]{31}$/);
    expect(store.cobs.get(TXID)!.status).toBe('CONCLUIDA');
    expect((await app.inject({ method: 'POST', url: `/pix/v2/cob/pagar/${TXID}`, headers: auth, payload: { valor: '123.45' } })).statusCode).toBe(400);

    const outra = (await app.inject({ method: 'POST', url: '/pix/v2/cob', headers: auth, payload: cobValida({ valor: { original: '50.00' } }) })).json();
    const porQr = await app.inject({ method: 'POST', url: '/pix/v2/sandbox/cob/pagamento', headers: auth, payload: { qrCode: outra.pixCopiaECola, valor: 50 } });
    expect(porQr.statusCode).toBe(200);
    expect(store.cobs.get(outra.txid)!.status).toBe('CONCLUIDA');
    void cob;
  });

  it('cada mania tem fonte no portal oficial do Inter', async () => {
    const { app } = await inter();
    const perfil = (await app.inject({ method: 'GET', url: '/_sim/perfil' })).json();
    for (const m of perfil.manias) expect(m.fonte).toMatch(/^https:\/\/developers\.inter\.co\//);
  });
});

describe('perfil Inter: chave telefone no webhook', () => {
  it('aceita telefone sem "+" e recusa com "+"', async () => {
    const { app, auth } = await inter();
    const semMais = await app.inject({ method: 'PUT', url: '/pix/v2/webhook/5511999999999', headers: auth, payload: { webhookUrl: 'https://meu.sistema/h' } });
    expect(semMais.statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/pix/v2/webhook/5511999999999', headers: auth })).json().chave).toBe('+5511999999999');
    const comMais = await app.inject({ method: 'PUT', url: '/pix/v2/webhook/%2B5511999999999', headers: auth, payload: { webhookUrl: 'https://meu.sistema/h' } });
    expect(comMais.statusCode).toBe(400);
    expect(comMais.json().violacoes[0].razao).toContain('"+"');
  });
});
