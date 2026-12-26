import { lerCaos, type Caos } from './webhooks.js';

export interface Config {
  /** Banco emulado (PIX_LOCAL_PERFIL). "bacen" segue a spec oficial sem manias. */
  perfil: string;
  /** Liga os comportamentos de homologação do perfil (PIX_LOCAL_HOMOLOGACAO=on). */
  homologacao: boolean;
  /** Aplica os limites de requisição documentados pelo banco (PIX_LOCAL_LIMITES=on). */
  limites: boolean;
  port: number;
  host: string;
  /** Endereço público do emulador, sem esquema: vai no QR Code e no campo `location`. */
  publicHost: string;
  /** Chaves Pix "do recebedor". Cobranças com outra chave são recusadas, como num banco real. */
  chaves: string[];
  clientId: string;
  clientSecret: string;
  /** Desliga OAuth2 para testes rápidos (o padrão é exigir token, como os bancos). */
  authDisabled: boolean;
  nomeRecebedor: string;
  cidadeRecebedor: string;
  /** CNPJ do recebedor: a spec exige `cnpj` em WebhookCompleto (ver DECISOES D8). */
  cnpjRecebedor: string;
  /** Endereço do recebedor, exigido na cobrança com vencimento. */
  enderecoRecebedor: { logradouro: string; uf: string; cep: string };
  webhook: { maxTentativas: number; intervaloBaseMs: number; timeoutMs: number };
  /** Tempo até a devolução sair de EM_PROCESSAMENTO. */
  devolucaoDelayMs: number;
  /** Caos nas notificações (PIX_LOCAL_CAOS="atraso=2000,duplicar=0.3,desordem=5000"). */
  caos: Caos;
}

export const CHAVE_PADRAO = 'pixlocal@exemplo.com.br';

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 8080);
  return {
    perfil: env.PIX_LOCAL_PERFIL ?? 'bacen',
    homologacao: env.PIX_LOCAL_HOMOLOGACAO === 'on',
    limites: env.PIX_LOCAL_LIMITES === 'on',
    port,
    host: env.HOST ?? '0.0.0.0',
    publicHost: env.PIX_LOCAL_PUBLIC_HOST ?? `localhost:${port}`,
    chaves: (env.PIX_LOCAL_CHAVES ?? `${CHAVE_PADRAO},+5511999999999,7d9f0335-8dcc-4054-9bf9-0dbd61d36906`)
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean),
    clientId: env.PIX_LOCAL_CLIENT_ID ?? 'pix-local',
    clientSecret: env.PIX_LOCAL_CLIENT_SECRET ?? 'pix-local',
    authDisabled: env.PIX_LOCAL_AUTH === 'off',
    nomeRecebedor: env.PIX_LOCAL_NOME_RECEBEDOR ?? 'PIX LOCAL LTDA',
    cidadeRecebedor: env.PIX_LOCAL_CIDADE ?? 'SAO PAULO',
    cnpjRecebedor: env.PIX_LOCAL_CNPJ ?? '12345678000195',
    enderecoRecebedor: {
      logradouro: env.PIX_LOCAL_LOGRADOURO ?? 'Avenida Paulista, 1000',
      uf: env.PIX_LOCAL_UF ?? 'SP',
      cep: env.PIX_LOCAL_CEP ?? '01310100',
    },
    webhook: {
      maxTentativas: Number(env.PIX_LOCAL_WEBHOOK_TENTATIVAS ?? 5),
      intervaloBaseMs: Number(env.PIX_LOCAL_WEBHOOK_INTERVALO_MS ?? 1000),
      timeoutMs: Number(env.PIX_LOCAL_WEBHOOK_TIMEOUT_MS ?? 5000),
    },
    devolucaoDelayMs: Number(env.PIX_LOCAL_DEVOLUCAO_DELAY_MS ?? 1000),
    caos: lerCaos(env.PIX_LOCAL_CAOS),
  };
}
