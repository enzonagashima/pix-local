# Pesquisa dos perfis de banco

Cada banco foi pesquisado por um agente separado, com a regra: **só vira comportamento o que está na documentação oficial do banco**. Os arquivos `.json` guardam a pesquisa bruta, com a confiança de cada achado.

| Banco | Situação | Como a documentação foi lida |
|---|---|---|
| Efí | **Perfil `efi` implementado** | dev.efipay.com.br pelo WebFetch; os pontos principais conferidos de novo à mão |
| Inter | **Perfil `inter` implementado** | developers.inter.co é montado por JavaScript: lido num navegador de verdade, direto da referência oficial (o `inter.json` do agente, só com fontes de terceiros, ficou superado) |
| Banco do Brasil | Pendente | o portal não entrega texto nem a um navegador automatizado; `bb.json` só tem fontes de terceiros (confiança baixa) |
| Sicoob | Pendente | developers.sicoob.com.br bloqueado a partir do ambiente de pesquisa; `sicoob.json` só tem fontes de terceiros (confiança baixa) |

Para fechar BB e Sicoob basta alguém abrir a referência da API Pix de cada um, copiar os trechos de cada aspecto do `FORMATO.md` e conferir os achados de confiança baixa.
