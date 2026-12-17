#!/usr/bin/env node
import { buildApp } from './app.js';

const { app, config } = buildApp({}, { logger: process.env.PIX_LOCAL_LOG !== 'off' });

const encerrar = async () => {
  await app.close();
  process.exit(0);
};
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);

await app.listen({ port: config.port, host: config.host });
console.log(`
  Pix Local rodando em http://localhost:${config.port}
  Painel:   http://localhost:${config.port}/
  Token:    POST /oauth/token  (client_id=${config.clientId}${config.authDisabled ? ', autenticação DESLIGADA' : ''})
  Chaves:   ${config.chaves.join(', ')}
`);
