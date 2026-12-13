import { handleSubmit } from '../_shared/handlers.ts';
import { serviceClient, rpcOf, env, origin } from '../_shared/wire.ts';

const db = serviceClient();
Deno.serve((req: Request) => handleSubmit(req, {
  rpc: rpcOf(db), identityKey: env('IDENTITY_KEY'), origin: origin(),
  // تنبيه فوري: نوقظ دالة الإرسال دون انتظار (وpg_cron يلتقط ما فات كل دقيقة)
  after: () => {
    const p = fetch(`${env('SUPABASE_URL')}/functions/v1/dispatch`, { method: 'POST', headers: { 'x-dispatch-secret': env('DISPATCH_SECRET'), 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
    (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(p);
  },
}));
