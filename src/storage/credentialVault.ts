import { deleteSecret, readSecret, saveSecret } from '../platform/secureStore';
import { z } from 'zod';

import type { SourceCredentials } from '../types/domain';

const credentialSchema = z.union([
  z.object({
    username: z.string(),
    password: z.string(),
  }),
  z.object({
    macAddress: z.string(),
    token: z.string().optional(),
  }),
]);

function keyFor(sourceId: string) {
  return `nexusplayer.source.${sourceId}.credentials`;
}

export async function saveCredentials(sourceId: string, credentials: SourceCredentials) {
  await saveSecret(keyFor(sourceId), JSON.stringify(credentials), { deviceOnly: true });
}

export async function loadCredentials(sourceId: string): Promise<SourceCredentials | null> {
  const stored = await readSecret(keyFor(sourceId));
  if (!stored) {
    return null;
  }

  try { const parsed = credentialSchema.safeParse(JSON.parse(stored)); return parsed.success ? parsed.data : null; }
  catch { return null; }
}

export async function deleteCredentials(sourceId: string) {
  await deleteSecret(keyFor(sourceId));
}
