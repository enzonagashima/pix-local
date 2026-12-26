# Diário de decisões

Registro do caminho trilhado na construção do Pix Local: o que foi considerado, o que foi escolhido e por quê.
Cada decisão tem contexto, alternativas e consequência, no estilo de um ADR (Architecture Decision Record) curto.

---

## D1. O problema escolhido

**Contexto.** Quem integra cobrança Pix depende do sandbox do banco: instável, exige cadastro e certificado, e muitas vezes não entrega webhook em `localhost`. A maioria dos bancos implementa a mesma especificação pública do Banco Central (`bacen/pix-api`).

**O que já existia (pesquisa de dezembro de 2026).**
- Mocks de **um provedor só** (ex.: mock local do Asaas, com mais de 10 mil downloads no Docker Hub, prova de que a demanda existe).
- O `bacen-simulator`, que simula a infraestrutura **entre bancos e o Banco Central** (mensagens XML do SFN), não a API que lojas e sistemas usam.
- Bibliotecas de BR Code (Pix Copia e Cola) e simuladores de webhook avulsos.

**Decisão.** Construir um emulador da **API Pix do recebedor no padrão do Banco Central**, que funcione para qualquer banco que siga a especificação.

---

## D2. A especificação oficial é a fonte da verdade

**Contexto.** A especificação tem ~10 mil linhas, 56 endpoints e 152 schemas (versão 2.11.0-rc1, outubro de 2026).

**Alternativas.**
1. Reescrever as regras à mão a partir da leitura.
2. Gerar tipos e validadores a partir do OpenAPI.
3. Usar o OpenAPI **em tempo de execução** para validar requisições e, nos testes, para validar as respostas.

**Decisão.** Opção 3. O arquivo `spec/openapi.yaml` é copiado sem alterações (licença Apache 2.0, ver `spec/NOTICE`). O emulador valida cada requisição contra o schema oficial e devolve as violações no formato do Banco Central. Os testes de contrato validam cada resposta contra o schema oficial.

**Consequência.** Atualizar para uma nova versão da API é trocar um arquivo e rodar os testes: o que quebrar mostra exatamente o que mudou.

**Prova de conceito antes de decidir.** O `ajv` compilou os 11 schemas principais sem ajustes e já devolve o caminho exato do campo inválido (`/valor/original`), que vira `cob.valor.original` na violação.

---

## D3. Escopo do MVP: o caminho que todo integrador percorre

**Decisão.** Cobrança imediata → pagamento → webhook → consulta → devolução. Isso cobre `/cob`, `/pix`, devoluções, `/webhook` e o payload do QR Code dinâmico.

**Fora do MVP, de propósito:** cobrança com vencimento (`/cobv`), lotes, Pix Automático (`/rec`, `/cobr`, `/solicrec`) e mTLS. São importantes, mas cada um dobra a superfície de testes. Entram depois que o núcleo estiver sólido.

---

## D4. Inconsistências encontradas na própria especificação

1. **O exemplo oficial de cobrança não passa no schema oficial.** `loc.location` vem como `pix.example.com/qr/...` (sem esquema), mas o schema exige `format: uri`. O padrão do BR Code usa a URL **sem** `https://`, e os bancos seguem os exemplos.
   **Decisão:** o emulador segue o comportamento real (sem esquema). Os testes de contrato ignoram apenas a regra `format: uri` dos campos `location`, e essa exceção é declarada em um único lugar (`test/contrato.ts`).
2. **Os padrões (regex) não são ancorados.** Em JSON Schema, `pattern` não é ancorado: `\d{1,10}\.\d{2}` aceita `abc10.00xyz`.
   **Decisão:** além do schema, o emulador valida valores monetários com regex ancorada, como um banco de verdade.

---

## D5. Detalhes da especificação que viraram comportamento

- **Erros no padrão RFC 7807**, com `type` = `https://pix.bcb.gov.br/api/v2/error/<Tipo>` e lista de `violacoes`. Quem testa contra o emulador escreve o mesmo tratamento de erro que vai usar em produção.
- **O webhook é chamado em `{webhookUrl}/pix`**, não na URL pura. É um erro clássico de integração; o emulador reproduz o comportamento real.
- **Expiração não muda o status.** A cobrança continua `ATIVA`; o que expira é a possibilidade de pagar. O status só muda para `CONCLUIDA` ou `REMOVIDA_*`.
- **Devolução é assíncrona:** nasce `EM_PROCESSAMENTO` e vai para `DEVOLVIDO` ou `NAO_REALIZADO`, com aviso por webhook.
- **O QR Code dinâmico aponta para uma URL** que devolve um JWS assinado com o payload da cobrança.

---

## D6. Bug na spec oficial: padrões de CPF escritos com barras de JavaScript

Ao rodar o primeiro teste de integração, uma cobrança **válida** com devedor pessoa física foi recusada. A causa estava na spec: o CPF é declarado como `pattern: "/^\d{11}$/"`. As barras são da sintaxe de regex do JavaScript; em JSON Schema elas viram texto literal, então o padrão exige uma barra no começo e outra no fim. **Nenhum CPF real passa.** São 14 ocorrências na v2.11.0-rc1 (CPF e código de município, em schemas e em parâmetros de consulta).

**Decisão:** o arquivo oficial continua intacto (`spec/` é cópia fiel). Na carga, `corrigirPadroes()` remove as barras em memória e conta quantas correções fez. Um teste garante que só padrões no formato `/.../` são tocados. É um bom candidato a issue no repositório `bacen/pix-api`.

**Por que isso importa para o projeto:** é exatamente o tipo de problema que o emulador existe para revelar. Quem valida contra a spec "pura" recusaria todos os clientes pessoa física.

## D7. Status que a spec esquece de documentar

O teste de contrato também falha quando a resposta usa um status **não documentado** para aquela operação. Ele achou três casos:

1. `PUT /webhook/{chave}` documenta **200**, e eu tinha implementado 204 (o 204 é do `DELETE`). **Erro meu, corrigido no código.**
2. `GET /cob`, `GET /pix` e `GET /webhook` só documentam 200, 403 e 503. Mas o catálogo de erros da própria spec define `CobConsultaInvalida` e `PixConsultaInvalida` para parâmetros ruins (`inicio` ausente, `fim` antes de `inicio`). **Decisão:** devolver 400 com esses tipos, como os bancos fazem, e aceitar 400 nessas três listagens no contrato desde que o corpo siga o schema `Problema`.
3. Token ausente ou inválido devolve **401**, como manda o OAuth2 (RFC 6750). A spec só fala em 403 `AcessoNegado`, que o emulador usa quando falta o escopo.

## D8. `WebhookCompleto` exige `cnpj`, o exemplo oficial traz `chave`

O schema exige `cnpj`, com uma descrição copiada de outro lugar ("Filtro pelo CNPJ do devedor"). O exemplo oficial da mesma resposta não tem `cnpj` e tem `chave`.

**Decisão:** devolver os dois. `chave` como no exemplo e nos PSPs reais, e `cnpj` do recebedor (configurável em `PIX_LOCAL_CNPJ`). Isso satisfaz o schema sem desvio declarado e não quebra quem lê `chave`.

## D9. Dois `required` impossíveis de cumprir

- `CobsConsultadas` exige `idCob` em cada item, mas `idCob` **não é definido em nenhum lugar** da spec (aparece só nas linhas de `required`).
- `PixConsultados` exige a propriedade `cobs`, mas a lista de Pix se chama `pix`, tanto no schema quanto no exemplo oficial. Copiar e colar de `CobsConsultadas`.

**Decisão:** não inventar campo sem semântica. O emulador segue o exemplo oficial, e o contrato ignora exatamente esses dois `required`, declarados em `test/contrato.ts` ao lado do desvio D4.

**Regra geral que saiu de D4 a D9:** toda divergência entre spec e emulador fica em **um único arquivo**, com comentário apontando para este diário. Se a spec for corrigida, basta apagar a linha e o teste volta a cobrar.

## D10. Como os testes foram montados

- **Unidade** (`test/brcode.test.ts`, `test/unidades.test.ts`): CRC16 contra o vetor padrão do algoritmo (`"123456789"` → `29B1`), BR Code lido de volta campo a campo, adulteração detectada pelo CRC, ids no formato do BACEN, dinheiro em centavos, relógio virtual.
- **Integração com contrato** (`test/api.test.ts`): o helper `api()` chama a rota pelo template da spec (`/cob/{txid}`) e **toda resposta** é validada contra o que a spec declara para aquele método e status. O teste não escolhe qual schema usar: a spec escolhe.
- **Webhook de verdade** (`test/webhook.test.ts`): um servidor HTTP local recebe as notificações, responde 500/503 para forçar novas tentativas, e o corpo recebido é validado contra `WebhookPixBody`, o schema oficial do callback.
- **Docker**: sem daemon no ambiente de desenvolvimento, as camadas da imagem foram reproduzidas numa pasta limpa (`npm ci` → build → `prune --omit=dev`) e o servidor subiu só com o que a imagem copia. O job `docker` do CI constrói a imagem real e espera o `/saude` responder.

## D11. O que ficou de fora de propósito (e por quê)

- **mTLS:** os bancos exigem certificado do cliente; localmente isso só atrapalha. O OAuth2 com escopos foi mantido porque erros de escopo são comuns na integração real.
- **Persistência:** tudo em memória. Testes querem estado limpo; `POST /_sim/reset` zera tudo sem reiniciar o processo.
- **cobv, lotes, Pix Automático (rec/cobr):** a mesma arquitetura comporta, e são os próximos passos naturais. Entram quando o fluxo básico tiver usuários.

---

## D12. O diferencial: perfis de banco

Ser fiel à spec é bom, mas qualquer um pode copiar. O que ninguém cobre é que **cada banco segue a spec do seu jeito**: prefixo de rota diferente, token em outro caminho, webhook com regras próprias, rotas extras de sandbox. Quem integra com o Inter quer testar contra o Inter, não contra a spec.

**Decisão:** `PIX_LOCAL_PERFIL=<banco>` liga um perfil. Cada perfil é um arquivo em `src/perfis/`, com uma lista de **manias**, e **cada mania tem a URL da documentação oficial** que a justifica. O painel e `GET /_sim/perfil` mostram essa lista. O perfil padrão, `bacen`, é o comportamento da spec, e os 54 testes de contrato continuam rodando contra ele.

Pontos de ajuste do mecanismo (todos opcionais): prefixo das rotas; rota, validade, escopos extras e `scope` obrigatório do token; requisitos por requisição (cabeçalho ou query); montagem da URL do webhook, cabeçalhos enviados, regras de cadastro, status do cadastro e tabela de reenvio; formato do corpo de erro; campos extras na cobrança; rotas próprias do banco; comportamentos de homologação (`PIX_LOCAL_HOMOLOGACAO=on`).

## D13. Pesquisa dividida em agentes, com uma regra dura

Quatro agentes pesquisaram Efí, Inter, Banco do Brasil e Sicoob em paralelo, cada um gravando um JSON no formato de `pesquisa/FORMATO.md`, com a confiança de cada achado: **alta** (documentação oficial), **média** (oficial mas ambígua) ou **baixa** (terceiros). **Só alta e média viram comportamento.**

O resultado mostrou por que a regra importa: os portais do Inter, do BB e do Sicoob são montados por JavaScript ou bloqueados, e os agentes só acharam fontes de terceiros. Para o Inter, a referência oficial foi aberta num navegador de verdade, e vários achados de terceiros se mostraram errados (ex.: o cabeçalho é `x-conta-corrente`, não `x-inter-conta-corrente`, e é opcional). BB e Sicoob ficaram pendentes em vez de virarem perfis com dados não confirmados.

## D14. Duas ambiguidades de documentação e como foram lidas

- **Efí, reenvio do webhook:** o texto diz "até 9 novas tentativas", mas a tabela soma 9 tentativas no total (imediata + 8). Seguimos a tabela, que tem os intervalos.
- **Inter, reenvio do webhook:** "até 4 tentativas com intervalos de 20, 30, 60 e 120 minutos". Quatro intervalos só fazem sentido como quatro reenvios depois da primeira tentativa: 5 no total.
- **Tempo comprimido:** esperar 160 minutos num teste não faz sentido. A tabela de cada banco é seguida, mas **1 minuto do banco = 1 s no emulador** (ajustável com `PIX_LOCAL_WEBHOOK_INTERVALO_MS`).

## D15. O que os perfis ainda não emulam (de propósito)

- **mTLS e certificados** (os dois bancos exigem): fora do escopo desde D11. O cabeçalho `x-skip-mtls-checking` da Efí é aceito e ignorado.
- **Limites de taxa** (Efí 500 req/s nos PUT/POST; Inter 5/min no token, 120/min no `cob.write`, 10/min nas demais): documentados, mas não aplicados. Bom candidato a uma opção `PIX_LOCAL_LIMITES=on`.
- **Chave telefone sem "+" no Inter** e o objeto `gnExtras` da Efí no corpo do webhook: documentados, ainda não emulados.
- **Itens da lista de callbacks do Inter:** a doc mostra só `data: [{}]`; o emulador devolve os próprios campos de entrega e diz isso no código.

## D16. Spec atualizada para a 2.11.0 final

A versão final saiu em 18/12/2026. Trocamos a cópia em `spec/` pela final e os 76 testes passaram sem mudança: os defeitos de D4 a D9 continuam lá (conferido ao preparar as issues), então os desvios declarados seguem valendo.

---

## D17. Cobrança com vencimento: o cálculo e as suposições

O valor final segue o Manual de Padrões para Iniciação do Pix, Anexo III, seção 4: `Vf = Vo − Va − Vd + Vj + Vm`, com abatimento primeiro (desconto, juros e multa usam `Vo − Va` como base), valores truncados em centavos e o fator de juros truncado em 6 casas. Contas em `BigInt`, para não perder centavos.

Três suposições, declaradas aqui porque o material oficial não fechou a questão:

- **Fator de juros.** A extração do PDF deixou ilegível a expressão do fator na equação 11; o texto diz que `n` vale 1, 30 ou 360 (dias corridos) e 1, 21 ou 252 (dias úteis). Lemos como juros simples: `fator = percentual / 100 / n`.
- **Dias úteis.** Sem o código do município, o manual manda ignorar feriados estaduais e municipais. Ficam os nacionais e os dias sem expediente bancário (Carnaval, Sexta-feira Santa, Corpus Christi, calculados a partir da Páscoa), mais 20/11 a partir de 2024.
- **Validade.** O exemplo da própria spec (vence 25/12/2020, validade 10: 05/01/2021 já é inválido) mostra que a validade conta da data informada, e só o resultado é prorrogado. Um teste nosso usava a data prorrogada e falhou contra esse exemplo; corrigimos o código, não o teste.

O payload (`GET /qr/cobv/{token}?DPP=`) segue a regra do manual: sem DPP, usa o vencimento se ainda não venceu e a data da consulta se já venceu.

## D18. Oitavo defeito da spec: endereço do recebedor na raiz

O schema `DadosRecebedor` declara `required: ["logradouro", "cidade", "uf", "cep"]` no objeto que contém `recebedor`, e não dentro dele. Assim, `CobVGerada`, `CobVCompleta` e `CobVPayload` exigem endereço solto na raiz. Nenhum exemplo oficial faz isso; os que têm endereço o põem dentro de `recebedor`. Seguimos os exemplos e declaramos o desvio em `test/contrato.ts`. Rascunho de issue em `docs/issues-bacen.md`.

## D19. Perfis da v0.2: o que entrou e o que ficou de fora

Seis agentes pesquisaram Sicredi, Bradesco, Banrisul, Ailos, Cielo e Banco do Nordeste. A regra de D13 decidiu sozinha:

| Banco | Achados oficiais (alta) | Resultado |
|---|---|---|
| Sicredi | 19 | perfil `sicredi` |
| Bradesco | 17 | perfil `bradesco` |
| Cielo | 15 | perfil `cielo` |
| Banco do Nordeste | 4 | pendente: portal bloqueado, só o limite de 100 chamadas/hora confirmado |
| Banrisul | 4 | pendente: documentação técnica só para quem tem conta |
| Ailos | 1 | pendente: nenhum PDF oficial legível |

Dois cuidados que valeram a pena: a "referência" pública do Sicredi é a OpenAPI do BACEN sem adaptação (não serve de fonte de diferenças), e o manual antigo da Cielo avisa que foi substituído por docs.cielo.com.br, que passou a ser a fonte principal.

## D20. Realismo da v0.3

- **Limites de requisição** (`PIX_LOCAL_LIMITES=on`): janela deslizante por rota+método, usando o relógio real (limite é sobre o ritmo do seu sistema, não sobre a data das cobranças). No Inter, o portal mostra dois números por rota; conferido no HTML que o primeiro é PRODUÇÃO e o segundo SANDBOX, e o sandbox vale com `PIX_LOCAL_HOMOLOGACAO=on`. O corpo do 429 não é documentado por nenhum banco: usamos RFC 7807 com o tipo `LimiteDeRequisicoes`.
- **Caos no webhook** (`PIX_LOCAL_CAOS` ou `PUT /_sim/caos`): atraso fixo, duplicação com probabilidade e espera aleatória que inverte a ordem. São os três jeitos mais comuns de um webhook real quebrar um sistema que assume "chega uma vez, na ordem".
- **gnExtras (Efí) e telefone sem "+" (Inter)**: só emulados no que a documentação mostra; como o gnExtras não tem regra documentada de quando aparece, ele só vem quando o pagamento simulado informa o pagador.
