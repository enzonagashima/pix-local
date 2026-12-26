import type { ErrorObject } from 'ajv';
import { compilar, especificacao } from '../src/spec.js';

/**
 * Teste de contrato: confere uma resposta contra o que a especificação OFICIAL do BACEN
 * declara para aquela operação e aquele status. Status não documentado também falha.
 *
 * Desvio declarado (ver docs/DECISOES.md, D4): a spec marca `location` como `format: uri`,
 * mas os exemplos oficiais e os PSPs reais devolvem a URL SEM esquema (ex.: pix.example.com/qr/v2/...).
 * O emulador segue o comportamento real, e só essa regra é ignorada aqui.
 */
const DESVIOS_DECLARADOS = (e: ErrorObject, rota: string) =>
  // D4: location sem esquema, como nos exemplos oficiais
  (e.keyword === 'format' && e.params.format === 'uri' && /\/location$/.test(e.instancePath)) ||
  // D9: CobsConsultadas exige `idCob`, campo que não é definido em nenhum lugar da spec
  (e.keyword === 'required' && e.params.missingProperty === 'idCob' && /^\/cobs\/\d+$/.test(e.instancePath)) ||
  // D18: DadosRecebedor põe logradouro/cidade/uf/cep como obrigatórios na RAIZ da cobv, não dentro de
  // `recebedor` (nenhum exemplo oficial faz isso; todos os exemplos põem o endereço dentro de recebedor)
  (e.keyword === 'required' && ['logradouro', 'cidade', 'uf', 'cep'].includes(String(e.params.missingProperty)) && (e.instancePath === '' || /^\/cobs\/\d+$/.test(e.instancePath)) && rota.startsWith('/cobv')) ||
  // D9: PixConsultados exige `cobs`, mas a propriedade (e o exemplo oficial) é `pix`
  (e.keyword === 'required' && e.params.missingProperty === 'cobs' && e.instancePath === '' && rota === '/pix');

type Obj = Record<string, unknown>;

/**
 * Segundo desvio declarado (D7): GET /cob, /pix e /webhook não documentam o 400, mas o catálogo
 * de erros da própria spec define CobConsultaInvalida e PixConsultaInvalida para parâmetros inválidos.
 * Aceitamos 400 nessas listagens desde que o corpo respeite o schema Problema.
 */
const LISTAGENS_COM_400 = new Set(['GET /cob', 'GET /pix', 'GET /webhook']);

function resolver(no: Obj): Obj {
  const ref = no.$ref as string | undefined;
  if (!ref) return no;
  const partes = ref.replace('#/', '').split('/');
  let atual: unknown = especificacao();
  for (const p of partes) atual = (atual as Obj)[p];
  return resolver(atual as Obj);
}

export function validarContrato(metodo: string, rota: string, status: number, corpo: unknown): string[] {
  const operacao = especificacao().paths[rota]?.[metodo.toLowerCase()] as Obj | undefined;
  if (!operacao) return [`Operação ${metodo} ${rota} não existe na especificação`];
  const respostas = operacao.responses as Obj;
  let resposta = respostas[String(status)] as Obj | undefined;
  if (!resposta && status === 400 && LISTAGENS_COM_400.has(`${metodo.toUpperCase()} ${rota}`)) {
    resposta = { content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problema' } } } };
  }
  if (!resposta) return [`Status ${status} não está documentado para ${metodo} ${rota} (documentados: ${Object.keys(respostas).join(', ')})`];

  const conteudo = resolver(resposta).content as Obj | undefined;
  if (!conteudo) return corpo === '' || corpo === undefined || corpo === null ? [] : ['A spec não prevê corpo para esta resposta'];
  const tipo = (conteudo['application/json'] ?? conteudo['application/problem+json'] ?? Object.values(conteudo)[0]) as Obj;
  const validar = compilar(tipo.schema);
  if (validar(corpo)) return [];
  return (validar.errors ?? [])
    .filter((e) => !DESVIOS_DECLARADOS(e, rota))
    .map((e) => `${e.instancePath || '(raiz)'} ${e.message} ${JSON.stringify(e.params)}`);
}
