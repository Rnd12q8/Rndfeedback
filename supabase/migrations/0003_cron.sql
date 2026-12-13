-- =====================================================================
--  الجدولة (Supabase فقط: تتطلب pg_cron و pg_net). تُطبَّق بعد ضبط أسرار المشروع.
--  تذكير ملخّص يومي + تذكير الطلبات غير المفتوحة + تفريغ صندوق الصادر كل دقيقة.
--  قبل التشغيل نخزّن عنوان الدالة والسر في Vault:
--    select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/dispatch', 'dispatch_url');
--    select vault.create_secret('<DISPATCH_SECRET>', 'dispatch_secret');
-- =====================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- تفريغ الصادر كل دقيقة (فقط إن وُجد شي ينتظر)
select cron.schedule('outbox-dispatch', '* * * * *', $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'dispatch_url'),
    headers := jsonb_build_object('content-type', 'application/json',
                                  'x-dispatch-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'dispatch_secret')),
    body    := '{}'::jsonb)
  where exists (select 1 from public.outbox where sent_at is null and attempts < 5)
$$);

-- تذكير بالطلبات التي لم تُفتح (كل ساعة)
select cron.schedule('reminders', '0 * * * *', $$ select public.run_reminders() $$);

-- الملخص اليومي 7:00 بتوقيت الكويت = 04:00 UTC
select cron.schedule('daily-digest', '0 4 * * *', $$ select public.run_digest() $$);
-- الملخص الأسبوعي نفسه كل أحد
select cron.schedule('weekly-digest', '5 4 * * 0', $$ select public.run_digest() $$);
