# Pesquisa dos perfis de banco

Cada banco foi pesquisado por um agente separado, com a regra: **só vira comportamento o que está na documentação oficial do banco**. Os arquivos `.json` guardam a pesquisa bruta, com a confiança de cada achado.

| Banco | Situação | Como a documentação foi lida |
|---|---|---|
| Efí | **Perfil `efi` implementado** | dev.efipay.com.br pelo WebFetch; os pontos principais conferidos de novo à mão |
| Inter | **Perfil `inter` implementado** | developers.inter.co é montado por JavaScript: lido num navegador de verdade, direto da referência oficial (o `inter.json` do agente, só com fontes de terceiros, ficou superado) |
| Bradesco | **Perfil `bradesco` implementado** | manual oficial em PDF (2.6.1, v07), lido pelo WebFetch |
| Sicredi | **Perfil `sicredi` implementado** | guia de primeiros passos e guia técnico em PDF (a referência pública é a OpenAPI do BACEN sem adaptação) |
| Cielo | **Perfil `cielo` implementado** | docs.cielo.com.br (o manual antigo avisa que foi substituído) |
| Banco do Nordeste | Pendente | portal bloqueado a partir do ambiente de pesquisa; só o limite de 100 chamadas/hora confirmado |
| Banrisul | Pendente | documentação técnica só dentro do portal, para quem tem conta |
| Ailos | Pendente | PDFs oficiais bloqueados; achados só de terceiros |
| Banco do Brasil | Pendente | o portal não entrega texto nem a um navegador automatizado; `bb.json` só tem fontes de terceiros (confiança baixa) |
| Sicoob | Pendente | developers.sicoob.com.br bloqueado a partir do ambiente de pesquisa; `sicoob.json` só tem fontes de terceiros (confiança baixa) |

Para fechar BB e Sicoob basta alguém abrir a referência da API Pix de cada um, copiar os trechos de cada aspecto do `FORMATO.md` e conferir os achados de confiança baixa.
