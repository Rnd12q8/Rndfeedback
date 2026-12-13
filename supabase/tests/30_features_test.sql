-- اختبارات 0005_features.sql — تُشغَّل بعد 10 و20 (و0002 و0005 مطبّقة)
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;

-- ---------- تجهيز: طلب موجّه للإدارتين 3 و8 ----------
select test.as_user(null, 'service_role');
select id from public.submit_request(
  '{"type":"complaint","category":"تقني","is_sensitive":false,"scope":"depts","body":"طلب اختبار المرفقات","who":"employee","identity_disclosed":false,"dept_ids":[3,8]}'::jsonb,
  '\xbb01'::bytea) \gset f_
select set_config('t.fid', :'f_id', false);
reset role;

-- ---------- المرفقات ----------
select test.as_user(null, 'service_role');
do $$
declare t record; fid uuid; req uuid := (select id from public.requests where track_hash = '\xbb01');
begin
  select * into t from public.attach_target('\xbb01'::bytea);
  perform test.assert(t.id = req and not t.closed and t.n = 0, 'رمز صحيح: الهدف معروف والمرفقات صفر');
  perform test.assert((select count(*) from public.attach_target('\xbadbad'::bytea)) = 0, 'رمز خاطئ لا يعيد هدفاً');
  perform test.assert(test.errs(format($q$select public.attach_register(%L, 'r/x.pdf', 'application/pdf', 10)$q$, req), '23514'), 'PDF مرفوض (قد يحمل اسم كاتبه)');
  perform test.assert(test.errs(format($q$select public.attach_register(%L, 'r/big.jpg', 'image/jpeg', 4000000)$q$, req), '23514'), 'ملف أكبر من 3MB مرفوض');
  for i in 1..5 loop perform public.attach_register(req, 'r/' || i || '.jpg', 'image/jpeg', 1000 + i); end loop;
  perform test.assert(test.errs(format($q$select public.attach_register(%L, 'r/6.jpg', 'image/jpeg', 10)$q$, req), '54000'), 'الحد الأقصى 5 صور');
  perform test.assert((select count(*) from public.audit_log where action = 'file_added' and request_id = req) = 5, 'كل مرفق مسجّل في التدقيق');
  perform test.assert((public.track_request('\xbb01'::bytea)->>'files')::int = 5, 'التتبّع يعيد عدد المرفقات فقط');
end $$;
reset role;

-- لا أحد يستدعي دوال المرفقات من الواجهة
select test.as_user(null, 'anon');
do $$ begin
  perform test.assert(test.denied('select * from public.attach_target(''\x01''::bytea)'), 'الزائر لا يستدعي attach_target');
  perform test.assert(test.denied('select public.file_path(gen_random_uuid())'), 'الزائر لا يقرأ مسار الملف');
  perform test.assert(test.denied('select count(*) from public.request_files'), 'الزائر لا يقرأ جدول الملفات');
end $$;
reset role;
select test.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  perform test.assert(test.denied('select public.attach_register(gen_random_uuid(), ''x'', ''image/png'', 1)'), 'المدير لا يسجّل ملفاً مباشرة');
  perform test.assert(test.denied('select path from public.request_files'), 'عمود المسار محجوب حتى عن المدير');
  perform test.assert(test.cnt('select id from public.request_files') = 5, 'المدير يرى الملفات الخمسة (بياناتها الوصفية)');
end $$;
reset role;

-- ممثل الإدارة: لا يرى الملفات قبل التحويل، ويراها بعده فقط لإدارته
select test.as_user('00000000-0000-0000-0000-0000000000b1');
do $$ begin perform test.assert(test.cnt('select id from public.request_files') = 0, 'قبل التحويل لا يرى ممثل الإدارة الملفات'); end $$;
reset role;
select test.as_user('00000000-0000-0000-0000-0000000000a1');
select public.forward_request(:'f_id'::uuid, array[3]::smallint[], 'للإفادة');
reset role;
select test.as_user('00000000-0000-0000-0000-0000000000b1');
do $$ begin perform test.assert(test.cnt('select id from public.request_files') = 5, 'بعد التحويل يرى ممثل الإدارة 3 الملفات'); end $$;
reset role;
select test.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin perform test.assert(test.cnt('select id from public.request_files') = 0, 'ممثل إدارة 8 (غير محوّل إليها) لا يرى شيئاً'); end $$;
reset role;
select test.as_user('00000000-0000-0000-0000-0000000000c1');
do $$ begin perform test.assert(test.cnt('select id from public.request_files') = 0, 'مسؤول الحساس لا يرى ملفات غير الحساس'); end $$;
reset role;

-- ---------- تاريخ الحل ----------
select test.as_user('00000000-0000-0000-0000-0000000000a1');
update public.requests set status = 'resolved' where id = :'f_id'::uuid;
do $$ begin
  perform test.assert((select resolved_at is not null from public.requests where id = current_setting('t.fid')::uuid), 'تاريخ الحل يُسجَّل عند الحل');
end $$;
update public.requests set status = 'in_review' where id = :'f_id'::uuid;
do $$ begin
  perform test.assert((select resolved_at is null from public.requests where id = current_setting('t.fid')::uuid), 'إعادة الفتح تمسح تاريخ الحل');
end $$;
update public.requests set status = 'resolved' where id = :'f_id'::uuid;
reset role;

-- ---------- التقييم ----------
select test.as_user(null, 'service_role');
do $$
declare j jsonb;
begin
  perform test.assert(public.track_rate('\xbb01'::bytea, 5, 'شكراً') = true, 'التقييم بعد الحل ينجح');
  perform test.assert((public.track_request('\xbb01'::bytea)->>'rated')::boolean, 'التتبّع يعرض أن الطلب قُيّم');
  perform test.assert(test.errs($q$select public.track_rate('\xbb01'::bytea, 4, null)$q$, '23505'), 'لا يُقيَّم مرتين');
  perform test.assert(test.errs($q$select public.track_rate('\xbb01'::bytea, 9, null)$q$, '22023'), 'تقييم خارج 1-5 مرفوض');
  perform test.assert(public.track_rate('\xbadbad'::bytea, 3, null) = false, 'رمز خاطئ لا يقيّم');
end $$;
select * from public.submit_request('{"type":"suggestion","category":"إداري","scope":"general","body":"لم يُحل بعد","who":"employee"}'::jsonb, '\xbb02'::bytea) \gset g_
do $$ begin
  perform test.assert(test.errs($q$select public.track_rate('\xbb02'::bytea, 5, null)$q$, '55000'), 'لا تقييم قبل الحل');
end $$;
reset role;
select test.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin perform test.assert(test.cnt('select request_id from public.request_feedback') = 1, 'المدير يرى التقييم'); end $$;
reset role;
select test.as_user('00000000-0000-0000-0000-0000000000b1');
do $$ begin perform test.assert(test.cnt('select request_id from public.request_feedback') = 0, 'ممثل الإدارة لا يرى أي تقييم'); end $$;
reset role;
select test.as_user(null, 'anon');
do $$ begin perform test.assert(test.denied('select * from public.request_feedback'), 'الزائر لا يقرأ التقييمات'); end $$;
reset role;

-- ---------- تذكير الإدارات (بلا تصعيد) ----------
select test.as_user(null, 'service_role');
select id from public.submit_request('{"type":"complaint","category":"إداري","scope":"depts","body":"للتذكير","who":"employee","dept_ids":[3,8]}'::jsonb, '\xbb03'::bytea) \gset h_
reset role;
select test.as_user('00000000-0000-0000-0000-0000000000a1');
select public.forward_request(:'h_id'::uuid, array[3,8]::smallint[], null);
reset role;
-- نجعل التحويل قديماً (6 أيام) ونفرّغ إشعارات اليوم
update public.request_depts set forwarded_at = now() - interval '6 days' where request_id = :'h_id'::uuid;
-- الإدارة 8 سلّمت: لا تُذكَّر
update public.request_depts set status = 'delivered', delivered_at = now() where request_id = :'h_id'::uuid and dept_id = 8;
delete from public.notifications; delete from public.outbox;
select test.as_user(null, 'service_role');
do $$
declare n int; adm int;
begin
  n := public.run_reminders();
  perform test.assert((select count(*) from public.notifications where kind = 'forwarded' and title like 'تذكير%') = 1, 'تذكير واحد فقط (للإدارة 3 التي لم تسلّم)');
  perform test.assert((select user_id from public.notifications where title like 'تذكير: طلب%بانتظار تسليم%') = '00000000-0000-0000-0000-0000000000b1', 'التذكير لممثل الإدارة 3 نفسها');
  select count(*) into adm from public.notifications where user_id in ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2') and title like '%بانتظار تسليم%';
  perform test.assert(adm = 0, 'لا تصعيد: المسؤولون لا يتلقّون تذكير الإدارة');
  perform test.assert((select count(*) from public.audit_log where action = 'dept_reminder') = 1, 'التذكير مسجّل في التدقيق');
  delete from public.notifications;
  perform public.run_reminders();
  perform test.assert((select count(*) from public.notifications where title like '%بانتظار تسليم%') = 0, 'لا تكرار قبل مرور يومين');
end $$;
reset role;

do $$ begin raise notice 'نجحت اختبارات 0005 كلها'; end $$;
