import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseBrCode } from '../src/brcode.js';
import { schema } from '../src/spec.js';
import { CHAVE, iniciar } from './helpers.js';

const TXID = 'mensalidade2027janabcdefghij';
const cobv = (extra: Record<string, unknown> = {}) => ({
  calendario: { dataDeVencimento: '2099-01-15', validadeAposVencimento: 30 },
  devedor: { cpf: '12345678909', nome: 'Francisco da Silva', logradouro: 'Rua A, 1', cidade: 'Recife', uf: 'PE', cep: '50000000' },
  valor: { original: '200.00', multa: { modalidade: 2, valorPerc: '2.00' }, juros: { modalidade: 2, valorPerc: '0.10' } },
  chave: CHAVE,
  solicitacaoPagador: 'Mensalidade de janeiro',
  ...extra,
});

const lerJws = (jws: string) => JSON.parse(Buffer.from(jws.split('.')[1]!, 'base64url').toString());

describe('cobrança com vencimento', () => {
  it('PUT cria com recebedor, location própria e BR Code válido (contrato oficial)', async () => {
    const { api } = await iniciar();
    const { status, corpo } = await api('PUT', '/cobv/{txid}', { params: { txid: TXID }, body: cobv() });
    expect(status).toBe(201);
    expect(corpo).toMatchObject({ txid: TXID, revisao: 0, status: 'ATIVA', loc: { tipoCob: 'cobv' }, recebedor: { cnpj: '12345678000195' } });
    expect(corpo.location).toMatch(/\/qr\/cobv\/[a-f0-9]{32}$/);
    expect(parseBrCode(corpo.pixCopiaECola).crcValido).toBe(true);
  });

  it('validade padrão de 30 dias, PATCH revisa, GET e lista seguem o contrato', async () => {
    const { api } = await iniciar();
    const base = cobv();
    await api('PUT', '/cobv/{txid}', { params: { txid: TXID }, body: { ...base, calendario: { dataDeVencimento: '2099-01-15' } } });
    const lida = await api('GET', '/cobv/{txid}', { params: { txid: TXID } });
    expect(lida.corpo.calendario.validadeAposVencimento).toBe(30);
    const revisada = await api('PATCH', '/cobv/{txid}', { params: { txid: TXID }, body: { valor: { original: '250.00' } } });
    expect(revisada.corpo).toMatchObject({ revisao: 1, valor: { original: '250.00', multa: { modalidade: 2 } } });
    const lista = await api('GET', '/cobv', { query: { inicio: '2020-01-01T00:00:00Z', fim: '2099-12-31T00:00:00Z' } });
    expect(lista.corpo.cobs).toHaveLength(1);
  });

  it.each([
    ['vencimento antes da criação', { calendario: { dataDeVencimento: '2020-01-01' } }, 'cobv.calendario.dataDeVencimento'],
    ['abatimento de 100%', { valor: { original: '200.00', abatimento: { modalidade: 2, valorPerc: '100.00' } } }, 'cobv.valor.abatimento'],
    ['desconto fixo sem datas', { valor: { original: '200.00', desconto: { modalidade: 1, descontoDataFixa: [] } } }, 'cobv.valor.desconto'],
    ['desconto com data depois do vencimento', { valor: { original: '200.00', desconto: { modalidade: 1, descontoDataFixa: [{ data: '2099-02-01', valorPerc: '10.00' }] } } }, 'cobv.valor.desconto'],
    ['desconto por antecipação sem valorPerc', { valor: { original: '200.00', desconto: { modalidade: 3 } } }, 'cobv.valor.desconto'],
  ])('recusa %s', async (_nome, extra, propriedade) => {
    const { api } = await iniciar();
    const { status, corpo } = await api('PUT', '/cobv/{txid}', { params: { txid: TXID }, body: cobv(extra) });
    expect(status).toBe(400);
    expect(corpo.type).toMatch(/CobVOperacaoInvalida$/);
    expect(corpo.violacoes.map((v: { propriedade: string }) => v.propriedade)).toContain(propriedade);
  });

  it('payload em JWS com valor final calculado para a DPP, no schema CobVPayload', async () => {
    const { api, app, clock } = await iniciar();
    const venc = new Date(clock.now().getTime() + 20 * 86_400_000).toISOString().slice(0, 10);
    const { corpo } = await api('PUT', '/cobv/{txid}', { params: { txid: TXID }, body: cobv({ calendario: { dataDeVencimento: venc, validadeAposVencimento: 30 } }) });
    const token = corpo.location.split('/').pop();

    const noPrazo = lerJws((await app.inject({ method: 'GET', url: `/qr/cobv/${token}` })).body);
    const validar = schema('CobVPayload');
    validar(noPrazo);
    // único desvio: o endereço na raiz exigido por DadosRecebedor (D18)
    expect((validar.errors ?? []).filter((e) => !(e.keyword === 'required' && e.instancePath === '' && ['logradouro', 'cidade', 'uf', 'cep'].includes(String(e.params.missingProperty))))).toEqual([]);
    expect(noPrazo.valor).toEqual({ original: '200.00', final: '200.00' });

    const atrasado = new Date(Date.parse(`${venc}T12:00:00Z`) + 10 * 86_400_000).toISOString().slice(0, 10);
    const depois = lerJws((await app.inject({ method: 'GET', url: `/qr/cobv/${token}?DPP=${atrasado}` })).body);
    expect(Number(depois.valor.multa)).toBe(4); // 2% de 200,00
    expect(Number(depois.valor.final)).toBeGreaterThan(204);

    const ruim = await app.inject({ method: 'GET', url: `/qr/cobv/${token}?DPP=2000-01-01` });
    expect(ruim.statusCode).toBe(400);
    expect(ruim.json().type).toMatch(/CobPayloadOperacaoInvalida$/);
  });

  it('pagamento simulado cobra o valor final da data e conclui a cobrança', async () => {
    const { api, app, svc } = await iniciar();
    await api('PUT', '/cobv/{txid}', { params: { txid: TXID }, body: cobv({ calendario: { dataDeVencimento: '2099-01-15', validadeAposVencimento: 5 } }) });
    const pago = await app.inject({ method: 'POST', url: `/_sim/cobv/${TXID}/pagar`, payload: { data: '2099-01-20' } });
    expect(pago.statusCode).toBe(201);
    // 5 dias de atraso: multa 4,00 + juros 0,10% ao dia × 5 = 1,00
    expect(pago.json().valor).toBe('205.00');
    expect((await api('GET', '/cobv/{txid}', { params: { txid: TXID } })).corpo.status).toBe('CONCLUIDA');
    expect(svc.consultarPix(pago.json().endToEndId).txid).toBe(TXID);
  });

  it('não aceita pagamento depois da validade', async () => {
    const { api, app } = await iniciar();
    await api('PUT', '/cobv/{txid}', { params: { txid: TXID }, body: cobv({ calendario: { dataDeVencimento: '2099-01-15', validadeAposVencimento: 5 } }) });
    const tarde = await app.inject({ method: 'POST', url: `/_sim/cobv/${TXID}/pagar`, payload: { data: '2099-01-21' } });
    expect(tarde.statusCode).toBe(409);
  });

  it('perfil Cielo não tem /cobv', async () => {
    const { app } = buildApp({ perfil: 'cielo', authDisabled: true });
    expect((await app.inject({ method: 'PUT', url: `/cielo-pix/v1/cobv/${TXID}`, payload: cobv() })).statusCode).toBe(404);
    await app.close();
  });
});
