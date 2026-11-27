import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;

/**
 * Encrypts TapGro-own OAuth tokens at rest.
 * Key source: SOCIAL_TOKEN_ENCRYPTION_KEY, else CUSTOMER_JWT_KEY / ADMIN_JWT_KEY.
 */
@Injectable()
export class SocialTokenCrypto {
  constructor(private readonly config: ConfigService) {}

  encrypt(plain: string): string {
    if (!plain) return '';
    const key = this.key();
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv(ALGO, key, iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
  }

  decrypt(payload: string): string {
    if (!payload) return '';
    const [ivHex, tagHex, dataHex] = payload.split(':');
    if (!ivHex || !tagHex || !dataHex) {
      throw new Error('Invalid encrypted token payload');
    }
    const key = this.key();
    const decipher = createDecipheriv(ALGO, key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]).toString('utf8');
  }

  private key(): Buffer {
    const raw =
      this.config.get<string>('SOCIAL_TOKEN_ENCRYPTION_KEY') ||
      this.config.get<string>('CUSTOMER_JWT_KEY') ||
      this.config.get<string>('ADMIN_JWT_KEY') ||
      'tapgro-dev-social-token-key';
    return createHash('sha256').update(raw).digest();
  }
}
