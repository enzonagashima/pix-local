import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { Clock } from '../src/clock.js';
import { bacen } from '../src/perfis/bacen.js';
import { Store } from '../src/store.js';
import { lerCaos, WebhookDispatcher } from '../src/webhooks.js';
import { CHAVE, cobValida, TXID } from './helpers.js';

const abertos: { close(): Promise<unknown> }[] = [];
afterEach(async () => { await Promise.all(abertos.splice(0).map((a) => a.close())); });

async function receptor() {
  const corpos: { pix: { endToEndId: string }[] }[] = [];
  const server = createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { corpos.push(JSON.parse(b)); res.end(); }); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  abertos.push({ close: () => new Promise((r) => server.close(r)) });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/h`, corpos };
}

describe('PIX_LOCAL_CAOS', () => {
  it('lê o formato atraso=,duplicar=,desordem=', () => {
    expect(lerCaos('atraso=200, duplicar=0.5,desordem=1000')).toEqual({ atrasoMs: 200, duplicar: 0.5, desordemMs: 1000 });
    expect(lerCaos(undefined)).toEqual({ atrasoMs: 0, duplicar: 0, desordemMs: 0 });
    expect(() => lerCaos('explodir=1')).toThrow(/desconhecida/);
    expect(() => lerCaos('atraso=-1')).toThrow(/inválido/);
  });
});

describe('caos na entrega do webhook', () => {
  it('desordem: a segunda notificação pode chegar antes da primeira', async () => {
    const destino = await receptor();
    const store = new Store();
    store.webhooks.set(CHAVE, { chave: CHAVE, webhookUrl: destino.url, criacao: '' });
    const sorteios = [0.9, 0.0]; // primeira espera 90 ms, segunda 0 ms
    const d = new WebhookDispatcher(store, new Clock(), { maxTentativas: 1, intervaloBaseMs: 1, timeoutMs: 1000 }, bacen.webhook,
      { atrasoMs: 0, duplicar: 0, desordemMs: 100 }, () => sorteios.shift() ?? 0);
    d.notificar(CHAVE, { pix: [{ endToEndId: 'primeiro' }] });
    d.notificar(CHAVE, { pix: [{ endToEndId: 'segundo' }] });
    await d.aguardar();
    expect(destino.corpos.map((c) => c.pix[0]!.endToEndId)).toEqual(['segundo', 'primeiro']);
  });

  it('duplicar=1: o mesmo Pix chega duas vezes, e a cópia fica marcada', async () => {
    const { app, svc, store } = buildApp({ devolucaoDelayMs: 5 });
    abertos.push(app);
    const destino = await receptor();
    store.webhooks.set(CHAVE, { chave: CHAVE, webhookUrl: destino.url, criacao: '' });
    const r = await app.inject({ method: 'PUT', url: '/_sim/caos', payload: { duplicar: 1 } });
    expect(r.json()).toEqual({ atrasoMs: 0, duplicar: 1, desordemMs: 0 });
    svc.criarCob(cobValida(), TXID);
    svc.pagar(TXID);
    await svc.aguardar();
    expect(destino.corpos).toHaveLength(2);
    expect(destino.corpos[0]).toEqual(destino.corpos[1]);
    expect(store.entregas.filter((e) => e.duplicada)).toHaveLength(1);
  });

  it('atraso fixo segura a entrega', async () => {
    const { app, svc, store } = buildApp({ devolucaoDelayMs: 5, caos: { atrasoMs: 150, duplicar: 0, desordemMs: 0 } });
    abertos.push(app);
    const destino = await receptor();
    store.webhooks.set(CHAVE, { chave: CHAVE, webhookUrl: destino.url, criacao: '' });
    svc.criarCob(cobValida(), TXID);
    const inicio = Date.now();
    svc.pagar(TXID);
    expect(destino.corpos).toHaveLength(0);
    await svc.aguardar();
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(140);
    expect(destino.corpos).toHaveLength(1);
  });

  it('PUT /_sim/caos valida os valores e o reset volta ao caos inicial', async () => {
    const { app } = buildApp({ caos: { atrasoMs: 10, duplicar: 0, desordemMs: 0 } });
    abertos.push(app);
    expect((await app.inject({ method: 'PUT', url: '/_sim/caos', payload: { duplicar: 2 } })).statusCode).toBe(400);
    await app.inject({ method: 'PUT', url: '/_sim/caos', payload: { desordemMs: 500 } });
    await app.inject({ method: 'POST', url: '/_sim/reset' });
    expect((await app.inject({ method: 'GET', url: '/_sim/caos' })).json()).toEqual({ atrasoMs: 10, duplicar: 0, desordemMs: 0 });
  });
});
