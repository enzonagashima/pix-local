# Rascunhos de issues para o bacen/pix-api

Conferido na versão **2.11.0** (release de 18/12/2026, commit `ad1361c`). Os 7 problemas continuam lá.

**Antes de abrir cada um**, procure se já existe: https://github.com/bacen/pix-api/issues (use a busca com a palavra do título, ex.: `cpf`, `idCob`, `PixConsultados`).

Ordem: do que mais quebra integrações para o mais tranquilo.

| # | Prioridade | Assunto | Efeito |
|---|---|---|---|
| 1 | Alta | Padrão de CPF com barras | Nenhum CPF válido passa na validação |
| 2 | Alta | `PixConsultados` exige `cobs` | Toda resposta válida de `GET /pix` é reprovada |
| 3 | Alta | `idCob` exigido, mas nunca definido | Toda resposta válida de `GET /cob` e `GET /cobv` é reprovada |
| 4 | Média | `WebhookCompleto` exige `cnpj`, exemplo traz `chave` | Schema e exemplo se contradizem |
| 5 | Média | Exemplo `cobResponse1` reprova no próprio schema | Exemplo oficial inválido |
| 6 | Baixa | 400 não documentado nas listagens | Erro existe no catálogo, mas não na operação |
| 7 | Baixa | Padrões não ancorados | `valor` aceita `abc10.00xyz` |

---

## Issue 1 (alta)

**Título:** Padrão de CPF escrito como regex JavaScript (`"/^\d{11}$/"`) faz nenhum CPF válido passar na validação

**Corpo:**

Olá! Na versão 2.11.0, o campo CPF (e o código de município) usa o padrão escrito com as barras de um literal de regex JavaScript:

```yaml
pattern: "/^\\d{11}$/"
```

Em JSON Schema / OpenAPI, `pattern` é a expressão regular em si, sem delimitadores. Com as barras dentro do texto, o padrão passa a exigir os caracteres `/` no valor, então um CPF válido como `12345678909` é **recusado** por qualquer validador que siga a spec (ajv, openapi-core, geradores de código etc.).

**Ocorrências** (14) no `openapi.yaml` da 2.11.0, linhas: 1043, 1210, 1792, 1971, 2659, 3007, 5510, 5540, 5570, 5715, 9065, 9111, 9150, 10031. Incluem `PessoaFisica.cpf`, `CPF.cpf`, `PessoaFisicaRecorrencia.cpf`, os `ParametrosConsulta*.cpf`, os parâmetros `cpf` das listagens e `codMun` (`"/^\d{7}$/"`).

**Como reproduzir (Node + ajv):**

```js
import fs from 'node:fs'; import YAML from 'yaml'; import Ajv from 'ajv'; import addFormats from 'ajv-formats';
const spec = YAML.parse(fs.readFileSync('openapi.yaml', 'utf8'));
const ajv = new Ajv({ strict: false }); addFormats(ajv);
ajv.addSchema({ $id: 'pix', components: spec.components });
const validar = ajv.compile({ $ref: 'pix#/components/schemas/PessoaFisica' });
console.log(validar({ cpf: '12345678909', nome: 'Fulano' })); // false
```

**Sugestão:** remover as barras: `pattern: "^\\d{11}$"` e `pattern: "^\\d{7}$"`.

---

## Issue 2 (alta)

**Título:** `PixConsultados` exige a propriedade `cobs`, mas a lista se chama `pix`

**Corpo:**

Na 2.11.0, o schema `PixConsultados` (linha 10083) declara:

```yaml
required: ["parametros", "cobs"]
properties:
  parametros: ...
  pix: ...
```

A propriedade definida (e usada no exemplo oficial `getPix1`) é `pix`, mas o `required` pede `cobs`, que não existe neste schema. Parece ter vindo de `CobsConsultadas`. Resultado: **toda resposta correta de `GET /pix` é reprovada** por um validador, e o próprio exemplo `getPix1` também.

**Sugestão:** `required: ["parametros", "pix"]`.

---

## Issue 3 (alta)

**Título:** `idCob` é obrigatório nos itens de `CobsConsultadas` e `CobsVConsultadas`, mas não é definido em nenhum lugar

**Corpo:**

Na 2.11.0, os itens das listas de cobrança exigem `idCob`:

```yaml
# linha 9205 (CobsVConsultadas) e 9219 (CobsConsultadas)
- required: ["status", "txid", "idCob"]
```

Porém `idCob` não aparece em nenhuma `properties` da especificação (só nessas duas linhas de `required`), nem nos exemplos `getCobs1` e `getCobs2`. Assim, **nenhuma resposta de `GET /cob` ou `GET /cobv` consegue ser válida**, e não há como saber o formato nem o significado do campo.

**Pergunta:** `idCob` deveria existir (qual o tipo e o significado?) ou pode sair do `required`?

---

## Issue 4 (média)

**Título:** `WebhookCompleto` exige `cnpj` (com descrição de outro campo), enquanto o exemplo oficial traz `chave`

**Corpo:**

Na 2.11.0, `WebhookCompleto` (linha 5728) tem:

```yaml
required: ["webhookUrl", "cnpj", "criacao"]
properties:
  cnpj:
    description: "Filtro pelo CNPJ do devedor. Não pode ser utilizado ao mesmo tempo que o CPF."
```

A descrição é a de um filtro de consulta de cobranças, não de um webhook. E o exemplo da mesma resposta (`webhookResponse1`, linha 4428) não tem `cnpj`; tem `chave`:

```json
{ "webhookUrl": "https://pix.example.com/api/webhook/", "chave": "40a0932d-...", "criacao": "2020-11-11T10:15:00.358Z" }
```

**Pergunta:** o campo esperado é `chave` (como no exemplo e nos PSPs que conheço)? Se for, sugiro trocar `cnpj` por `chave` no `required` e nas `properties`.

---

## Issue 5 (média)

**Título:** O exemplo oficial `cobResponse1` não passa no schema `CobCompleta`

**Corpo:**

Validando o exemplo `cobResponse1` (linha 3575) contra `CobCompleta` na 2.11.0, aparecem estes erros:

```
/loc must have required property 'criacao'
/loc must have required property 'txid'
/loc/location must match format "uri"
/location must match format "uri"
```

Os dois primeiros parecem faltar no exemplo. Os dois últimos vêm de `location` ser declarado `format: uri` enquanto o valor (no exemplo e nos PSPs) vem **sem esquema**, como `pix.example.com/qr/9d36b84f...`, o que é o formato usado no BR Code.

**Sugestão:** completar `loc` no exemplo e, em `location`, trocar `format: uri` por um padrão ou descrição que aceite a URL sem esquema (ou documentar que o esquema é omitido).

---

## Issue 6 (baixa)

**Título:** `GET /cob`, `GET /pix` e `GET /webhook` não documentam a resposta 400, embora o catálogo defina `CobConsultaInvalida` e `PixConsultaInvalida`

**Corpo:**

Na 2.11.0, essas listagens documentam apenas `200`, `403` e `503`. Mas a descrição de erros da própria spec define `CobConsultaInvalida` e `PixConsultaInvalida` para parâmetros inválidos (por exemplo, `inicio` ausente ou `fim` anterior a `inicio`), que naturalmente seriam respostas 400 dessas operações.

**Sugestão:** acrescentar `400` (`application/problem+json`, schema `Problema`) em `GET /cob`, `GET /pix` e `GET /webhook`, como já existe nas operações de escrita.

---

## Issue 7 (baixa)

**Título:** Padrões sem âncoras (`^...$`) aceitam valores inválidos, ex.: `valor` aceita `abc10.00xyz`

**Corpo:**

Em JSON Schema, `pattern` não é ancorado: basta o padrão aparecer em algum trecho do texto. Na 2.11.0, o valor monetário usa `pattern: "\\d{1,10}\\.\\d{2}"` (linhas 6079, 6100, 6119 e outras), e por isso `"abc10.00xyz"` é aceito como `valor.original` válido de `CobSolicitada`.

Talvez seja intencional (cada PSP valida por conta própria), mas validadores e geradores de código que confiam na spec deixam passar valores malformados.

**Sugestão:** ancorar os padrões de formato fechado, ex.: `"^\\d{1,10}\\.\\d{2}$"`, como já acontece em outros campos (`^[0-9A-Z]{14}$` no CNPJ).

---

## Issue 8 (média)

**Título:** `DadosRecebedor` exige `logradouro`, `cidade`, `uf` e `cep` na raiz da cobrança, e não dentro de `recebedor`

**Corpo:**

Na 2.11.0, o schema `DadosRecebedor` tem:

```yaml
DadosRecebedor:
  type: object
  required: ["logradouro", "cidade", "uf", "cep"]
  properties:
    recebedor:
      ...
      allOf:
        - required: ["logradouro", "cidade", "uf", "cep"]
        - $ref: '#/components/schemas/DadosComplementaresPessoa'
```

O `required` de fora fica no objeto que **contém** `recebedor`. Como `CobVGerada`, `CobVCompleta` e `CobVPayload` incluem `DadosRecebedor`, elas passam a exigir endereço solto na raiz da cobrança. Nenhum exemplo oficial faz isso; os exemplos com endereço (`cobResponse4`, `cobPayload2`, `cobPayload5`) o colocam dentro de `recebedor`.

**Sugestão:** remover o `required` externo de `DadosRecebedor`, mantendo só o que já está dentro de `recebedor`.
