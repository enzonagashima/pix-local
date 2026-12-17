import { createSign, generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto';

const b64url = (input: Buffer | string) => Buffer.from(input).toString('base64url');

/**
 * O payload do QR Code dinâmico é servido como JWS (RFC 7515), assinado pelo PSP.
 * O emulador gera uma chave RSA nova a cada inicialização e publica a parte pública em JWKS.
 */
export class JwsSigner {
  readonly kid = randomUUID();
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;

  constructor(private readonly jwksUrl: string) {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    this.privateKey = privateKey;
    this.publicKey = publicKey;
  }

  sign(payload: unknown): string {
    const header = { alg: 'RS256', typ: 'JOSE', kid: this.kid, jku: this.jwksUrl };
    const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
    const signature = createSign('RSA-SHA256').update(signingInput).sign(this.privateKey);
    return `${signingInput}.${b64url(signature)}`;
  }

  jwks() {
    return { keys: [{ ...this.publicKey.export({ format: 'jwk' }), kid: this.kid, use: 'sig', alg: 'RS256' }] };
  }
}
