import { randomUUID } from 'node:crypto';
import { violacao } from '../errors.js';
import { bacen } from './bacen.js';
import type { PerfilBanco } from './tipos.js';

const GUIA = 'https://developers.sicredi.com.br/public/docs/getting-started-pix.md';
const PDF = 'https://www.sicredi.com.br/media/produtos/filer_public/2026/01/13/guia_tecnico_integracoes_apipix.pdf';

/**
 * Sicredi. Conferido no guia de primeiros passos e no guia técnico (jan/2026) em 26/12/2026.
 * A "referência" pública do portal é a OpenAPI do BACEN sem adaptação, então não serve de fonte de diferenças.
 */
export const sicredi: PerfilBanco = {
  id: 'sicredi',
  nome: 'Sicredi',
  resumo: 'API Pix do Sicredi: rotas sob /api/v2, token com jti, escopo não habilitado responde 400 e webhook só em https na porta 443.',
  documentacao: GUIA,
  manias: [
    { aspecto: 'Rotas', descricao: 'As rotas da spec ficam sob /api/v2; o token fica em /oauth/token, na raiz do host.', fonte: GUIA },
    { aspecto: 'Token', descricao: 'Basic + formulário; a resposta traz o campo extra jti (guia técnico, p. 11). O exemplo do guia devolve expires_in 3599.', fonte: PDF },
    { aspecto: 'Escopos', descricao: 'Escopo não habilitado para a credencial responde 400, não 403.', fonte: GUIA },
    { aspecto: 'Webhook: cadastro', descricao: 'O servidor do webhook precisa responder em HTTPS na porta 443 (guia técnico, p. 15). O emulador recusa outra porta ou http.', fonte: PDF },
    { aspecto: 'Erros', descricao: 'RFC 7807 do BACEN com correlationId.', fonte: 'https://developers.sicredi.com.br/public/reference/put_cob-txid.md' },
  ],
  rotas: { prefixo: '/api/v2' },
  oauth: {
    rota: '/oauth/token',
    expiresIn: 3599,
    statusEscopoNegado: 400,
    camposExtras: () => ({ jti: randomUUID() }),
  },
  webhook: {
    montarUrl: bacen.webhook.montarUrl, // a OpenAPI publicada pelo Sicredi declara o callback em {webhookUrl}/pix
    validarCadastro(url) {
      const u = new URL(url);
      return u.protocol === 'https:' && (u.port === '' || u.port === '443')
        ? []
        : [violacao('webhook.webhookUrl', 'O webhook precisa usar HTTPS na porta 443.')];
    },
  },
  erros: {
    formatar(problema) {
      const base = bacen.erros.formatar(problema);
      return { ...base, corpo: { ...(base.corpo as object), correlationId: randomUUID() } };
    },
  },
};
