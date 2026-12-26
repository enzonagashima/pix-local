# Pix Local

**Emulador local da API Pix do Banco Central.** Suba com um comando e teste cobranças, QR Code, webhooks e devoluções sem sandbox de banco, sem certificado e sem esperar.

[![CI](https://github.com/enzonagashima/pix-local/actions/workflows/ci.yml/badge.svg)](https://github.com/enzonagashima/pix-local/actions/workflows/ci.yml)
![Spec](https://img.shields.io/badge/spec%20BACEN-v2.11.0-0f7b5f)
![Licença](https://img.shields.io/badge/licen%C3%A7a-MIT-blue)

```bash
docker run --rm -p 8080:8080 ghcr.io/enzonagashima/pix-local

# como o Banco Inter, com as rotas de sandbox:
docker run --rm -p 8080:8080 -e PIX_LOCAL_PERFIL=inter -e PIX_LOCAL_HOMOLOGACAO=on ghcr.io/enzonagashima/pix-local
```

Ou, com o código: `docker compose up` ou `npm install && npx tsx src/cli.ts`.

Abra **http://localhost:8080** para ver o painel: as cobranças com QR Code, um botão "Pagar como cliente" e cada webhook enviado.

---

## Por que existe

Integrar Pix como **recebedor** passa sempre pelo mesmo caminho: criar cobrança → mostrar o QR Code → receber o webhook → consultar → às vezes devolver. Para testar isso hoje você depende do sandbox de cada banco: cadastro, certificado mTLS, instabilidade e, principalmente, **nenhum jeito de simular o pagamento** na hora que o teste precisa.

O Pix Local implementa esse caminho seguindo a **especificação oficial do BACEN** (`bacen/pix-api`), validada em tempo de execução e nos testes. O que funciona aqui funciona no banco, inclusive os erros.

## O que tem

| Área | Endpoints | Detalhes |
|---|---|---|
| Autenticação | `POST /oauth/token` | OAuth2 `client_credentials`, escopos por operação (`cob.write`, `pix.read`...) |
| Cobrança imediata | `PUT/PATCH/GET /cob/{txid}`, `POST /cob`, `GET /cob` | revisões, remoção, filtros e paginação |
| Cobrança com vencimento | `PUT/PATCH/GET /cobv/{txid}`, `GET /cobv`, `GET /qr/cobv/{token}?DPP=` | juros (8 modalidades), multa, desconto e abatimento calculados pelo Manual de Padrões; dias úteis com feriados nacionais |
| Pix recebidos | `GET /pix/{e2eid}`, `GET /pix` | EndToEndId no formato real (`E` + ISPB + data + 11) |
| Devolução | `PUT/GET /pix/{e2eid}/devolucao/{id}` | assíncrona, limite pelo valor do Pix, janela de 90 dias |
| Webhook | `PUT/GET/DELETE /webhook/{chave}`, `GET /webhook` | entrega em `{url}/pix` com novas tentativas |
| QR Code | `pixCopiaECola`, `GET /qr/{token}`, `GET /jwks` | BR Code EMV com CRC16; payload em JWS RS256 |

**Simulação** (rotas extras, sem token):

| Rota | Para quê |
|---|---|
| `POST /_sim/cob/{txid}/pagar` | o "cliente" paga; aceita `{ "valor": "10.00", "infoPagador": "..." }` |
| `POST /_sim/cobv/{txid}/pagar` | paga a cobrança com vencimento numa data: `{ "data": "2027-01-20" }`, cobrando juros e multa dessa data |
| `PUT /_sim/caos` | `{ "atrasoMs": 2000, "duplicar": 0.3, "desordemMs": 5000 }`: webhook atrasado, duplicado ou fora de ordem |
| `POST /_sim/relogio/avancar` | `{ "segundos": 86400 }` para testar expiração e prazos |
| `GET /_sim/webhooks` | cada entrega, com status e erro de cada tentativa |
| `POST /_sim/reset` | zera tudo entre um teste e outro |
| cabeçalho `x-pix-local-cenario: nao-realizado` | força a devolução a terminar `NAO_REALIZADO` |

## Em 1 minuto

```bash
B=http://localhost:8080
T=$(curl -s -u pix-local:pix-local -d grant_type=client_credentials $B/oauth/token | jq -r .access_token)

# 1. onde o seu sistema quer ser avisado
curl -X PUT $B/webhook/pixlocal@exemplo.com.br -H "Authorization: Bearer $T" \
  -H 'content-type: application/json' -d '{"webhookUrl":"http://host.docker.internal:3000/webhook"}'

# 2. cria a cobrança (devolve location e pixCopiaECola)
curl -X PUT $B/cob/pedido42abcdefghijklmnopqrstu -H "Authorization: Bearer $T" \
  -H 'content-type: application/json' \
  -d '{"calendario":{"expiracao":3600},"valor":{"original":"37.00"},"chave":"pixlocal@exemplo.com.br"}'

# 3. o cliente paga -> seu sistema recebe POST /webhook/pix
curl -X POST $B/_sim/cob/pedido42abcdefghijklmnopqrstu/pagar
```

### Em testes automatizados (Node)

```ts
import { buildApp } from 'pix-local';

const { app, svc } = buildApp({ authDisabled: true });
await app.listen({ port: 0 });
// ... seu código cria a cobrança ...
svc.pagar(txid);       // simula o pagamento
await svc.aguardar();  // espera webhooks e devoluções terminarem
```

## Configuração

| Variável | Padrão | |
|---|---|---|
| `PORT` | `8080` | |
| `PIX_LOCAL_PERFIL` | `bacen` | banco emulado: `bacen`, `efi`, `inter`, `bradesco`, `sicredi` ou `cielo` |
| `PIX_LOCAL_HOMOLOGACAO` | desligado | `on` liga os comportamentos do sandbox do banco |
| `PIX_LOCAL_LIMITES` | desligado | `on` aplica os limites de requisição documentados pelo banco (429 com `Retry-After`) |
| `PIX_LOCAL_CAOS` | sem caos | ex.: `atraso=2000,duplicar=0.3,desordem=5000` |
| `PIX_LOCAL_PUBLIC_HOST` | `localhost:8080` | vai no QR Code e no campo `location` |
| `PIX_LOCAL_CHAVES` | e-mail, telefone e EVP de exemplo | chaves "do recebedor", separadas por vírgula |
| `PIX_LOCAL_CLIENT_ID` / `PIX_LOCAL_CLIENT_SECRET` | `pix-local` / `pix-local` | |
| `PIX_LOCAL_AUTH` | ligado | `off` dispensa o token |
| `PIX_LOCAL_NOME_RECEBEDOR`, `PIX_LOCAL_CIDADE`, `PIX_LOCAL_CNPJ` | dados fictícios | |
| `PIX_LOCAL_WEBHOOK_TENTATIVAS` | `5` | com espera exponencial a partir de `PIX_LOCAL_WEBHOOK_INTERVALO_MS` (`1000`) |
| `PIX_LOCAL_DEVOLUCAO_DELAY_MS` | `1000` | tempo até a devolução liquidar |

## Perfis de banco: teste contra o banco que você vai usar

Cada banco segue a spec do seu jeito. Ligue o perfil e o emulador passa a se comportar como ele:

```bash
PIX_LOCAL_PERFIL=inter PIX_LOCAL_HOMOLOGACAO=on npx tsx src/cli.ts
```

| Perfil | Rotas | Token | Diferenças emuladas |
|---|---|---|---|
| `bacen` (padrão) | `/cob`, `/pix`... | `/oauth/token` | nenhuma: a spec oficial |
| `efi` | `/v2/...` | `/oauth/token` (Basic + JSON) | escopos `gn.*`, webhook com `?ignorar=` e `gnExtras`, 500 req/s, 9 reenvios (0, 5, 5, 5, 10, 20, 40, 80, 160 min), `GET /v2/loc/{id}/qrcode`, homologação paga sozinha até R$ 10,00 |
| `inter` | `/pix/v2/...` | `/oauth/v2/token` (`scope` obrigatório) | `x-conta-corrente`, webhook só https e cadastro 204, telefone sem "+", 4 reenvios (20, 30, 60, 120 min), consulta e reenvio de callbacks, rotas de pagamento do sandbox, limites por rota (produção e sandbox) |
| `bradesco` | `/v2/...` | `/oauth/token` | `correlationId` nos erros, txid repetido = 412/4001, PATCH não muda devedor, `GET /pix` vazio = 404, `PUT /v2/cob-emv/{txid}` com QR em PNG |
| `sicredi` | `/api/v2/...` | `/oauth/token` (com `jti`) | escopo negado = 400, webhook só `https` na porta 443, `correlationId` nos erros |
| `cielo` | `/cielo-pix/v1/...` | `/v2/oauth/access-token` (201) | webhook sem `/pix`, erros sem `violacoes`, sem `/cobv` |

Cada diferença tem o link da documentação oficial do banco: veja em `GET /_sim/perfil` ou no painel. Nos reenvios, 1 minuto do banco vira 1 segundo no emulador. Banco do Brasil, Sicoob, Banrisul, Ailos e Banco do Nordeste estão em pesquisa: sem documentação oficial legível, não viram perfil ([pesquisa/README.md](pesquisa/README.md)).

## Fiel à spec, e honesto onde ela erra

Os testes de contrato conferem **cada resposta** contra o que a spec oficial declara para aquela operação e status. Construindo isso, apareceram defeitos na própria especificação:

- o padrão de CPF está escrito com barras de JavaScript (`"/^\d{11}$/"`), o que faz **nenhum CPF válido** passar no schema;
- `PixConsultados` exige uma propriedade `cobs` que não existe;
- `CobsConsultadas` exige um campo `idCob` que não é definido em lugar nenhum;
- o exemplo oficial de cobrança não passa no próprio schema;
- `DadosRecebedor` exige o endereço na raiz da cobrança com vencimento, e não dentro de `recebedor`.

São 8 defeitos ao todo. Alguns já foram reportados no repositório `bacen/pix-api`.

Cada divergência está explicada em **[docs/DECISOES.md](docs/DECISOES.md)** e declarada num único arquivo (`test/contrato.ts`). O diário também conta o raciocínio por trás de cada escolha do projeto.

## Fora do escopo (por enquanto)

mTLS, persistência em disco, lotes de `cobv` e Pix Automático. A arquitetura comporta todos; contribuições são bem-vindas.

## Desenvolvimento

```bash
npm install
npm test          # 121 testes: unidade, contrato com a spec, webhook HTTP real, perfis, limites, caos e cobv
npm run dev       # recarrega ao salvar
```

---

### English summary

**Pix Local** is a local emulator of Brazil's official **Pix API** (Banco Central, receiver side): charges (`/cob`), dynamic QR Codes (EMV BR Code + JWS payload), webhooks with retries, received Pix and refunds, plus simulation routes to pay a charge, move the clock and inspect webhook deliveries. Every response is contract-tested against the official OpenAPI spec. Run `docker compose up` and open `http://localhost:8080`.

---

Especificação em `spec/`: © Banco Central do Brasil, Apache 2.0 (ver `spec/NOTICE`). Código: MIT. Projeto independente, sem vínculo com o Banco Central.
