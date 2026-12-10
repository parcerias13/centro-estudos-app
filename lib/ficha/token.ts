// Token pessoal do link da ficha. SÓ SERVIDOR. Na base de dados guarda-se
// apenas o SHA-256 em hex (token_hash); o token em claro só existe no link.
import { randomBytes, createHash } from 'node:crypto';

export function gerarToken(): string {
  return randomBytes(32).toString('base64url'); // 43 caracteres
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function formatoTokenValido(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}
