import { handleDispatch, type OutRow } from '../_shared/handlers.ts';
import { serviceClient, env, origin } from '../_shared/wire.ts';

const db = serviceClient();
Deno.serve((req: Request) => handleDispatch(req, {
  secret: env('DISPATCH_SECRET'), origin: origin(), appUrl: env('APP_URL'),
  claim: async (n) => ((await db.rpc('claim_outbox', { p_limit: n })).data ?? []) as OutRow[],
  finish: async (id, error) => { await db.rpc('finish_outbox', { p_id: id, p_error: error }); },
  telegram: async (text) => {
    const r = await fetch(`https://api.telegram.org/bot${env('TELEGRAM_BOT_TOKEN')}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: env('TELEGRAM_CHAT_ID'), text, disable_web_page_preview: true }),
    });
    if (!r.ok) throw new Error(`telegram ${r.status}`);
  },
  email: async (to, subject, html) => {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env('RESEND_API_KEY')}` },
      body: JSON.stringify({ from: env('MAIL_FROM'), to, subject, html }),
    });
    if (!r.ok) throw new Error(`resend ${r.status}`);
  },
}));
