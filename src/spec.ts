import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import AjvModule, { type ErrorObject, type ValidateFunction } from 'ajv';
import addFormatsModule from 'ajv-formats';
import YAML from 'yaml';

/** Caminho do OpenAPI oficial do Banco Central, copiado sem alterações. */
export const SPEC_PATH = fileURLToPath(new URL('../spec/openapi.yaml', import.meta.url));

interface OpenApi {
  info: { version: string };
  components: Record<string, unknown>;
}

// ajv e ajv-formats são CommonJS: em ESM o construtor fica em `.default`.
const Ajv = AjvModule.default;
const addFormats = addFormatsModule.default;
type AjvInstance = InstanceType<typeof Ajv>;

/**
 * A spec oficial escreve alguns padrões como literal de regex JavaScript, com barras:
 * `pattern: "/^\\d{11}$/"` (CPF) e `"/^\\d{7}$/"` (código de município), 14 ocorrências, presentes da v2.11.0-rc1 à v2.11.0 final.
 * Em JSON Schema isso exige as barras no texto, e NENHUM CPF válido passaria.
 * Corrigimos só em memória, tirando as barras; o arquivo oficial continua intacto (ver DECISOES D6).
 */
export function corrigirPadroes(no: unknown): number {
  let corrigidos = 0;
  if (Array.isArray(no)) {
    for (const item of no) corrigidos += corrigirPadroes(item);
  } else if (no && typeof no === 'object') {
    const obj = no as Record<string, unknown>;
    const padrao = obj.pattern;
    if (typeof padrao === 'string' && padrao.length > 2 && padrao.startsWith('/') && padrao.endsWith('/')) {
      obj.pattern = padrao.slice(1, -1);
      corrigidos += 1;
    }
    for (const valor of Object.values(obj)) corrigidos += corrigirPadroes(valor);
  }
  return corrigidos;
}

let cached: { spec: OpenApi; ajv: AjvInstance } | undefined;

function load() {
  if (!cached) {
    const spec = YAML.parse(readFileSync(SPEC_PATH, 'utf8')) as OpenApi;
    corrigirPadroes(spec);
    // strict: false porque o OpenAPI usa palavras-chave que não são de JSON Schema (example, title em $ref...).
    const ajv = new Ajv({ strict: false, allErrors: true });
    addFormats(ajv);
    ajv.addSchema({ $id: 'pix', components: spec.components });
    cached = { spec, ajv };
  }
  return cached;
}

export const specVersion = (): string => load().spec.info.version;

const validators = new Map<string, ValidateFunction>();

/** Validador de um schema de `components/schemas` da especificação oficial. */
export function schema(name: string): ValidateFunction {
  const cachedValidator = validators.get(name);
  if (cachedValidator) return cachedValidator;
  const validator = load().ajv.compile({ $ref: `pix#/components/schemas/${name}` });
  validators.set(name, validator);
  return validator;
}

export interface Violacao {
  razao: string;
  propriedade: string;
}

/**
 * Converte erros do ajv em violações no formato do Banco Central.
 * `/valor/original` com prefixo `cob` vira `cob.valor.original`.
 */
export function toViolacoes(errors: ErrorObject[] | null | undefined, prefixo: string): Violacao[] {
  const vistas = new Set<string>();
  const violacoes: Violacao[] = [];
  for (const e of errors ?? []) {
    const partes = e.instancePath.split('/').filter(Boolean);
    if (e.keyword === 'required') partes.push(String(e.params.missingProperty));
    if (e.keyword === 'additionalProperties') partes.push(String(e.params.additionalProperty));
    const propriedade = [prefixo, ...partes].join('.');
    if (vistas.has(propriedade)) continue;
    vistas.add(propriedade);
    violacoes.push({ razao: `O campo ${propriedade} não respeita o _schema_.`, propriedade });
  }
  return violacoes;
}

/** Spec inteira já carregada (usada pelos testes de contrato). */
export const especificacao = (): OpenApi & { paths: Record<string, Record<string, unknown>> } =>
  load().spec as OpenApi & { paths: Record<string, Record<string, unknown>> };

/** Compila um schema qualquer da spec, reescrevendo `#/components/...` para o documento carregado. */
export function compilar(schemaDaSpec: unknown): ValidateFunction {
  const reescrito = JSON.parse(JSON.stringify(schemaDaSpec).replaceAll('"#/components/', '"pix#/components/'));
  return load().ajv.compile(reescrito);
}
