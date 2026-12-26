# Candidatos a novos perfis de banco

Levantamento de 26/12/2026. Critério para virar perfil: a instituição oferece a **API Pix no padrão do BACEN** (/cob, /pix, /webhook) e tem **documentação oficial que dá para ler** (regra D13).

## Prontos para pesquisar (documentação oficial pública e legível)

| Banco | Fonte oficial | Observação |
|---|---|---|
| Bradesco | https://wspf.banco.bradesco/wsValidadorUniversal/Content/Pdf/Layout_API_PIX.pdf e https://banco.bradesco/pix/assets/docs/api_pix_200.pdf | Manual em PDF com webhook, erros RFC 7807 (desde a versão 05) e geração de imagem do QR Code |
| Sicredi | https://developers.sicredi.com.br/public/reference/cob e https://www.sicredi.com.br/media/produtos/filer_public/2026/01/13/guia_tecnico_integracoes_apipix.pdf | Referência pública da API (sem login) + guia técnico de jan/2026; tem consulta de webhooks própria |
| Ailos | https://www.AILOS.coop.br/wp-content/uploads/2023/08/Documentacao-API-de-Pix-Cobranca-Desenvolvedor-3.4-V.Site_.pdf | Documentação v3.4 em PDF (2023), com webhook e imagem do QR Code |
| Cielo | https://developercielo.github.io/en/manual/apipix | Manual público da API Pix no padrão BACEN |
| Banrisul | https://developers.banrisul.com.br/ e https://lp.banrisul.com.br/bdg/link/midias/49205_Manual-Pix-Cobranca-para-Recebedores.pdf | Location própria (`.../pix/qrcode/v2/...`) aparece em material público |
| Banco do Nordeste | https://portal.dev.bnb.gov.br | Roteiro de homologação de jun/2026 (cob, webhook, consultas) |

## A conferir (segunda varredura)

| Banco | Pista | O que falta saber |
|---|---|---|
| Banestes | Portal https://desenvolvedores.banestes.com.br/api-portal/ (citado por integrador) | Se a referência da API Pix abre sem conta |
| BS2 | Documentação pública em https://devs.bs2.com/docs/direct-pix | Se segue o padrão /cob do BACEN ou é API própria (o webhook tem formato próprio) |
| BTG Pactual | https://developer.btgpactual.com | Se a doc de recebimento Pix é pública |

## Portal oficial existe, mas é difícil de ler daqui

| Banco | Problema |
|---|---|
| Banco do Brasil | Portal não entrega texto nem a um navegador automatizado (pesquisa em `bb.json`, confiança baixa) |
| Sicoob | Portal bloqueado a partir do ambiente de pesquisa (`sicoob.json`, confiança baixa) |
| Santander | API Pix no padrão BACEN, mas a especificação só aparece para empresas com contrato (adesão no Portal do Desenvolvedor) |
| Itaú | Nenhuma documentação pública da API Pix encontrada |
| C6 Bank | Credenciais e documentação depois de cadastro no portal |
| BTG Pactual | developer.btgpactual.com (a conferir) |

Para estes, o caminho é alguém com acesso abrir a documentação e colar os trechos no formato de `FORMATO.md`.

## Fora do escopo

- **Nubank (Nu Empresas)**: oferece Pix Cobrança pelo app e link de pagamento, mas não há API pública para terceiros.

- **Asaas, Cora, Mercado Pago, Celcoin** (gateways e bancos com API própria): têm Pix por API, mas não no padrão /cob do BACEN. Dariam outro tipo de emulador.
- **Caixa**: recebe Pix por QR Code na arrecadação, registrado via API própria ou CNAB 750; não encontrei a API Pix padrão BACEN.
- **Unicred**: relato antigo de que não oferecia API Pix (conferir antes de descartar de vez).
