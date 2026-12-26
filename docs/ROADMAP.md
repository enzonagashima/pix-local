# Pix Local: onde estamos e para onde vamos

Revisão de 26/12/2026.

## Resumo

O produto funciona, tem um diferencial real (perfis de banco com fonte oficial) e está público desde 26/12. Faltam os ajustes manuais da v0.1 (imagem pública, pin, tópicos, post) e então a v0.2: mais bancos.

## Onde estamos

| Área | Estado |
|---|---|
| Núcleo da API Pix | `/cob`, `/pix`, devolução, `/webhook`, OAuth2 com escopos, BR Code com CRC16, payload JWS, painel, simulação (pagar, relógio, reset) |
| Fidelidade à spec | Toda resposta validada contra o OpenAPI oficial; 8 defeitos da spec documentados (D4 a D9, D18) |
| Perfis de banco | `bacen`, `efi`, `inter`, `bradesco`, `sicredi`, `cielo`, cada diferença com link da doc oficial |
| Testes | 121 (unidade, contrato, webhook HTTP real, perfis, limites, caos, cobv) |
| Código | ~1.900 linhas em `src/`, ~950 em `test/`, 12 commits locais |
| Documentação | README, diário com 15 decisões, página HTML do caminho das decisões, pesquisa de 4 bancos, lista de candidatos |
| Comunidade | Comentário na issue do CPF, issue + PR de uma linha (`cobs` → `pix`) abertos no `bacen/pix-api` |
| Distribuição | Repositório público e imagem no GHCR (falta torná-la pública); sem pacote npm |

## Onde queremos chegar

**Meta:** ser a ferramenta que alguém instala na primeira hora de uma integração Pix, e o repositório que um recrutador abre e entende em 2 minutos.

### v0.1: lançar (próximo passo)
- [x] Criar `enzonagashima/pix-local` (público, vazio) e subir os commits (26/12)
- [x] Ver o CI verde no GitHub: testes, contrato e a imagem Docker subindo de verdade (26/12)
- [x] Publicar a imagem no GitHub Container Registry (workflow `publicar.yml`, a cada push na main)
- [ ] Deixar o pacote da imagem público (configuração manual no GitHub)
- [x] Adicionar o projeto ao README do perfil (texto, selo e tabela)
- [ ] Fixar o repositório no perfil e adicionar os tópicos (manual no GitHub)
- [ ] Post no LinkedIn contando o método (rascunho pronto, falta publicar)

### v0.2: mais bancos
- [x] Bradesco e Sicredi viraram perfis; Banrisul ficou pendente (doc só para clientes) (D19)
- [x] Cielo virou perfil; Ailos e Banco do Nordeste pendentes (D19)
- [ ] BB e Sicoob se alguém com acesso colar a doc
- [x] Atualizar a spec da 2.11.0-rc1 para a 2.11.0 final (D16)

### v0.3: realismo
- [x] Limites de taxa por perfil (`PIX_LOCAL_LIMITES=on`, resposta 429) (D20)
- [x] `gnExtras` da Efí no webhook; chave telefone sem "+" no Inter (D20)
- [x] Cobrança com vencimento (`cobv`), com o cálculo do Manual de Padrões (D17)
- [x] Cenários de caos: webhook atrasado, duplicado, fora de ordem (D20)

### Depois
- [ ] Pacote npm (`npx pix-local`): `package.json` pronto (bin, files); falta publicar com a conta npm
- [ ] Lotes de `cobv` (`/lotecobv`)
- [ ] Perfis pendentes (BB, Sicoob, Banrisul, Ailos, Banco do Nordeste) quando houver acesso à documentação
- Pix Automático (`rec`/`cobr`), que está crescendo
- Site de documentação a partir do README e do diário

## Riscos

- **Concorrência:** já existem projetos parecidos (ex.: pix-bancada, pix-mock). Nosso diferencial é a fidelidade comprovada e os perfis com fonte; ele precisa estar visível no README e no post.
- **Documentação dos bancos muda:** cada mania tem a data em que foi conferida; vale reconferir a cada versão.
- **Manutenção:** quanto mais perfis, mais coisa para manter. Por isso a regra de só emular o que tem fonte oficial.

## Como medir

Estrelas e forks no GitHub, downloads da imagem, issues abertas por outras pessoas, e se o PR no `bacen/pix-api` for aceito.
