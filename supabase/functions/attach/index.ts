import { handleAttach } from '../_shared/handlers.ts';
import { serviceClient, rpcOf, origin } from '../_shared/wire.ts';

const db = serviceClient();
const bucket = () => db.storage.from('attachments');
Deno.serve((req: Request) => handleAttach(req, {
  rpc: rpcOf(db), origin: origin(), newId: () => crypto.randomUUID(),
  put: async (path, bytes, mime) => !(await bucket().upload(path, bytes, { contentType: mime, upsert: false })).error,
  remove: async (path) => { await bucket().remove([path]); },
}));
