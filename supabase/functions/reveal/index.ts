import { handleReveal } from '../_shared/handlers.ts';
import { serviceClient, userOf, profileOf, auditOf, env, origin } from '../_shared/wire.ts';

const db = serviceClient();
Deno.serve((req: Request) => handleReveal(req, {
  origin: origin(), identityKey: env('IDENTITY_KEY'),
  getUser: userOf(db), getProfile: profileOf(db), audit: auditOf(db) as never,
  getSetting: async (k) => (await db.from('settings').select('value').eq('key', k).maybeSingle()).data?.value,
  getRequest: async (id) => (await db.from('requests').select('id, is_sensitive, identity_disclosed, track_hash').eq('id', id).maybeSingle()).data,
  getIdentity: async (id) => (await db.from('request_identity').select('ciphertext').eq('request_id', id).maybeSingle()).data,
}));
