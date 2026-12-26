# Formato da pesquisa de cada banco

Arquivo: `pesquisa/<id>.json` (id: efi, inter, bb, sicoob), com este formato:

```json
{
  "banco": "Efí Bank",
  "id": "efi",
  "consultado_em": "2026-12-26",
  "documentacao_principal": "https://...",
  "achados": [
    {
      "aspecto": "rotas.prefixo",
      "comportamento": "Frase curta em português dizendo o que o banco faz diferente da spec BACEN.",
      "valor": "/v2",
      "fonte": "https://url-exata-da-pagina-oficial",
      "confianca": "alta"
    }
  ],
  "nao_encontrado": ["webhook.tentativas"]
}
```

`confianca`: "alta" = está escrito na documentação oficial do banco; "media" = documentação oficial, mas ambígua ou em exemplo; "baixa" = só fonte não oficial (fórum, SDK de terceiros). Achados "baixa" são registrados mas não viram comportamento.

Aspectos que interessam (use estes nomes; pode acrescentar outros com nome claro):

- `rotas.base` - URL base de produção e de homologação/sandbox
- `rotas.prefixo` - prefixo antes de /cob, /pix, /webhook (ex.: "", "/v2", "/pix/v2")
- `oauth.rota` - caminho do token (ex.: /oauth/token, /oauth/v2/token)
- `oauth.autenticacao` - como manda client_id/secret (Basic, corpo do formulário, outro)
- `oauth.expires_in` - validade do token em segundos
- `oauth.escopos` - nomes de escopo próprios ou diferenças
- `oauth.extras` - outros parâmetros exigidos (ex.: gw-dev-app-key no BB)
- `cobranca.expiracao_padrao`, `cobranca.expiracao_maxima`
- `cobranca.txid` - regras próprias de txid
- `cobranca.campos_extras` - campos que o banco devolve além da spec
- `cobranca.location` - formato da location / URL do QR
- `webhook.sufixo_pix` - se chama {url}/pix ou a URL exata (e como desligar o sufixo, ex.: ?ignorar=)
- `webhook.cabecalhos` - cabeçalhos extras exigidos no cadastro ou enviados na notificação
- `webhook.exigencias_url` - https obrigatório, mTLS, validação no cadastro
- `webhook.tentativas` - quantas tentativas e intervalos
- `webhook.corpo` - diferenças no corpo da notificação
- `erros.formato` - formato do corpo de erro (RFC 7807 com violacoes, ou próprio: mostrar os nomes dos campos)
- `erros.exemplos` - nomes/códigos de erro característicos
- `devolucao.prazo` - prazo para devolução, regras próprias
- `limites.taxa` - limite de requisições
- `outros` - qualquer outra mania relevante para quem integra
