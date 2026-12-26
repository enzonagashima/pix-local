import QRCode from 'qrcode';
import { Problemas } from '../errors.js';
import { bacen } from './bacen.js';
import type { PerfilBanco } from './tipos.js';

const DOC = 'https://dev.efipay.com.br/docs/api-pix';

/**
 * Efí Bank (antiga Gerencianet). Cada comportamento abaixo foi conferido na documentação oficial
 * em 26/12/2026; o que não está documentado (ex.: formato do corpo de erro) segue a spec do BACEN.
 */
export const efi: PerfilBanco = {
  id: 'efi',
  nome: 'Efí Bank',
  resumo: 'API Pix do Efí (ex-Gerencianet): rotas sob /v2, escopos gn.*, webhook com ?ignorar= e reenvio em 9 tentativas.',
  documentacao: `${DOC}/credenciais`,
  manias: [
    { aspecto: 'Rotas', descricao: 'As rotas da spec ficam sob /v2 (ex.: PUT /v2/cob/{txid}); o token fica fora do prefixo, em /oauth/token.', fonte: `${DOC}/cobrancas-imediatas` },
    { aspecto: 'Token', descricao: 'client_id e client_secret em Basic, corpo JSON {"grant_type":"client_credentials"}; o token vale 3600 s. (O emulador também aceita formulário.)', fonte: `${DOC}/credenciais` },
    { aspecto: 'Escopos', descricao: 'Além dos escopos da spec, existem escopos próprios com prefixo gn. e pix.send; o emulador aceita pedir esses escopos no token.', fonte: `${DOC}/credenciais` },
    { aspecto: 'Webhook: URL', descricao: 'A notificação vai para a URL cadastrada + /pix; se a URL cadastrada tiver ?ignorar=, o sufixo não é acrescentado.', fonte: `${DOC}/webhooks` },
    { aspecto: 'Webhook: reenvio', descricao: '9 tentativas: a primeira imediata, depois 5, 5, 5, 10, 20, 40, 80 e 160 min. No emulador cada minuto vira 1 s.', fonte: `${DOC}/webhooks` },
    { aspecto: 'Webhook: mTLS', descricao: 'O cadastro aceita o cabeçalho x-skip-mtls-checking. O emulador não usa mTLS, então só aceita o cabeçalho.', fonte: 'https://dev.efipay.com.br/en/docs/api-pix/webhooks/' },
    { aspecto: 'Webhook: gnExtras', descricao: 'Cada Pix notificado pode trazer gnExtras.pagador (nome, CPF mascarado ou CNPJ, codigoBanco). O emulador inclui quando o pagamento simulado informa o pagador.', fonte: `${DOC}/webhooks` },
    { aspecto: 'QR Code', descricao: 'Rota extra GET /v2/loc/{id}/qrcode devolve qrcode (copia e cola), imagemQrcode (SVG em data URI base64) e linkVisualizacao.', fonte: `${DOC}/payload-locations` },
    { aspecto: 'Limites', descricao: 'Com PIX_LOCAL_LIMITES=on: 500 requisições por segundo nos PUT e POST da API Pix; estourou, responde 429 com Retry-After.', fonte: 'https://dev.efipay.com.br/docs/api-pix/limites-de-consumo' },
    { aspecto: 'Homologação', descricao: 'Com PIX_LOCAL_HOMOLOGACAO=on, cobranças de até R$ 10,00 são pagas sozinhas e disparam webhook; acima disso ficam ATIVA.', fonte: `${DOC}/cobrancas-imediatas` },
  ],
  rotas: { prefixo: '/v2' },
  limites: [{ rota: /^\/v2\//, metodos: ['PUT', 'POST'], janelaMs: 1000, maximo: 500 }],
  oauth: {
    rota: '/oauth/token',
    expiresIn: 3600,
    escoposExtras: [
      'pix.send', 'gn.pix.send.read', 'gn.pix.evp.write', 'gn.pix.evp.read', 'gn.balance.read',
      'gn.settings.write', 'gn.settings.read', 'gn.reports.write', 'gn.reports.read', 'gn.split.read',
      'gn.split.write', 'gn.infractions.write', 'gn.infractions.read', 'gn.qrcodes.pay', 'gn.receipts.read',
    ],
  },
  webhook: {
    montarUrl: (url) => (/[?&]ignorar=/.test(url) ? url : `${url.replace(/\/+$/, '')}/pix`),
    tentativas: 9,
    intervalosMinutos: [0, 5, 5, 5, 10, 20, 40, 80, 160],
  },
  erros: bacen.erros, // formato do corpo de erro não documentado pelo Efí: mantido o da spec
  homologacao: { pagarAutomaticamenteAte: '10.00' },
  ajustarPixNotificado(pix, original) {
    const p = original.pagador;
    if (!p) return pix;
    const cpf = p.cpf && `***.${p.cpf.slice(3, 6)}.${p.cpf.slice(6, 9)}-**`; // a Efí mascara o CPF
    return {
      ...pix,
      gnExtras: { pagador: { nome: p.nome, ...(cpf && { cpf }), ...(p.cnpj && { cnpj: p.cnpj }), ...(p.codigoBanco && { codigoBanco: p.codigoBanco }) } },
    };
  },
  rotasExtras(api, { svc, store, auth }) {
    api.get<{ Params: { id: string } }>('/loc/:id/qrcode', { preHandler: auth.exigir('payloadlocation.read') }, async (req) => {
      const loc = store.locs.get(Number(req.params.id));
      const cob = loc?.txid ? store.cobs.get(loc.txid) : undefined;
      if (!cob) throw Problemas.cobPayloadNaoEncontrado();
      const qrcode = svc.pixCopiaECola(cob);
      const svg = await QRCode.toString(qrcode, { type: 'svg', margin: 1 });
      return {
        qrcode,
        imagemQrcode: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
        // Na Efí o link só funciona em produção; no emulador ele aponta para o painel.
        linkVisualizacao: `http://${loc!.location.split('/')[0]}/`,
      };
    });
  },
};
