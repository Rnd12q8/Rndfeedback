import { handleTrack } from '../_shared/handlers.ts';
import { serviceClient, rpcOf, origin } from '../_shared/wire.ts';

const db = serviceClient();
Deno.serve((req: Request) => handleTrack(req, { rpc: rpcOf(db), origin: origin() }));
