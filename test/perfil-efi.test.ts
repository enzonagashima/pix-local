import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type ConfigParcial } from '../src/app.js';
import { parseBrCode } from '../src/brcode.js';
import { CHAVE, cobValida, TXID } from './helpers.js';

const abertos: { close(): Promise<unknown> }[] = [];
afterEach(async () => { await Promise.all(abertos.splice(0).map((a) => a.close())); });

const basic = `Basic ${Buffer.from('pix-local:pix-local').toString('base64')}`;

async function efi(config: ConfigParcial = {}) {
  const pix = buildApp({ perfil: 'efi', devolucaoDelayMs: 5, ...config });
  abertos.push(pix.app);
  // Como na doc do Efí: Basic + corpo JSON
  const tok = await pix.app.inject({ method: 'POST', url: '/oauth/token', headers: { authorization: basic }, payload: { grant_type: 'client_credentials' } });
  const auth = { authorization: `Bearer ${tok.json().access_token}` };
  return { ...pix, tok, auth };
}

async function receptor(respostas: number[] = []) {
  const urls: string[] = [];
  const server = createServer((req, res) => { urls.push(req.url ?? ''); req.resume(); res.statusCode = respostas.shift() ?? 200; res.end(); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  abertos.push({ close: () => new Promise((r) => server.close(r)) });
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, urls };
}

describe('perfil Efí', () => {
  it('token com Basic e corpo JSON, válido por 3600 s, aceitando escopos gn.*', async () => {
    const { tok, app } = await efi();
    expect(tok.statusCode).toBe(200);
    expect(tok.json().expires_in).toBe(3600);
    const gn = await app.inject({ method: 'POST', url: '/oauth/token', headers: { authorization: basic }, payload: { grant_type: 'client_credentials', scope: 'cob.write gn.balance.read' } });
    expect(gn.statusCode).toBe(200);
    const inventado = await app.inject({ method: 'POST', url: '/oauth/token', headers: { authorization: basic }, payload: { grant_type: 'client_credentials', scope: 'gn.inventado' } });
    expect(inventado.statusCode).toBe(400);
  });

  it('rotas sob /v2', async () => {
    const { app, auth } = await efi();
    expect((await app.inject({ method: 'PUT', url: `/v2/cob/${TXID}`, headers: auth, payload: cobValida() })).statusCode).toBe(201);
    expect((await app.inject({ method: 'GET', url: `/cob/${TXID}`, headers: auth })).statusCode).toBe(404);
  });

  it('webhook: + /pix por padrão, e ?ignorar= tira o sufixo', async () => {
    for (const [cadastrada, esperada] of [['/hook', '/hook/pix'], ['/hook?ignorar=', '/hook?ignorar=']] as const) {
      const { app, auth, svc } = await efi();
      const destino = await receptor();
      const put = await app.inject({ method: 'PUT', url: `/v2/webhook/${encodeURIComponent(CHAVE)}`, headers: { ...auth, 'x-skip-mtls-checking': 'true' }, payload: { webhookUrl: destino.base + cadastrada } });
      expect(put.statusCode).toBe(200);
      svc.criarCob(cobValida(), TXID);
      svc.pagar(TXID);
      await svc.aguardar();
      expect(destino.urls).toEqual([esperada]);
    }
  });

  it('reenvio do webhook segue a tabela do Efí: 9 tentativas no total', async () => {
    const { app, auth, svc, store } = await efi({ webhook: { intervaloBaseMs: 1 } });
    const destino = await receptor([500, 500, 500, 500, 500, 500, 500, 500, 500, 500]);
    await app.inject({ method: 'PUT', url: `/v2/webhook/${encodeURIComponent(CHAVE)}`, headers: auth, payload: { webhookUrl: `${destino.base}/h` } });
    svc.criarCob(cobValida(), TXID);
    svc.pagar(TXID);
    await svc.aguardar();
    expect(destino.urls).toHaveLength(9);
    expect(store.entregas[0]!.status).toBe('falhou');
  });

  it('GET /v2/loc/{id}/qrcode devolve copia e cola, imagem SVG em base64 e link', async () => {
    const { app, auth } = await efi();
    const cob = (await app.inject({ method: 'PUT', url: `/v2/cob/${TXID}`, headers: auth, payload: cobValida() })).json();
    const r = await app.inject({ method: 'GET', url: `/v2/loc/${cob.loc.id}/qrcode`, headers: auth });
    expect(r.statusCode).toBe(200);
    const corpo = r.json();
    expect(corpo.qrcode).toBe(cob.pixCopiaECola);
    expect(parseBrCode(corpo.qrcode).crcValido).toBe(true);
    expect(corpo.imagemQrcode).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(Buffer.from(corpo.imagemQrcode.split(',')[1], 'base64').toString()).toContain('<svg');
    expect(corpo.linkVisualizacao).toMatch(/^http:\/\//);
    expect((await app.inject({ method: 'GET', url: '/v2/loc/999/qrcode', headers: auth })).statusCode).toBe(404);
  });

  it('homologação: até R$ 10,00 paga sozinha e dispara webhook; acima fica ATIVA', async () => {
    const { app, auth, svc, store } = await efi({ homologacao: true });
    const destino = await receptor();
    await app.inject({ method: 'PUT', url: `/v2/webhook/${encodeURIComponent(CHAVE)}`, headers: auth, payload: { webhookUrl: `${destino.base}/h` } });
    svc.criarCob(cobValida({ valor: { original: '10.00' } }), TXID);
    svc.criarCob(cobValida({ valor: { original: '10.01' } }), 'acimadolimiteabcdefghijklmn');
    await svc.aguardar();
    expect(store.cobs.get(TXID)!.status).toBe('CONCLUIDA');
    expect(store.cobs.get('acimadolimiteabcdefghijklmn')!.status).toBe('ATIVA');
    expect(destino.urls).toEqual(['/h/pix']);
  });

  it('sem PIX_LOCAL_HOMOLOGACAO nada é pago sozinho', async () => {
    const { svc, store } = await efi();
    svc.criarCob(cobValida({ valor: { original: '1.00' } }), TXID);
    await svc.aguardar();
    expect(store.cobs.get(TXID)!.status).toBe('ATIVA');
  });

  it('cada mania tem fonte oficial do Efí', async () => {
    const { app } = await efi();
    const perfil = (await app.inject({ method: 'GET', url: '/_sim/perfil' })).json();
    expect(perfil.manias.length).toBeGreaterThanOrEqual(8);
    for (const m of perfil.manias) expect(m.fonte).toMatch(/^https:\/\/dev\.efipay\.com\.br\//);
  });
});

describe('perfil Efí: gnExtras', () => {
  it('inclui gnExtras.pagador com CPF mascarado quando o pagamento informa o pagador', async () => {
    const pix = buildApp({ perfil: 'efi', devolucaoDelayMs: 5 });
    abertos.push(pix.app);
    const destino = await receptor();
    pix.store.webhooks.set(CHAVE, { chave: CHAVE, webhookUrl: `${destino.base}/h?ignorar=`, criacao: new Date().toISOString() });
    pix.svc.criarCob(cobValida(), TXID);
    pix.svc.pagar(TXID, { pagador: { nome: 'Gorbadoc Oldbuck', cpf: '12345678909', codigoBanco: '00416968' } });
    await pix.svc.aguardar();
    const corpo = pix.store.entregas[0]!.corpo as { pix: { gnExtras?: unknown }[] };
    expect(corpo.pix[0]!.gnExtras).toEqual({ pagador: { nome: 'Gorbadoc Oldbuck', cpf: '***.456.789-**', codigoBanco: '00416968' } });

    pix.svc.criarCob(cobValida(), 'semPagadorabcdefghijklmnopq');
    pix.svc.pagar('semPagadorabcdefghijklmnopq');
    await pix.svc.aguardar();
    expect((pix.store.entregas[0]!.corpo as { pix: object[] }).pix[0]).not.toHaveProperty('gnExtras');
  });
});
