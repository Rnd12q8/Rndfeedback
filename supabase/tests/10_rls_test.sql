-- اختبارات الصلاحيات وسجل التدقيق. تُشغَّل بعد 00_stub.sql و0001_schema.sql
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;

create schema test;
grant usage on schema test to public;
create table test.ids (k text primary key, v uuid);
grant select, insert on test.ids to public;

create function test.assert(cond boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok   %', msg;
end $$;
-- عدد الصفوف التي يراها الدور الحالي
create function test.cnt(q text) returns bigint language plpgsql as $$
declare n bigint; begin execute 'select count(*) from (' || q || ') x' into n; return n; end $$;
-- هل رُفض التنفيذ بـ insufficient_privilege؟
create function test.denied(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when insufficient_privilege then return true; end $$;
-- هل فشل التنفيذ بهذا الرمز؟
create function test.errs(q text, code text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return sqlstate = code; end $$;
create function test.as_user(p_uid uuid, p_role text default 'authenticated') returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), false); execute format('set role %I', p_role); end $$;
grant execute on all functions in schema test to public;

-- ---------- مستخدمون ----------
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000000a1', 'admin1@example.gov'),
 ('00000000-0000-0000-0000-0000000000a2', 'admin2@example.gov'),
 ('00000000-0000-0000-0000-0000000000a3', 'admin-off@example.gov'),
 ('00000000-0000-0000-0000-0000000000b1', 'labs@example.gov'),
 ('00000000-0000-0000-0000-0000000000b2', 'forensic@example.gov'),
 ('00000000-0000-0000-0000-0000000000b3', 'dept5@example.gov'),
 ('00000000-0000-0000-0000-0000000000c1', 'sens@example.gov'),
 ('00000000-0000-0000-0000-0000000000d1', 'noprofile@example.gov');
insert into public.profiles (user_id, full_name, role, dept_id, can_reveal, active) values
 ('00000000-0000-0000-0000-0000000000a1', 'مدير النظام', 'system_admin', null, true,  true),
 ('00000000-0000-0000-0000-0000000000a2', 'مدير النظام ٢', 'system_admin', null, false, true),
 ('00000000-0000-0000-0000-0000000000a3', 'مدير موقوف', 'system_admin', null, false, false),
 ('00000000-0000-0000-0000-0000000000b1', 'إدارة المختبرات الجنائية', 'dept_rep', 3, false, true),
 ('00000000-0000-0000-0000-0000000000b2', 'إدارة الطب الشرعي', 'dept_rep', 8, false, true),
 ('00000000-0000-0000-0000-0000000000b3', 'إدارة الرقابة النوعية', 'dept_rep', 7, false, true),
 ('00000000-0000-0000-0000-0000000000c1', 'مسؤول المسار الحساس', 'sensitive_handler', null, false, true);

do $$ begin
  perform test.assert(test.errs($q$insert into public.profiles (user_id, full_name, role) values ('00000000-0000-0000-0000-0000000000d1','x','dept_rep')$q$, '23514'),
    'ممثل إدارة بدون إدارة مرفوض (قيد قاعدة البيانات)');
end $$;

-- ---------- A) الزائر (anon) ----------
select test.as_user(null, 'anon');
do $$ begin
  perform test.assert(test.cnt('select 1 from public.departments') = 11, 'الزائر يقرأ قائمة الإدارات (11)');
  perform test.assert(test.denied('select * from public.requests'),            'الزائر لا يقرأ الطلبات');
  perform test.assert(test.denied('select * from public.audit_log'),           'الزائر لا يقرأ سجل التدقيق');
  perform test.assert(test.denied('select * from public.request_identity'),    'الزائر لا يقرأ الهويات');
  perform test.assert(test.denied('select * from public.outbox'),              'الزائر لا يقرأ صندوق الصادر');
  perform test.assert(test.denied('select * from public.dept_inbox'),          'الزائر لا يقرأ واجهة الإدارات');
  perform test.assert(test.denied('insert into public.requests (type,category,scope,body,submitter_kind,track_hash) values (''complaint'',''x'',''general'',''x'',''employee'',''\x99'')'),
                      'الزائر لا يدخل طلباً مباشرة (الإرسال عبر Edge Function فقط)');
  perform test.assert(test.denied('select public.forward_request(gen_random_uuid(), array[3::smallint])'), 'الزائر لا ينفّذ التحويل');
end $$;
reset role;

-- ---------- B) الإرسال (محاكاة Edge Function بصلاحية service_role) ----------
select test.as_user(null, 'service_role');
do $$
declare r1 uuid; r2 uuid;
begin
  insert into public.requests (type, category, is_sensitive, scope, body, submitter_kind, identity_disclosed, track_hash)
  values ('complaint', 'بيئة العمل', false, 'depts', 'الأجهزة في المعمل تتعطل كثيراً', 'employee', false, '\x01') returning id into r1;
  insert into public.requests (type, category, is_sensitive, scope, body, submitter_kind, identity_disclosed, track_hash)
  values ('complaint', 'سلوك أو مخالفة', true, 'general', 'نص حساس جداً', 'civilian', true, '\x02') returning id into r2;
  insert into public.request_depts (request_id, dept_id, origin) values (r1, 3, 'submitter'), (r1, 8, 'submitter');
  insert into public.request_identity (request_id, ciphertext, hint) values (r2, '\xdeadbeef', '2●●●●●●●●●12');
  insert into test.ids values ('r1', r1), ('r2', r2);
  perform test.assert((select count(*) from public.audit_log where action = 'submitted') = 2, 'سُجّل "تم الاستلام" لكل طلب في سجل التدقيق');
  perform test.assert((select count(*) from public.notifications where user_id = '00000000-0000-0000-0000-0000000000a1') = 2, 'المدير الأول وصله إشعاران داخل اللوحة');
  perform test.assert((select count(*) from public.notifications where user_id = '00000000-0000-0000-0000-0000000000a2') = 2, 'المدير الثاني وصله إشعاران');
  perform test.assert((select count(*) from public.notifications where user_id = '00000000-0000-0000-0000-0000000000a3') = 0, 'المدير الموقوف لا يصله شي');
  perform test.assert((select count(*) from public.outbox where channel = 'telegram') = 2, 'إشعارا تيليجرام في صندوق الصادر');
  perform test.assert((select count(*) from public.outbox where channel = 'email') = 4, 'أربعة إيميلات (مديران × طلبان)');
  perform test.assert((select count(*) from public.outbox where body like '%تتعطل%' or subject like '%تتعطل%' or body like '%حساس جداً%') = 0, 'الإشعارات لا تحتوي نص الطلب');
  perform test.assert((select count(*) from public.notifications where kind = 'new_sensitive' and urgent) = 2, 'تنبيه المسار المغلق عاجل ولا يكشف تفاصيل');
end $$;
reset role;

-- ---------- C) مدير النظام ----------
select test.as_user('00000000-0000-0000-0000-0000000000a1');
do $$
declare r1 uuid := (select v from test.ids where k = 'r1'); r2 uuid := (select v from test.ids where k = 'r2');
begin
  perform test.assert(test.cnt('select 1 from public.requests') = 1, 'المدير يرى الطلب العادي فقط (الحساس مخفي)');
  perform test.assert(test.denied('select track_hash from public.requests'), 'رمز التتبّع غير مقروء حتى للمدير');
  perform test.assert(test.denied('select * from public.request_identity'),   'الهوية المشفّرة غير مقروءة من اللوحة');
  perform test.assert(test.denied('select * from public.outbox'),             'صندوق الصادر غير مقروء من اللوحة');
  perform public.open_request(r1);
  perform test.assert((select first_opened_at from public.requests where id = r1) is not null, 'فتح الطلب يسجّل وقت الفتح');
  perform test.assert(test.errs(format('select public.open_request(%L)', r2), 'P0002'), 'المدير لا يفتح الطلب الحساس');
  perform test.assert(test.errs(format('select public.forward_request(%L, array[3::smallint])', r2), 'P0002') or
                      test.errs(format('select public.forward_request(%L, array[3::smallint])', r2), '42501'), 'الحساس لا يُحوَّل');
  perform public.forward_request(r1, array[3::smallint, 8::smallint], 'يرجى الإفادة خلال 5 أيام');
  perform test.assert((select count(*) from public.request_depts where request_id = r1 and status = 'forwarded') = 2, 'التحويل لإدارتين: كل إدارة لها مسار مستقل');
  perform test.assert((select status from public.requests where id = r1) = 'forwarded', 'حالة الطلب صارت "محوّل"');
  perform test.assert(test.errs(format('select public.forward_request(%L, array[99::smallint])', r1), '22023'), 'إدارة غير موجودة مرفوضة');
  perform test.assert(test.errs(format('select public.forward_request(%L, array[]::smallint[])', r1), '22023'), 'التحويل بلا إدارات مرفوض');
  update public.requests set status = 'in_review', priority = 'high' where id = r1;
  perform test.assert((select count(*) from public.audit_log where request_id = r1 and action in ('status_changed','priority_changed')) = 3,
                      'تغيير الحالة (محوّل ثم قيد المراجعة) والأولوية مسجّل في التدقيق');
  perform test.assert(test.denied(format('update public.requests set body = ''معدّل'' where id = %L', r1)), 'لا يستطيع تعديل نص الطلب');
  perform test.assert(test.denied(format('update public.requests set track_hash = ''\x03'' where id = %L', r1)), 'لا يستطيع تعديل رمز التتبّع');
  update public.requests set status = 'resolved' where id = r2;
end $$;
reset role;

-- المسار الحساس لم يتغيّر
do $$ begin
  perform test.assert((select status from public.requests where is_sensitive) = 'new', 'الطلب الحساس بقي كما هو بعد محاولة المدير');
  perform test.assert((select count(*) from public.audit_log where action = 'opened') = 1, 'فتح واحد فقط مسجّل (الحساس لم يُفتح)');
end $$;

select test.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  perform test.assert(test.cnt('select 1 from public.audit_log') >= 6, 'المدير يقرأ سجل التدقيق');
  perform test.assert(test.cnt('select 1 from public.settings') = 5, 'المدير يقرأ الإعدادات');
  update public.settings set value = 'false' where key = 'reveal_identity_enabled';
  perform test.assert((select value from public.settings where key = 'reveal_identity_enabled') = 'false', 'المدير يجمّد ميزة كشف الهوية');
  update public.settings set value = 'true' where key = 'reveal_identity_enabled';
  perform test.assert(test.cnt('select 1 from public.notifications') = 2, 'المدير يرى إشعاراته فقط');
  update public.notifications set read_at = now();
  perform test.assert(test.cnt('select 1 from public.notifications where read_at is not null') = 2, 'تعليم إشعاراته مقروءة');
  perform test.assert(test.denied('update public.notifications set title = ''x'''), 'لا يعدّل نص الإشعار');
end $$;
reset role;

-- ---------- D) ممثلو الإدارات ----------
select test.as_user('00000000-0000-0000-0000-0000000000b1');   -- المختبرات (3)
do $$
declare r1 uuid := (select v from test.ids where k = 'r1');
begin
  perform test.assert(test.cnt('select 1 from public.requests') = 0,           'الممثل لا يقرأ جدول الطلبات مباشرة');
  perform test.assert(test.cnt('select 1 from public.dept_inbox') = 1,         'الممثل يرى طلب إدارته فقط');
  perform test.assert((select dept_id from public.dept_inbox) = 3,             'الطلب الظاهر هو لإدارته');
  perform test.assert(test.cnt('select 1 from public.request_depts') = 0,      'الممثل لا يرى مسارات الإدارات الأخرى');
  perform test.assert(test.cnt('select 1 from public.audit_log') = 0,          'الممثل لا يرى سجل التدقيق');
  perform test.assert(test.cnt('select 1 from public.settings') = 0,           'الممثل لا يرى الإعدادات');
  perform test.assert(test.denied('select * from public.request_identity'),    'الممثل لا يرى الهوية');
  perform test.assert(test.errs(format('select public.forward_request(%L, array[3::smallint])', r1), '42501'), 'الممثل لا يحوّل');
  perform test.assert(test.errs(format('select public.dept_action(%L, ''تم الإجراء'')', r1), '55000'), 'لا إجراء قبل تأكيد الاستلام');
  perform public.dept_receive(r1);
  perform test.assert((select dept_status from public.dept_inbox) = 'received', 'تأكيد الاستلام');
  perform test.assert(test.errs(format('select public.dept_deliver(%L)', r1), '55000'), 'لا تسليم قبل تسجيل الإجراء');
  perform test.assert(test.errs(format('select public.dept_action(%L, ''ab'')', r1), '22023'), 'نص الإجراء القصير مرفوض');
  perform public.dept_action(r1, 'تم التواصل مع فريق الصيانة وجُدول الفحص');
  perform public.dept_deliver(r1, 'تم الحل');
  perform test.assert((select dept_status from public.dept_inbox) = 'delivered', 'تسليم الرد');
  perform test.assert(test.denied(format('update public.request_depts set status = ''delivered'' where request_id = %L', r1)), 'الممثل لا يعدّل المسار مباشرة');
  perform test.assert(test.errs('select admin_note from public.dept_inbox', '42703'), 'واجهة الممثل لا تحتوي ملاحظات المسؤول أصلاً');
end $$;
reset role;

select test.as_user('00000000-0000-0000-0000-0000000000b3');   -- الرقابة النوعية (7): لم يُحوَّل إليه شي
do $$
declare r1 uuid := (select v from test.ids where k = 'r1');
begin
  perform test.assert(test.cnt('select 1 from public.dept_inbox') = 0, 'ممثل إدارة غير معنية لا يرى شيئاً');
  perform test.assert(test.errs(format('select public.dept_receive(%L)', r1), 'P0002'), 'ولا يستطيع استلام طلب إدارة أخرى');
end $$;
reset role;

select test.as_user('00000000-0000-0000-0000-0000000000b2');   -- الطب الشرعي (8): لم يستلم بعد
do $$
declare r1 uuid := (select v from test.ids where k = 'r1');
begin
  perform test.assert((select dept_status from public.dept_inbox) = 'forwarded', 'إدارة الطب الشرعي مسارها مستقل (ما زال "محوّل")');
end $$;
reset role;

-- مسار التحويل كما يراه المدير
select test.as_user('00000000-0000-0000-0000-0000000000a1');
do $$
declare r1 uuid := (select v from test.ids where k = 'r1');
begin
  perform test.assert((select status from public.request_depts where request_id = r1 and dept_id = 3) = 'delivered', 'المدير يرى أن المختبرات سلّمت');
  perform test.assert((select received_at from public.request_depts where request_id = r1 and dept_id = 3) is not null, 'ووقت الاستلام مسجّل');
  perform test.assert((select count(*) from public.audit_log where request_id = r1 and action in ('dept_received','dept_action','dept_delivered')) = 3, 'الاستلام والإجراء والتسليم في التدقيق');
  perform test.assert((select actor_name from public.audit_log where action = 'dept_received') = 'إدارة المختبرات الجنائية', 'التدقيق يسجّل اسم الفاعل');
end $$;
reset role;

-- ---------- E) مسؤول المسار الحساس + الحسابات غير الفعّالة ----------
select test.as_user('00000000-0000-0000-0000-0000000000c1');
do $$
declare r2 uuid := (select v from test.ids where k = 'r2');
begin
  perform test.assert(test.cnt('select 1 from public.requests') = 1 and (select is_sensitive from public.requests), 'مسؤول المسار الحساس يرى الحساس فقط');
  perform public.open_request(r2);
  perform test.assert((select first_opened_at from public.requests where id = r2) is not null, 'ويستطيع فتحه');
  perform test.assert(test.errs(format('select public.forward_request(%L, array[3::smallint])', r2), '42501'), 'ولا يستطيع تحويله');
end $$;
reset role;

select test.as_user('00000000-0000-0000-0000-0000000000a3');   -- مدير موقوف
do $$ begin
  perform test.assert(test.cnt('select 1 from public.requests') = 0, 'الحساب الموقوف لا يرى شيئاً');
  perform test.assert(test.errs('select public.open_request(gen_random_uuid())', '42501'), 'ولا ينفّذ عمليات');
end $$;
reset role;

select test.as_user('00000000-0000-0000-0000-0000000000d1');   -- مسجّل بلا ملف صلاحيات
do $$ begin
  perform test.assert(test.cnt('select 1 from public.requests') = 0 and test.cnt('select 1 from public.notifications') = 0, 'مستخدم بلا صلاحيات لا يرى شيئاً');
end $$;
reset role;

-- ---------- F) سجل التدقيق لا يُعدَّل ولا يُحذف ----------
do $$ begin
  perform test.assert(test.errs('update public.audit_log set action = ''x''', 'P0001'),  'لا يمكن تعديل سجل التدقيق (حتى للمالك)');
  perform test.assert(test.errs('delete from public.audit_log', 'P0001'),               'لا يمكن حذف سجل التدقيق');
  perform test.assert(test.errs('truncate public.audit_log', 'P0001'),                  'ولا تفريغه');
end $$;
select test.as_user(null, 'service_role');
do $$ begin
  perform test.assert(test.errs('delete from public.audit_log', 'P0001'), 'ولا حتى service_role يحذف التدقيق');
end $$;
reset role;

-- ---------- G) التذكيرات (تنبيه بلا تصعيد) ----------
select test.as_user(null, 'service_role');
insert into public.requests (type, category, scope, body, submitter_kind, track_hash, created_at)
values ('suggestion', 'إداري', 'general', 'اقتراح قديم', 'employee', '\x04', now() - interval '30 hours');
reset role;
do $$ begin
  perform test.assert(public.run_reminders() = 1, 'تذكير واحد للطلب الذي لم يُفتح خلال 24 ساعة');
  perform test.assert(public.run_reminders() = 0, 'ولا يتكرر التذكير');
  perform test.assert(not exists (select 1 from public.notifications where kind = 'reminder' and user_id not in (select user_id from public.profiles where role = 'system_admin')), 'التذكير يصل المديرين فقط (بلا توجيه لمستوى أعلى)');
end $$;
select test.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  perform test.assert(test.denied('select public.run_reminders()'), 'لا أحد يستدعي التذكيرات من الواجهة');
end $$;
reset role;

\echo
\echo ============ كل الاختبارات نجحت ============
