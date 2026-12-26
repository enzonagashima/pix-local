import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { PixProblem, violacao } from '../errors.js';
import { bacen } from './bacen.js';
import type { PerfilBanco } from './tipos.js';

/** Manual e Layout API Pix 2.6.1, versão 07 (out/2022), o mais recente publicado pelo Bradesco. */
const MANUAL = 'https://wspf.banco.bradesco/wsValidadorUniversal/Content/Pdf/Layout_API_PIX.pdf';

/**
 * Bradesco. Conferido no manual oficial em 26/12/2026. O manual não diz a validade do token,
 * as tentativas do webhook nem limites: nesses pontos o perfil segue a spec do BACEN.
 */
export const bradesco: PerfilBanco = {
  id: 'bradesco',
  nome: 'Bradesco',
  resumo: 'API Pix do Bradesco: rotas sob /v2, erros com correlationId, txid repetido recusado com 412 e rota extra que devolve QR Code em imagem.',
  documentacao: MANUAL,
  manias: [
    { aspecto: 'Rotas', descricao: 'As rotas da spec ficam sob /v2 (ex.: PUT /v2/cob/{txid}); o token fica em /oauth/token, fora do prefixo (manual, p. 9-10).', fonte: MANUAL },
    { aspecto: 'Erros', descricao: 'Corpo RFC 7807 com o campo extra correlationId (manual, tratamento de erros, desde a versão 05).', fonte: MANUAL },
    { aspecto: 'txid repetido', descricao: 'PUT /cob num txid já usado é recusado com 412 e código 4001, em vez de revisar a cobrança como na spec (manual, seção 1.1).', fonte: MANUAL },
    { aspecto: 'Revisão', descricao: 'PATCH /cob não permite alterar CPF, CNPJ ou nome do devedor (manual, seção 1.3).', fonte: MANUAL },
    { aspecto: 'Lista de Pix', descricao: 'GET /pix sem nenhum resultado responde 404 em vez de lista vazia (manual, seção 5.4).', fonte: MANUAL },
    { aspecto: 'QR Code em imagem', descricao: 'Rota extra PUT /v2/cob-emv/{txid}: mesmo corpo de /cob mais nomePersonalizacaoQr (até 15 caracteres); devolve emv (copia e cola), base64 (imagem do QR) e cob (manual, seção 1.2).', fonte: MANUAL },
  ],
  rotas: { prefixo: '/v2' },
  oauth: { rota: '/oauth/token', expiresIn: 3600 }, // expires_in não tem valor no manual: mantido o da spec
  webhook: { montarUrl: bacen.webhook.montarUrl }, // manual, seção 6: POST {webhookUrl}/pix
  erros: {
    formatar(problema) {
      const base = bacen.erros.formatar(problema);
      return { ...base, corpo: { ...(base.corpo as object), correlationId: randomUUID() } };
    },
  },
  regras: {
    txidExistente: () => new PixProblem('RequisicaoInvalida', 412, 'Requisição inválida.', '4001 - O txid informado já está em uso.'),
    validarRevisaoCob(dados) {
      const devedor = dados.devedor as Record<string, unknown> | undefined;
      if (!devedor) return [];
      return ['cpf', 'cnpj', 'nome']
        .filter((campo) => devedor[campo] !== undefined)
        .map((campo) => violacao(`cob.devedor.${campo}`, `Não é permitido alterar devedor.${campo} na revisão da cobrança.`));
    },
    listaPixVazia404: true,
  },
  rotasExtras(api, { svc, auth }) {
    api.put<{ Params: { txid: string }; Body: Record<string, unknown> | undefined }>('/cob-emv/:txid', { preHandler: auth.exigir('cob.write') }, async (req, reply) => {
      const { nomePersonalizacaoQr, ...corpo } = req.body ?? {};
      if (nomePersonalizacaoQr !== undefined && (typeof nomePersonalizacaoQr !== 'string' || nomePersonalizacaoQr.length > 15)) {
        throw new PixProblem('CobOperacaoInvalida', 400, 'Cobrança inválida.', 'nomePersonalizacaoQr deve ter até 15 caracteres.', [
          violacao('nomePersonalizacaoQr', 'O campo nomePersonalizacaoQr deve ter até 15 caracteres.'),
        ]);
      }
      const { cob } = svc.criarCob(corpo, req.params.txid);
      const emv = svc.pixCopiaECola(cob);
      const png = await QRCode.toDataURL(emv, { type: 'image/png', margin: 1 });
      return reply.code(201).send({ emv, base64: png.split(',')[1], cob: svc.cobJson(cob) });
    });
  },
};
