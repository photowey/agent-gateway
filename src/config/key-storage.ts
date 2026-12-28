import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export type EncryptedKey = {
  encryption_key_id: string;
  ciphertext: Uint8Array;
  nonce: Uint8Array;
  auth_tag: Uint8Array;
};

export class StorageError extends Error {}

export function createKeyStorage(key: Uint8Array) {
  const keyId = createHash('sha256').update(key).digest('hex');

  function additionalData(upstreamId: string) {
    return Buffer.from('agent-gateway:upstream-api-key:v1:' + upstreamId, 'utf8');
  }

  return {
    encrypt(upstreamId: string, apiKey: string): EncryptedKey {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(additionalData(upstreamId));
      const ciphertext = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
      return { encryption_key_id: keyId, ciphertext, nonce, auth_tag: cipher.getAuthTag() };
    },
    decrypt(upstreamId: string, record: EncryptedKey) {
      if (record.encryption_key_id !== keyId) {
        throw new StorageError('An upstream API key was encrypted with a different master key. Restore the matching gateway key database.');
      }
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, record.nonce, { authTagLength: 16 });
        decipher.setAAD(additionalData(upstreamId));
        decipher.setAuthTag(record.auth_tag);
        return Buffer.concat([decipher.update(record.ciphertext), decipher.final()]).toString('utf8');
      } catch {
        throw new StorageError('Could not verify the encrypted upstream API key');
      }
    },
  };
}
