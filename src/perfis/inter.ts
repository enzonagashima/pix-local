import { PixProblem, Problemas, violacao } from '../errors.js';
import type { Entrega } from '../store.js';
import { bacen } from './bacen.js';
import type { PerfilBanco } from './tipos.js';

const DOC_PIX = 'https://developers.inter.co/references/pix';
const DOC_TOKEN = 'https://developers.inter.co/references/token';

const txidsDa = (e: Entrega): string[] =>
  ((e.corpo as { pix?: { txid?: string }[] }).pix ?? []).map((p) => p.txid).filter((t): t is string => Boolean(t));

const invalida = (detail: string) => new PixProblem('RequisicaoInvalida', 400, 'Requisição com formato inválido.', detail);

/**
 * Banco Inter (Inter Empresas). Conferido no portal oficial em 26/12/2026, lido num navegador
 * porque as páginas são montadas por JavaScript. O formato de erro é o da spec do BACEN (RFC 7807).
 */
export const inter: PerfilBanco = {
  id: 'inter',
  nome: 'Banco Inter',
  resumo: 'API Pix do Inter Empresas: rotas sob /pix/v2, token em /oauth/v2/token com scope obrigatório, webhook só https com 4 reenvios e rotas de callbacks.',
  documentacao: DOC_PIX,
  manias: [
    { aspecto: 'Rotas', descricao: 'As rotas da spec ficam sob /pix/v2 (ex.: PUT /pix/v2/cob/{txid}).', fonte: DOC_PIX },
    { aspecto: 'Token', descricao: 'POST /oauth/v2/token, com client_id e client_secret no formulário; o parâmetro scope é obrigatório e o token vale uma hora.', fonte: DOC_TOKEN },
    { aspecto: 'Conta corrente', descricao: 'Cabeçalho opcional x-conta-corrente, só números e sem zeros à esquerda; necessário só quando a aplicação tem mais de uma conta.', fonte: DOC_PIX },
    { aspecto: 'Webhook: cadastro', descricao: 'A webhookUrl precisa começar com https://, e o PUT /webhook/{chave} responde 204 (a spec documenta 200).', fonte: DOC_PIX },
    { aspecto: 'Webhook: chave telefone', descricao: 'Em /webhook/{chave}, chave telefone vai sem o "+" (ex.: 5511999999999). Com "+" o emulador recusa.', fonte: DOC_PIX },
    { aspecto: 'Webhook: reenvio', descricao: 'Se o servidor falhar, até 4 novas tentativas com intervalos de 20, 30, 60 e 120 min. No emulador cada minuto vira 1 s.', fonte: DOC_PIX },
    { aspecto: 'Webhook: callbacks', descricao: 'GET /pix/v2/webhook/callbacks lista os envios (paginado, de 10 a 50 por página) e POST /pix/v2/webhook/callbacks/retry reenvia até 50 txids.', fonte: DOC_PIX },
    { aspecto: 'Limites', descricao: 'Com PIX_LOCAL_LIMITES=on: token 5/min; maioria das rotas 120/min em produção e 10/min no sandbox; webhook 10/min; pagamentos do sandbox 10/min; reenvio de callbacks 5/min. Estourou, responde 429 com Retry-After.', fonte: DOC_PIX },
    { aspecto: 'Sandbox', descricao: 'Com PIX_LOCAL_HOMOLOGACAO=on: POST /pix/v2/cob/pagar/{txid} com {"valor": número} paga a cobrança e devolve {"e2e"}; POST /pix/v2/sandbox/cob/pagamento paga pelo copia e cola.', fonte: DOC_PIX },
  ],
  rotas: { prefixo: '/pix/v2' },
  limites: [
    { rota: /^\/oauth\/v2\/token$/, janelaMs: 60_000, maximo: 5 },
    { rota: /^\/pix\/v2\/(cobv?\/pagar\/|sandbox\/cob\/pagamento)/, janelaMs: 60_000, maximo: 10 },
    { rota: /^\/pix\/v2\/webhook\/callbacks\/retry$/, janelaMs: 60_000, maximo: 5 },
    { rota: /^\/pix\/v2\/webhook/, janelaMs: 60_000, maximo: 10 },
    { rota: /^\/pix\/v2\//, janelaMs: 60_000, maximo: 120, maximoHomologacao: 10 },
  ],
  oauth: {
    rota: '/oauth/v2/token',
    expiresIn: 3600,
    escopoObrigatorio: true,
    escoposExtras: ['extrato.read', 'boleto-cobranca.read'], // exemplos citados na página do token
  },
  webhook: {
    montarUrl: bacen.webhook.montarUrl, // Callbacks: POST {webhookUrl}/pix
    tentativas: 5, // a primeira + até 4 novas tentativas
    intervalosMinutos: [0, 20, 30, 60, 120],
    statusCadastro: 204,
    validarCadastro: (url) =>
      url.startsWith('https://') ? [] : [violacao('webhook.webhookUrl', 'A URL do webhook deve iniciar obrigatoriamente com https://.')],
  },
  erros: bacen.erros,
  chaveDoWebhook(chave) {
    if (chave.startsWith('+')) {
      throw Problemas.webhookOperacaoInvalida([violacao('chave', 'Em caso de chave telefone, não informe o caractere "+". Ex.: 5511999999999.')]);
    }
    return /^\d{12,13}$/.test(chave) ? `+${chave}` : chave; // telefone: 55 + DDD + número
  },
  rotasExtras(api, { svc, store, auth, config, webhooks }) {
    api.addHook('onRequest', async (req) => {
      const conta = req.headers['x-conta-corrente'];
      if (conta !== undefined && !/^[1-9][0-9]*$/.test(String(conta))) {
        throw invalida('x-conta-corrente deve ter só números (incluindo o dígito), sem zeros à esquerda.');
      }
    });

    api.get<{ Querystring: Record<string, string | undefined> }>('/webhook/callbacks', { preHandler: auth.exigir('webhook.read') }, async (req) => {
      const { dataHoraInicio, dataHoraFim, txid } = req.query;
      const inicio = Date.parse(dataHoraInicio ?? '');
      const fim = Date.parse(dataHoraFim ?? '');
      if (Number.isNaN(inicio) || Number.isNaN(fim)) throw invalida('dataHoraInicio e dataHoraFim são obrigatórios.');
      const pagina = Number(req.query.pagina ?? 0);
      const tamanho = Number(req.query.tamanhoPagina ?? 20);
      if (!Number.isInteger(pagina) || pagina < 0 || !Number.isInteger(tamanho) || tamanho < 10 || tamanho > 50) {
        throw invalida('pagina deve ser >= 0 e tamanhoPagina entre 10 e 50.');
      }
      const filtradas = store.entregas.filter((e) => {
        const quando = Date.parse(e.tentativas[0]?.horario ?? '');
        return quando >= inicio && quando <= fim && (!txid || txidsDa(e).includes(txid));
      });
      const totalPaginas = Math.ceil(filtradas.length / tamanho);
      return {
        totalElementos: filtradas.length,
        totalPaginas,
        primeiraPagina: pagina === 0,
        ultimaPagina: pagina >= totalPaginas - 1,
        // A doc não detalha os itens; o emulador mostra os seus próprios campos de entrega.
        data: filtradas.slice(pagina * tamanho, (pagina + 1) * tamanho).map((e) => ({
          txid: txidsDa(e)[0],
          chave: e.chave,
          url: e.url,
          status: e.status,
          tentativas: e.tentativas,
          payload: e.corpo,
        })),
      };
    });

    api.post<{ Body: { txId?: unknown; chavePix?: unknown } | undefined }>('/webhook/callbacks/retry', { preHandler: auth.exigir('webhook.write') }, async (req) => {
      const { txId, chavePix } = req.body ?? {};
      if (!Array.isArray(txId) || txId.length < 1 || txId.length > 50 || typeof chavePix !== 'string') {
        throw invalida('Envie txId (lista de 1 a 50 txids) e chavePix.');
      }
      const foundIds: string[] = [];
      for (const id of txId as string[]) {
        const ultima = store.entregas.find((e) => e.chave === chavePix && txidsDa(e).includes(id));
        if (ultima && webhooks.notificar(chavePix, ultima.corpo)) foundIds.push(id);
      }
      if (!foundIds.length) throw Problemas.naoEncontrado();
      return { foundIds };
    });

    if (!config.homologacao) return; // rotas exclusivas do ambiente Sandbox

    api.post<{ Params: { txid: string }; Body: { valor?: unknown } | undefined }>('/cob/pagar/:txid', { preHandler: auth.exigir('pix.write') }, async (req, reply) => {
      const valor = req.body?.valor;
      if (typeof valor !== 'number' || !(valor > 0)) throw invalida('valor é obrigatório e deve ser um número maior que zero.');
      const pix = svc.pagar(req.params.txid, { valor: valor.toFixed(2) });
      return reply.code(201).send({ e2e: pix.endToEndId });
    });

    api.post<{ Body: { qrCode?: unknown; valor?: unknown } | undefined }>('/sandbox/cob/pagamento', { preHandler: auth.exigir('pix.write') }, async (req) => {
      const { qrCode, valor } = req.body ?? {};
      if (typeof qrCode !== 'string' || typeof valor !== 'number' || !(valor > 0)) throw invalida('qrCode e valor são obrigatórios.');
      const cob = [...store.cobs.values()].find((c) => svc.pixCopiaECola(c) === qrCode);
      if (!cob) throw Problemas.naoEncontrado();
      // A doc só diz "200 pagamento realizado"; o emulador devolve o e2e, como na rota /cob/pagar.
      return { e2e: svc.pagar(cob.txid, { valor: valor.toFixed(2) }).endToEndId };
    });
  },
};
