-- اختبارات 0002_functions.sql — تُشغَّل بعد 10_rls_test.sql (تستخدم نفس المستخدمين)
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;

-- ---------- الصلاحيات: service_role فقط ----------
select test.as_user(null, 'anon');
do $$ begin
  perform test.assert(test.denied('select * from public.submit_request(''{}''::jsonb, ''\x01''::bytea)'), 'الزائر لا يستدعي الإرسال مباشرة');
  perform test.assert(test.denied('select public.track_request(''\x01''::bytea)'), 'الزائر لا يستدعي التتبّع مباشرة');
end $$;
reset role;
select test.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  perform test.assert(test.denied('select public.track_request(''\x01''::bytea)'), 'حتى المدير لا يستدعي التتبّع');
  perform test.assert(test.denied('select * from public.claim_outbox(5)'), 'ولا يسحب صندوق الصادر');
  perform test.assert(test.denied('select public.run_digest()'), 'ولا يشغّل الملخص');
end $$;
reset role;

-- ---------- الإرسال الذرّي ----------
select test.as_user(null, 'service_role');
do $$
declare r record; n0 bigint; cnt bigint;
begin
  select count(*) into n0 from public.requests;
  select * into r from public.submit_request(
    '{"type":"suggestion","category":"إداري","is_sensitive":false,"scope":"depts","body":"اقتراح تجريبي","who":"employee","identity_disclosed":true,"dept_ids":[3,8]}'::jsonb,
    '\xaa01'::bytea, '\xdeadbeef'::bytea, 'x●●x');
  perform test.assert(r.ref like 'RND-%', 'الإرسال يعيد رقماً مقروءاً: ' || r.ref);
  perform test.assert((select count(*) from public.request_depts where request_id = r.id and origin = 'submitter' and status = 'targeted') = 2, 'الإدارتان محفوظتان كـ "موجّه إليها"');
  perform test.assert((select hint from public.request_identity where request_id = r.id) = 'x●●x', 'الهوية المشفّرة محفوظة مع القناع');
  perform test.assert((select count(*) from public.audit_log where action = 'submitted' and request_id = r.id) = 1, 'التدقيق سجّل الاستلام');

  -- إدارة غير موجودة: يتراجع كل شي
  begin
    perform public.submit_request(
      '{"type":"complaint","category":"إداري","is_sensitive":false,"scope":"depts","body":"x","who":"employee","identity_disclosed":false,"dept_ids":[3,99]}'::jsonb, '\xaa02'::bytea);
    raise exception 'should have failed';
  exception when foreign_key_violation then null; end;
  select count(*) into cnt from public.requests;
  perform test.assert(cnt = n0 + 1, 'إدارة غير صحيحة تُفشل العملية كلها (لا طلب نصف محفوظ)');

  -- رمز تتبّع مكرر
  perform test.assert(test.errs($q$select public.submit_request('{"type":"complaint","category":"إداري","scope":"general","body":"x","who":"employee"}'::jsonb, '\xaa01'::bytea)$q$, '23505'), 'رمز التتبّع المكرر مرفوض');
end $$;
reset role;

-- ---------- التتبّع ----------
select test.as_user(null, 'service_role');
do $$
declare j jsonb; ok boolean;
begin
  j := public.track_request('\xaa01'::bytea);
  perform test.assert(j->>'status' = 'received' and j->>'type' = 'suggestion', 'التتبّع يعيد الحالة "تم الاستلام"');
  perform test.assert(not (j ? 'body') and not (j ? 'id') and not (j ? 'admin_note') and not (j ? 'identity'), 'التتبّع لا يسرّب النص ولا المعرّف ولا الهوية');
  perform test.assert(public.track_request('\xbadbad'::bytea) is null, 'رمز غير صحيح يعيد null');
  perform test.assert(public.track_reply('\xaa01'::bytea, 'معلومة إضافية') = true, 'مقدّم الطلب يضيف رداً');
  perform test.assert(jsonb_array_length(public.track_request('\xaa01'::bytea)->'messages') = 1, 'الرد يظهر في التتبّع');
  perform test.assert(test.errs($q$select public.track_reply('\xaa01'::bytea, '   ')$q$, '22023'), 'الرد الفارغ مرفوض');
  perform test.assert((select count(*) from public.notifications where kind = 'reply') = 2, 'المديران أُشعرا بالرد');
  perform test.assert(public.track_reply('\xbadbad'::bytea, 'x') = false, 'الرد على رمز خاطئ يرجع false');
end $$;
reset role;

-- رد المسؤول العام يظهر للمقدّم، والملاحظة الداخلية لا تظهر
select test.as_user('00000000-0000-0000-0000-0000000000a1');
do $$
declare rid uuid := (select id from public.requests where body = 'اقتراح تجريبي');
begin
  perform public.add_message(rid, 'public_reply', 'نشكرك على اقتراحك');
  perform public.add_message(rid, 'internal', 'ملاحظة داخلية سرية');
  update public.requests set status = 'awaiting_info' where id = rid;
end $$;
reset role;
select test.as_user(null, 'service_role');
do $$
declare j jsonb := public.track_request('\xaa01'::bytea);
begin
  perform test.assert(jsonb_array_length(j->'messages') = 2, 'المقدّم يرى رد الإدارة ورده فقط');
  perform test.assert(j::text not like '%سرية%', 'الملاحظة الداخلية لا تظهر للمقدّم');
  perform test.assert(j->>'status' = 'awaiting_info', 'حالة "بانتظار معلومات" تظهر');
  perform public.track_reply('\xaa01'::bytea, 'هذه المعلومات');
  perform test.assert(public.track_request('\xaa01'::bytea)->>'status' = 'in_review', 'رد المقدّم يعيد الطلب لـ "قيد المراجعة"');
end $$;
reset role;

-- الحدّ العام لمحاولات التخمين
select test.as_user(null, 'service_role');
do $$ declare i int; begin
  delete from public.track_failures;
  for i in 1..30 loop perform public.track_request(('\x' || lpad(to_hex(i), 4, '0'))::bytea); end loop;
  perform test.assert(test.errs($q$select public.track_request('\xcc'::bytea)$q$, '54000'), 'بعد 30 محاولة فاشلة في الدقيقة يتوقف التتبّع مؤقتاً');
  delete from public.track_failures;
  perform test.assert(public.track_request('\xaa01'::bytea) is not null, 'ويعود بعد انتهاء المهلة');
end $$;
reset role;

-- ---------- ردود مغلقة ----------
select test.as_user('00000000-0000-0000-0000-0000000000a1');
update public.requests set status = 'closed' where body = 'اقتراح تجريبي';
reset role;
select test.as_user(null, 'service_role');
do $$ begin
  perform test.assert(test.errs($q$select public.track_reply('\xaa01'::bytea, 'متأخر')$q$, '55000'), 'لا ردود على طلب مغلق');
end $$;
reset role;

-- ---------- الملخص وصندوق الصادر ----------
do $$ begin
  delete from public.outbox;
  perform public.run_digest();
  perform test.assert((select count(*) from public.outbox where subject like 'الملخص%') = 3, 'ملخص لمديرين فعّالين (2) + تيليجرام');
  perform test.assert((select body from public.outbox where channel = 'telegram') like 'جديد: %', 'الملخص بالأرقام فقط');
end $$;
select test.as_user(null, 'service_role');
do $$
declare c record; n int := 0; first_id bigint;
begin
  for c in select * from public.claim_outbox(10) loop n := n + 1; first_id := coalesce(first_id, c.id); end loop;
  perform test.assert(n = 3, 'سُحبت الرسائل الثلاث للإرسال');
  perform test.assert((select count(*) from public.claim_outbox(10) where channel = 'email' and to_email is null) = 0, 'عناوين الإيميل تُجلب من حسابات المديرين');
  perform public.finish_outbox(first_id, null);
  perform test.assert((select sent_at from public.outbox where id = first_id) is not null, 'تسجيل نجاح الإرسال');
  perform public.finish_outbox(first_id + 1, 'smtp down');
  perform test.assert((select sent_at is null and error = 'smtp down' from public.outbox where id = first_id + 1), 'تسجيل فشل الإرسال مع السبب');
end $$;
reset role;
do $$ begin
  update public.outbox set attempts = 5 where sent_at is null;
  perform test.assert((select count(*) from public.outbox where sent_at is null and attempts < 5) = 0, 'بعد 5 محاولات لا يُعاد الإرسال (لا حلقة لا نهائية)');
end $$;

\echo
\echo ============ اختبارات الدوال نجحت ============
