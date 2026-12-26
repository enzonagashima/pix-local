# Pix Local: onde estamos e para onde vamos

Revisão de 26/12/2026.

## Resumo

O produto funciona e tem um diferencial real (perfis de banco com fonte oficial), mas **ainda não existe para ninguém além de nós**: o repositório não está no GitHub. O próximo passo mais valioso não é código, é publicar.

## Onde estamos

| Área | Estado |
|---|---|
| Núcleo da API Pix | `/cob`, `/pix`, devolução, `/webhook`, OAuth2 com escopos, BR Code com CRC16, payload JWS, painel, simulação (pagar, relógio, reset) |
| Fidelidade à spec | Toda resposta validada contra o OpenAPI oficial; 7 defeitos da spec documentados (D4 a D9) |
| Perfis de banco | `bacen`, `efi`, `inter`, cada diferença com link da doc oficial |
| Testes | 76 (unidade, contrato, webhook HTTP real, perfis) |
| Código | ~1.900 linhas em `src/`, ~950 em `test/`, 12 commits locais |
| Documentação | README, diário com 15 decisões, página HTML do caminho das decisões, pesquisa de 4 bancos, lista de candidatos |
| Comunidade | Comentário na issue do CPF, issue + PR de uma linha (`cobs` → `pix`) abertos no `bacen/pix-api` |
| Distribuição | **Nenhuma**: sem repositório público, sem imagem Docker publicada, sem pacote npm |

## Onde queremos chegar

**Meta:** ser a ferramenta que alguém instala na primeira hora de uma integração Pix, e o repositório que um recrutador abre e entende em 2 minutos.

### v0.1: lançar (próximo passo)
- [ ] Criar `enzonagashima/pix-local` (público, vazio) e subir os commits
- [ ] Ver o CI verde no GitHub (o job do Docker nunca rodou numa máquina com daemon)
- [ ] Publicar a imagem no GitHub Container Registry, para `docker run ghcr.io/enzonagashima/pix-local`
- [ ] Fixar o repositório no perfil e adicioná-lo à tabela de projetos do README do perfil
- [ ] Post no LinkedIn contando o método (spec como juiz, defeitos achados, perfis de banco), com link para o repositório

### v0.2: mais bancos
- [ ] Bradesco, Sicredi e Banrisul (doc oficial pública; mesmo processo de um agente por banco)
- [ ] Ailos, Cielo, Banco do Nordeste
- [ ] BB e Sicoob se alguém com acesso colar a doc
- [ ] Atualizar a spec da 2.11.0-rc1 para a 2.11.0 final

### v0.3: realismo
- [ ] Limites de taxa por perfil (`PIX_LOCAL_LIMITES=on`, resposta 429)
- [ ] `gnExtras` da Efí no webhook; chave telefone sem "+" no Inter
- [ ] Cobrança com vencimento (`cobv`), o próximo fluxo mais usado
- [ ] Cenários de caos: webhook atrasado, duplicado, fora de ordem

### Depois
- Pacote npm (`npx pix-local`) para quem não usa Docker
- Pix Automático (`rec`/`cobr`), que está crescendo
- Site de documentação a partir do README e do diário

## Riscos

- **Concorrência:** já existem projetos parecidos (ex.: pix-bancada, pix-mock). Nosso diferencial é a fidelidade comprovada e os perfis com fonte; ele precisa estar visível no README e no post.
- **Documentação dos bancos muda:** cada mania tem a data em que foi conferida; vale reconferir a cada versão.
- **Manutenção:** quanto mais perfis, mais coisa para manter. Por isso a regra de só emular o que tem fonte oficial.

## Como medir

Estrelas e forks no GitHub, downloads da imagem, issues abertas por outras pessoas, e se o PR no `bacen/pix-api` for aceito.
