import type { PerfilBanco } from './tipos.js';

/** Comportamento da especificação oficial, sem manias de banco. É o perfil padrão. */
export const bacen: PerfilBanco = {
  id: 'bacen',
  nome: 'Especificação BACEN',
  resumo: 'Segue a especificação oficial bacen/pix-api, sem particularidades de banco.',
  documentacao: 'https://github.com/bacen/pix-api',
  manias: [],
  rotas: { prefixo: '' },
  oauth: { rota: '/oauth/token', expiresIn: 3600 },
  webhook: {
    montarUrl: (url) => `${url.replace(/\/+$/, '')}/pix`,
  },
  erros: {
    formatar: (problema) => ({ corpo: problema.toJSON(), contentType: 'application/problem+json' }),
  },
};
