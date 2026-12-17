import { describe, expect, it } from 'vitest';
import { parseBrCode } from '../src/brcode.js';
import { CHAVE, cobValida, iniciar, TXID } from './helpers.js';

const periodo = { inicio: '2020-01-01T00:00:00Z', fim: '2099-01-01T00:00:00Z' };

describe('autenticação', () => {
  it('sem token responde 401 no formato de problema', async () => {
    const { app } = await iniciar();
    const res = await app.inject({ method: 'GET', url: `/cob/${TXID}` });
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
  });

  it('token sem o escopo da operação responde 403', async () => {
    const { app } = await iniciar();
    const tok = await app.inject({
      method: 'POST', url: '/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'grant_type=client_credentials&client_id=pix-local&client_secret=pix-local&scope=cob.read',
    });
    const res = await app.inject({ method: 'POST', url: '/cob', headers: { authorization: `Bearer ${tok.json().access_token}` }, payload: cobValida() });
    expect(res.statusCode).toBe(403);
    expect(res.json().detail).toContain('cob.write');
  });

  it('credencial errada responde 401', async () => {
    const { app } = await iniciar();
    const res = await app.inject({
      method: 'POST', url: '/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'grant_type=client_credentials&client_id=pix-local&client_secret=errado',
    });
    expect(res.statusCode).toBe(401);
  });

  it('PIX_LOCAL_AUTH=off dispensa token', async () => {
    const { app } = await iniciar({ authDisabled: true });
    expect((await app.inject({ method: 'POST', url: '/cob', payload: cobValida() })).statusCode).toBe(201);
  });
});

describe('cobrança imediata', () => {
  it('PUT /cob/{txid} cria com revisão 0, location e Pix Copia e Cola válido', async () => {
    const { api } = await iniciar();
    const { status, corpo } = await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    expect(status).toBe(201);
    expect(corpo).toMatchObject({ txid: TXID, revisao: 0, status: 'ATIVA', valor: { original: '123.45' } });
    expect(corpo.location).toMatch(/^localhost:\d+\/qr\/[a-f0-9]{32}$/);
    const { campos, crcValido } = parseBrCode(corpo.pixCopiaECola);
    expect(crcValido).toBe(true);
    expect(campos['26']).toContain(corpo.location);
  });

  it('POST /cob gera txid de 32 caracteres', async () => {
    const { api } = await iniciar();
    const { corpo } = await api('POST', '/cob', { body: cobValida() });
    expect(corpo.txid).toMatch(/^[a-zA-Z0-9]{32}$/);
  });

  it('calendario é obrigatório na spec, mas expiração pode faltar e vale 86400 segundos', async () => {
    const { api } = await iniciar();
    expect((await api('POST', '/cob', { body: { valor: { original: '1.00' }, chave: CHAVE } })).status).toBe(400);
    const { corpo } = await api('POST', '/cob', { body: { calendario: {}, valor: { original: '1.00' }, chave: CHAVE } });
    expect(corpo.calendario.expiracao).toBe(86400);
  });

  it.each([
    ['valor com vírgula', { valor: { original: '1,00' } }, 'cob.valor.original'],
    ['valor zero', { valor: { original: '0.00' } }, 'cob.valor.original'],
    ['chave de outro recebedor', { chave: 'alguem@outro.com' }, 'cob.chave'],
    ['expiração zero', { calendario: { expiracao: 0 } }, 'cob.calendario.expiracao'],
  ])('recusa %s com violação em %s', async (_nome, extra, propriedade) => {
    const { api } = await iniciar();
    const { status, corpo } = await api('POST', '/cob', { body: cobValida(extra) });
    expect(status).toBe(400);
    expect(corpo.type).toBe('https://pix.bcb.gov.br/api/v2/error/CobOperacaoInvalida');
    expect(corpo.violacoes.map((v: { propriedade: string }) => v.propriedade)).toContain(propriedade);
  });

  it('txid fora do padrão é recusado', async () => {
    const { api } = await iniciar();
    const { status, corpo } = await api('PUT', '/cob/{txid}', { params: { txid: 'curto' }, body: cobValida() });
    expect(status).toBe(400);
    expect(corpo.violacoes[0].propriedade).toBe('txid');
  });

  it('PUT de novo no mesmo txid ATIVO revisa e mantém a location', async () => {
    const { api } = await iniciar();
    const primeira = await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    const segunda = await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida({ valor: { original: '99.90' } }) });
    expect(segunda.corpo.revisao).toBe(1);
    expect(segunda.corpo.loc.id).toBe(primeira.corpo.loc.id);
  });

  it('PATCH altera valor e incrementa revisão', async () => {
    const { api } = await iniciar();
    await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    const { status, corpo } = await api('PATCH', '/cob/{txid}', { params: { txid: TXID }, body: { valor: { original: '10.00' } } });
    expect(status).toBe(200);
    expect(corpo).toMatchObject({ revisao: 1, valor: { original: '10.00' } });
  });

  it('PATCH de remoção não pode vir junto de outras alterações', async () => {
    const { api } = await iniciar();
    await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    const ruim = await api('PATCH', '/cob/{txid}', { params: { txid: TXID }, body: { status: 'REMOVIDA_PELO_USUARIO_RECEBEDOR', valor: { original: '1.00' } } });
    expect(ruim.status).toBe(400);
    const ok = await api('PATCH', '/cob/{txid}', { params: { txid: TXID }, body: { status: 'REMOVIDA_PELO_USUARIO_RECEBEDOR' } });
    expect(ok.corpo.status).toBe('REMOVIDA_PELO_USUARIO_RECEBEDOR');
  });

  it('cobrança concluída não aceita mais alteração', async () => {
    const { api, svc } = await iniciar();
    await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    svc.pagar(TXID);
    expect((await api('PATCH', '/cob/{txid}', { params: { txid: TXID }, body: { solicitacaoPagador: 'x' } })).status).toBe(400);
    expect((await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() })).status).toBe(400);
  });

  it('GET de txid inexistente responde 404 CobNaoEncontrado', async () => {
    const { api } = await iniciar();
    const { status, corpo } = await api('GET', '/cob/{txid}', { params: { txid: TXID } });
    expect(status).toBe(404);
    expect(corpo.type).toMatch(/CobNaoEncontrado$/);
  });

  it('GET /cob lista com filtros e paginação', async () => {
    const { api } = await iniciar();
    for (let i = 0; i < 3; i += 1) await api('POST', '/cob', { body: cobValida() });
    await api('POST', '/cob', { body: cobValida({ devedor: { cnpj: '12345678000195', nome: 'Empresa' } }) });
    const { corpo } = await api('GET', '/cob', { query: { ...periodo, cpf: '12345678909', 'paginacao.itensPorPagina': '2' } });
    expect(corpo.cobs).toHaveLength(2);
    expect(corpo.parametros.paginacao).toEqual({ paginaAtual: 0, itensPorPagina: 2, quantidadeDePaginas: 2, quantidadeTotalDeItens: 3 });
  });

  it('GET /cob sem período responde CobConsultaInvalida', async () => {
    const { api } = await iniciar();
    const { status, corpo } = await api('GET', '/cob');
    expect(status).toBe(400);
    expect(corpo.violacoes.map((v: { propriedade: string }) => v.propriedade)).toEqual(['inicio', 'fim']);
  });
});

describe('pagamento simulado, Pix recebido e expiração', () => {
  it('pagar conclui a cobrança e o Pix aparece em GET /cob e GET /pix/{e2eid}', async () => {
    const { api, app } = await iniciar();
    await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    const pago = await app.inject({ method: 'POST', url: `/_sim/cob/${TXID}/pagar`, payload: { infoPagador: 'Obrigado' } });
    expect(pago.statusCode).toBe(201);
    const { endToEndId } = pago.json();

    const cob = await api('GET', '/cob/{txid}', { params: { txid: TXID } });
    expect(cob.corpo.status).toBe('CONCLUIDA');
    expect(cob.corpo.pix[0].endToEndId).toBe(endToEndId);

    const pix = await api('GET', '/pix/{e2eid}', { params: { e2eid: endToEndId } });
    expect(pix.corpo).toMatchObject({ txid: TXID, valor: '123.45', infoPagador: 'Obrigado' });

    const lista = await api('GET', '/pix', { query: { ...periodo, txid: TXID } });
    expect(lista.corpo.pix).toHaveLength(1);
  });

  it('não paga duas vezes', async () => {
    const { api, app } = await iniciar();
    await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    await app.inject({ method: 'POST', url: `/_sim/cob/${TXID}/pagar` });
    expect((await app.inject({ method: 'POST', url: `/_sim/cob/${TXID}/pagar` })).statusCode).toBe(409);
  });

  it('valor diferente só com modalidadeAlteracao = 1', async () => {
    const { api, app } = await iniciar();
    await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    expect((await app.inject({ method: 'POST', url: `/_sim/cob/${TXID}/pagar`, payload: { valor: '5.00' } })).json().type).toMatch(/ValorDivergente$/);

    const { corpo } = await api('POST', '/cob', { body: cobValida({ valor: { original: '10.00', modalidadeAlteracao: 1 } }) });
    const pago = await app.inject({ method: 'POST', url: `/_sim/cob/${corpo.txid}/pagar`, payload: { valor: '25.00' } });
    expect(pago.json().valor).toBe('25.00');
  });

  it('expira com o relógio adiantado, mas o status continua ATIVA (como na spec)', async () => {
    const { api, app } = await iniciar();
    await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    await app.inject({ method: 'POST', url: '/_sim/relogio/avancar', payload: { segundos: 3601 } });
    expect((await app.inject({ method: 'POST', url: `/_sim/cob/${TXID}/pagar` })).json().type).toMatch(/CobExpirada$/);
    expect((await api('GET', '/cob/{txid}', { params: { txid: TXID } })).corpo.status).toBe('ATIVA');
  });

  it('e2eid inexistente responde 404 PixNaoEncontrado', async () => {
    const { api } = await iniciar();
    const { status } = await api('GET', '/pix/{e2eid}', { params: { e2eid: 'E'.padEnd(32, '0') } });
    expect(status).toBe(404);
  });
});

describe('devolução', () => {
  async function pago() {
    const ctx = await iniciar();
    await ctx.api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    const e2eid = ctx.svc.pagar(TXID).endToEndId;
    return { ...ctx, e2eid };
  }

  it('começa EM_PROCESSAMENTO e termina DEVOLVIDO com horário de liquidação', async () => {
    const { api, svc, e2eid } = await pago();
    const pedido = await api('PUT', '/pix/{e2eid}/devolucao/{id}', { params: { e2eid, id: 'dev1' }, body: { valor: '23.45' } });
    expect(pedido.status).toBe(201);
    expect(pedido.corpo.status).toBe('EM_PROCESSAMENTO');
    expect(pedido.corpo.rtrId).toMatch(/^D[a-zA-Z0-9]{31}$/);
    await svc.aguardar();
    const { corpo } = await api('GET', '/pix/{e2eid}/devolucao/{id}', { params: { e2eid, id: 'dev1' } });
    expect(corpo.status).toBe('DEVOLVIDO');
    expect(corpo.horario.liquidacao).toBeDefined();
  });

  it('não deixa a soma das devoluções passar do valor do Pix', async () => {
    const { api, e2eid } = await pago();
    await api('PUT', '/pix/{e2eid}/devolucao/{id}', { params: { e2eid, id: 'dev1' }, body: { valor: '100.00' } });
    const excede = await api('PUT', '/pix/{e2eid}/devolucao/{id}', { params: { e2eid, id: 'dev2' }, body: { valor: '23.46' } });
    expect(excede.status).toBe(400);
    expect(excede.corpo.violacoes[0].razao).toContain('Disponível para devolução: 23.45');
    expect((await api('PUT', '/pix/{e2eid}/devolucao/{id}', { params: { e2eid, id: 'dev3' }, body: { valor: '23.45' } })).status).toBe(201);
  });

  it('id de devolução repetido é recusado', async () => {
    const { api, e2eid } = await pago();
    await api('PUT', '/pix/{e2eid}/devolucao/{id}', { params: { e2eid, id: 'dev1' }, body: { valor: '1.00' } });
    expect((await api('PUT', '/pix/{e2eid}/devolucao/{id}', { params: { e2eid, id: 'dev1' }, body: { valor: '1.00' } })).status).toBe(400);
  });

  it('fora da janela de 90 dias é recusada', async () => {
    const { api, clock, e2eid } = await pago();
    clock.advance(91 * 86400);
    const { status, corpo } = await api('PUT', '/pix/{e2eid}/devolucao/{id}', { params: { e2eid, id: 'dev1' }, body: { valor: '1.00' } });
    expect(status).toBe(400);
    expect(corpo.violacoes[0].razao).toContain('90 dias');
  });

  it('cenário nao-realizado: devolução falha e o valor volta a ficar disponível', async () => {
    const { api, svc, e2eid } = await pago();
    await api('PUT', '/pix/{e2eid}/devolucao/{id}', {
      params: { e2eid, id: 'falha' }, body: { valor: '123.45' }, headers: { 'x-pix-local-cenario': 'nao-realizado' },
    });
    await svc.aguardar();
    expect((await api('GET', '/pix/{e2eid}/devolucao/{id}', { params: { e2eid, id: 'falha' } })).corpo.status).toBe('NAO_REALIZADO');
    expect((await api('PUT', '/pix/{e2eid}/devolucao/{id}', { params: { e2eid, id: 'denovo' }, body: { valor: '123.45' } })).status).toBe(201);
  });
});

describe('webhook (cadastro)', () => {
  it('PUT, GET, lista e DELETE', async () => {
    const { api } = await iniciar();
    expect((await api('PUT', '/webhook/{chave}', { params: { chave: CHAVE }, body: { webhookUrl: 'https://meu.sistema/pix-hook' } })).status).toBe(200);
    expect((await api('GET', '/webhook/{chave}', { params: { chave: CHAVE } })).corpo.webhookUrl).toBe('https://meu.sistema/pix-hook');
    expect((await api('GET', '/webhook')).corpo.webhooks).toHaveLength(1);
    expect((await api('DELETE', '/webhook/{chave}', { params: { chave: CHAVE } })).status).toBe(204);
    expect((await api('GET', '/webhook/{chave}', { params: { chave: CHAVE } })).status).toBe(404);
  });

  it('chave que não é do recebedor é recusada', async () => {
    const { api } = await iniciar();
    const { status, corpo } = await api('PUT', '/webhook/{chave}', { params: { chave: 'outra@chave.com' }, body: { webhookUrl: 'https://x.y/z' } });
    expect(status).toBe(400);
    expect(corpo.type).toMatch(/WebhookOperacaoInvalida$/);
  });
});

describe('payload do QR Code', () => {
  it('a location devolve um JWS assinado com o payload da cobrança', async () => {
    const { api, app } = await iniciar();
    const { corpo } = await api('PUT', '/cob/{txid}', { params: { txid: TXID }, body: cobValida() });
    const token = corpo.location.split('/').pop();
    const res = await app.inject({ method: 'GET', url: `/qr/${token}` });
    expect(res.headers['content-type']).toContain('application/jose');
    const [cabecalho, payload, assinatura] = res.body.split('.');
    expect(JSON.parse(Buffer.from(cabecalho!, 'base64url').toString()).alg).toBe('RS256');
    expect(JSON.parse(Buffer.from(payload!, 'base64url').toString())).toMatchObject({ txid: TXID, revisao: 0, status: 'ATIVA' });
    expect(assinatura!.length).toBeGreaterThan(100);
  });
});
