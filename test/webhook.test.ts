import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { compilar, especificacao } from '../src/spec.js';
import { CHAVE, cobValida, iniciar, TXID } from './helpers.js';

interface Recebido { url: string; corpo: unknown }

/** Receptor de webhook de verdade, que responde com os status da fila `respostas`. */
async function receptor(respostas: number[] = []) {
  const recebidos: Recebido[] = [];
  const server: Server = createServer((req, res) => {
    let corpo = '';
    req.on('data', (c) => (corpo += c));
    req.on('end', () => {
      recebidos.push({ url: req.url ?? '', corpo: JSON.parse(corpo) });
      res.statusCode = respostas.shift() ?? 200;
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  servidores.push(server);
  return { url: `http://127.0.0.1:${port}/meu-sistema/webhook`, recebidos };
}

const servidores: Server[] = [];
afterEach(async () => {
  await Promise.all(servidores.splice(0).map((s) => new Promise((r) => s.close(r))));
});

const corpoDoCallback = () => {
  const body = (especificacao().components as Record<string, Record<string, { content: Record<string, { schema: unknown }> }>>)
    .requestBodies!.WebhookPixBody!;
  return compilar(body.content['application/json']!.schema);
};

async function cenario(respostas: number[] = [], tentativas = 3) {
  const ctx = await iniciar({ webhook: { maxTentativas: tentativas, intervaloBaseMs: 5, timeoutMs: 1000 } });
  const destino = await receptor(respostas);
  await ctx.api('PUT', '/webhook/{chave}', { params: { chave: CHAVE }, body: { webhookUrl: destino.url } });
  await ctx.api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
  const pix = ctx.svc.pagar(TXID);
  await ctx.svc.aguardar();
  return { ...ctx, destino, pix };
}

describe('entrega de webhook', () => {
  it('chama {webhookUrl}/pix com o corpo no schema oficial do callback', async () => {
    const { destino, pix, store } = await cenario();
    expect(destino.recebidos).toHaveLength(1);
    expect(destino.recebidos[0]!.url).toBe('/meu-sistema/webhook/pix');
    const validar = corpoDoCallback();
    expect(validar(destino.recebidos[0]!.corpo), JSON.stringify(validar.errors)).toBe(true);
    expect(destino.recebidos[0]!.corpo).toEqual({ pix: [expect.objectContaining({ endToEndId: pix.endToEndId, txid: TXID, valor: '123.45' })] });
    expect(store.entregas[0]).toMatchObject({ status: 'entregue', tentativas: [{ status: 200 }] });
  });

  it('tenta de novo quando o sistema responde 500 e registra cada tentativa', async () => {
    const { destino, store } = await cenario([500, 503]);
    expect(destino.recebidos).toHaveLength(3);
    expect(store.entregas[0]!.status).toBe('entregue');
    expect(store.entregas[0]!.tentativas.map((t) => t.status)).toEqual([500, 503, 200]);
  });

  it('desiste depois do número máximo de tentativas', async () => {
    const { destino, store } = await cenario([500, 500, 500, 500], 3);
    expect(destino.recebidos).toHaveLength(3);
    expect(store.entregas[0]!.status).toBe('falhou');
  });

  it('servidor fora do ar conta como falha, sem derrubar o emulador', async () => {
    const ctx = await iniciar({ webhook: { maxTentativas: 2, intervaloBaseMs: 5, timeoutMs: 500 } });
    await ctx.api('PUT', '/webhook/{chave}', { params: { chave: CHAVE }, body: { webhookUrl: 'http://127.0.0.1:1/nada' } });
    await ctx.api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    ctx.svc.pagar(TXID);
    await ctx.svc.aguardar();
    expect(ctx.store.entregas[0]).toMatchObject({ status: 'falhou' });
    expect(ctx.store.entregas[0]!.tentativas[0]!.erro).toBeTruthy();
  });

  it('a devolução liquidada também notifica, com a devolução no corpo', async () => {
    const { destino, api, svc, pix } = await cenario();
    await api('PUT', '/pix/{e2eid}/devolucao/{id}', { params: { e2eid: pix.endToEndId, id: 'dev1' }, body: { valor: '3.45' } });
    await svc.aguardar();
    expect(destino.recebidos).toHaveLength(2);
    const ultimo = destino.recebidos[1]!.corpo as { pix: { devolucoes: { status: string }[] }[] };
    expect(ultimo.pix[0]!.devolucoes[0]!.status).toBe('DEVOLVIDO');
    expect(corpoDoCallback()(ultimo)).toBe(true);
  });
});
