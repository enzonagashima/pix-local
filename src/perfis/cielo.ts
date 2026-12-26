import { bacen } from './bacen.js';
import type { PerfilBanco } from './tipos.js';

const DOCS = 'https://docs.cielo.com.br/pix-can-cbk/reference';

/**
 * Cielo. Conferido no portal docs.cielo.com.br em 26/12/2026 (o manual antigo em developercielo.github.io
 * avisa que não é mais atualizado). A Cielo não documenta escopos, validade do token nem reenvio do webhook.
 */
export const cielo: PerfilBanco = {
  id: 'cielo',
  nome: 'Cielo',
  resumo: 'API Pix da Cielo: rotas sob /cielo-pix/v1, token em /v2/oauth/access-token respondendo 201, webhook sem sufixo /pix e erros sem violações.',
  documentacao: `${DOCS}/ambientes-sandbox-e-producao-pix`,
  manias: [
    { aspecto: 'Rotas', descricao: 'As rotas da spec ficam sob /cielo-pix/v1 (ex.: PUT /cielo-pix/v1/cob/{txid}).', fonte: `${DOCS}/ambientes-sandbox-e-producao-pix` },
    { aspecto: 'Token', descricao: 'POST /v2/oauth/access-token, fora do prefixo, com grant_type=client_credentials; responde 201 (não 200).', fonte: `${DOCS}/criar-access-token` },
    { aspecto: 'Webhook', descricao: 'O callback declarado é POST na URL cadastrada, sem o sufixo /pix da spec.', fonte: `${DOCS}/configurar-webhook-pix` },
    { aspecto: 'Sem cobv', descricao: 'A Cielo não oferece cobrança com vencimento: as rotas /cobv não existem neste perfil.', fonte: `${DOCS}/funcionalidades-e-endpoints` },
    { aspecto: 'Erros', descricao: 'O schema de erro publicado tem type, title, status e detail, sem a lista violacoes.', fonte: `${DOCS}/criar-cob.md` },
  ],
  rotas: { prefixo: '/cielo-pix/v1' },
  semCobv: true,
  oauth: { rota: '/v2/oauth/access-token', expiresIn: 3600, statusToken: 201 }, // expires_in não documentado
  webhook: { montarUrl: (url) => url },
  erros: {
    formatar(problema) {
      const { violacoes: _semViolacoes, ...corpo } = problema.toJSON() as Record<string, unknown>;
      return { corpo, contentType: 'application/problem+json' };
    },
  },
};
