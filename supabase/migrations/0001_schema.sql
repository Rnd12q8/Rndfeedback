-- =====================================================================
--  نظام المقترحات والشكاوى — المخطط الأساسي (Supabase / PostgreSQL)
--  الأدوار: system_admin (مدير النظام) · dept_rep (ممثل إدارة) · sensitive_handler (خامل حتى التفعيل)
--  مبادئ:
--   * الزوار لا يلمسون الجداول مباشرة: كل الإرسال والتتبّع عبر Edge Functions (service_role).
--   * الهوية في جدول منفصل مشفّر بمفتاح خارج قاعدة البيانات.
--   * كل إجراء حساس يمرّ عبر دالة SECURITY DEFINER تتحقق من الدور وتكتب سجل التدقيق.
-- =====================================================================

create schema if not exists app;

-- ---------- الأنواع ----------
create type public.app_role       as enum ('system_admin', 'dept_rep', 'sensitive_handler');
create type public.req_type       as enum ('suggestion', 'complaint');
create type public.req_status     as enum ('new', 'forwarded', 'in_review', 'awaiting_info', 'resolved', 'rejected', 'closed');
create type public.req_priority   as enum ('low', 'normal', 'high', 'urgent');
create type public.submitter_kind as enum ('employee', 'military', 'civilian');

-- ---------- الإدارات ----------
create table public.departments (
  id     smallint primary key generated always as identity,
  name   text    not null unique,
  sort   int     not null default 0,
  active boolean not null default true
);

insert into public.departments (name, sort) values
  ('المدير العام', 1),
  ('إدارة مسرح الجريمة', 2),
  ('إدارة المختبرات الجنائية', 3),
  ('إدارة الاستعراف', 4),
  ('إدارة مكافحة التزييف والتزوير', 5),
  ('إدارة تحقيق الشخصية والبحث الآلي', 6),
  ('إدارة الرقابة النوعية', 7),
  ('إدارة الطب الشرعي', 8),
  ('إدارة الخدمات المالية والإدارية والصيانة', 9),
  ('إدارة العمليات', 10),
  ('البحث والتطوير', 11);

-- ---------- المستخدمون (الحسابات في auth.users، والصلاحيات هنا) ----------
create table public.profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  full_name  text not null,
  role       public.app_role not null,
  dept_id    smallint references public.departments (id),
  can_reveal boolean not null default false,   -- صلاحية كشف الهوية (تُمنح لشخص بعينه)
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  constraint dept_rep_has_dept check ((role = 'dept_rep') = (dept_id is not null))
);

-- ---------- الإعدادات (مفاتيح التفعيل والتجميد) ----------
create table public.settings (
  key   text primary key,
  value jsonb not null
);
insert into public.settings (key, value) values
  ('reveal_identity_enabled',  'true'),   -- ميزة كشف الهوية: قابلة للتجميد
  ('sensitive_channel_enabled','false'),  -- المسار الحساس: مقفل حتى تفعّله
  ('sla_ack_hours',            '48'),
  ('sla_resolve_days',         '14'),
  ('reminder_hours',           '24');

-- ---------- الطلبات ----------
create sequence public.request_ref_seq;

create table public.requests (
  id                 uuid primary key default gen_random_uuid(),
  ref                text not null unique default ('RND-' || lpad(nextval('public.request_ref_seq')::text, 4, '0')),
  type               public.req_type not null,
  category           text not null,
  is_sensitive       boolean not null default false,
  scope              text not null check (scope in ('depts', 'general')),
  body               text not null check (char_length(body) between 1 and 2000),
  submitter_kind     public.submitter_kind not null,
  identity_disclosed boolean not null default false,
  track_hash         bytea not null unique,           -- SHA-256 لرمز التتبّع (الرمز نفسه لا يُخزَّن)
  status             public.req_status not null default 'new',
  priority           public.req_priority not null default 'normal',
  assigned_to        uuid references auth.users (id),
  admin_note         text,
  first_opened_at    timestamptz,
  reminded_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index requests_status_idx on public.requests (status, created_at desc);

-- الإدارات الموجّه إليها الطلب (اختارها المقدّم) أو المحوّل إليها (حوّلها المسؤول)
create table public.request_depts (
  id             uuid primary key default gen_random_uuid(),
  request_id     uuid not null references public.requests (id) on delete cascade,
  dept_id        smallint not null references public.departments (id),
  origin         text not null check (origin in ('submitter', 'admin')),
  status         text not null default 'targeted'
                 check (status in ('targeted', 'forwarded', 'received', 'action_taken', 'delivered')),
  forwarded_by   uuid references auth.users (id),
  forwarded_at   timestamptz,
  forward_note   text,
  received_at    timestamptz,
  received_by    uuid references auth.users (id),
  action_text    text,
  action_at      timestamptz,
  delivered_at   timestamptz,
  delivered_by   uuid references auth.users (id),
  delivery_text  text,
  unique (request_id, dept_id)
);

-- هوية المقدّم: مشفّرة (AES-GCM) بمفتاح موجود في أسرار Edge Functions فقط
create table public.request_identity (
  request_id uuid primary key references public.requests (id) on delete cascade,
  ciphertext bytea not null,
  hint       text            -- قناع جزئي للعرض، مثل: 2●●●●●●●●●12
);

create table public.request_messages (
  id         uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  kind       text not null check (kind in ('internal', 'public_reply', 'submitter_reply')),
  author     uuid references auth.users (id),
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

-- ---------- سجل التدقيق (إضافة فقط) ----------
create table public.audit_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor      uuid,
  actor_name text,
  action     text not null,
  request_id uuid,
  dept_id    smallint,
  details    jsonb
);

create function app.audit_block() returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only';
end $$;
create trigger audit_no_update before update or delete on public.audit_log
  for each row execute function app.audit_block();
create trigger audit_no_truncate before truncate on public.audit_log
  for each statement execute function app.audit_block();

-- ---------- الإشعارات داخل اللوحة + صندوق الصادر للقنوات الخارجية ----------
create table public.notifications (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null,
  request_id uuid references public.requests (id) on delete cascade,
  title      text not null,
  urgent     boolean not null default false,
  created_at timestamptz not null default now(),
  read_at    timestamptz
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

create table public.outbox (
  id         bigint generated always as identity primary key,
  channel    text not null check (channel in ('telegram', 'email')),
  to_user    uuid references auth.users (id),
  subject    text not null,
  body       text not null,          -- لا يحتوي نص الطلب أبداً، فقط الرقم والتصنيف
  urgent     boolean not null default false,
  created_at timestamptz not null default now(),
  attempts   int not null default 0,
  sent_at    timestamptz,
  error      text
);

-- =====================================================================
--  دوال مساعدة
-- =====================================================================
create function app.me_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where user_id = auth.uid() and active
$$;

create function app.my_dept() returns smallint
language sql stable security definer set search_path = '' as $$
  select dept_id from public.profiles where user_id = auth.uid() and active
$$;

create function app.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.me_role() = 'system_admin', false)
$$;

create function app.is_sensitive_handler() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.me_role() = 'sensitive_handler', false)
$$;

create function app.audit(p_action text, p_request uuid, p_dept smallint, p_details jsonb default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor, actor_name, action, request_id, dept_id, details)
  values (auth.uid(),
          (select full_name from public.profiles where user_id = auth.uid()),
          p_action, p_request, p_dept, p_details)
$$;

-- تنبيه لكل مدير نظام: داخل اللوحة + تيليجرام (مرة واحدة) + إيميل لكل مدير
create function app.alert_admins(p_request uuid, p_kind text, p_title text, p_body text, p_urgent boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  for u in select user_id from public.profiles where role = 'system_admin' and active loop
    insert into public.notifications (user_id, kind, request_id, title, urgent)
    values (u, p_kind, p_request, p_title, p_urgent);
    insert into public.outbox (channel, to_user, subject, body, urgent)
    values ('email', u, p_title, p_body, p_urgent);
  end loop;
  insert into public.outbox (channel, subject, body, urgent) values ('telegram', p_title, p_body, p_urgent);
end $$;

create function app.alert_dept(p_dept smallint, p_request uuid, p_title text, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  for u in select user_id from public.profiles where role = 'dept_rep' and dept_id = p_dept and active loop
    insert into public.notifications (user_id, kind, request_id, title) values (u, 'forwarded', p_request, p_title);
    insert into public.outbox (channel, to_user, subject, body) values ('email', u, p_title, p_body);
  end loop;
end $$;

-- ---------- المشغّلات ----------
create function app.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger requests_touch before update on public.requests
  for each row execute function app.touch_updated_at();

-- عند وصول طلب جديد: تدقيق + إشعار المسؤولين (بدون نص الطلب)
create function app.on_new_request() returns trigger language plpgsql security definer set search_path = '' as $$
declare urgent boolean := new.is_sensitive or new.priority = 'urgent';
begin
  insert into public.audit_log (action, request_id, details)
  values ('submitted', new.id, jsonb_build_object('type', new.type, 'category', new.category, 'sensitive', new.is_sensitive));
  if new.is_sensitive then
    -- الحساس لا يُكشف للمسؤولين العاديين: تنبيه عام بلا تفاصيل
    perform app.alert_admins(new.id, 'new_sensitive', 'طلب جديد (مسار مغلق)', 'وصل طلب جديد يتطلب مسؤولاً مخوّلاً.', true);
  else
    perform app.alert_admins(
      new.id, 'new_request',
      case when new.type = 'complaint' then 'شكوى جديدة ' else 'اقتراح جديد ' end || new.ref,
      'التصنيف: ' || new.category || '. افتح لوحة الإدارة للاطلاع.', urgent);
  end if;
  return new;
end $$;
create trigger requests_new after insert on public.requests
  for each row execute function app.on_new_request();

-- تدقيق تغيّر الحالة/الأولوية/الإسناد
create function app.on_request_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    perform app.audit('status_changed', new.id, null, jsonb_build_object('from', old.status, 'to', new.status));
  end if;
  if new.priority is distinct from old.priority then
    perform app.audit('priority_changed', new.id, null, jsonb_build_object('from', old.priority, 'to', new.priority));
  end if;
  if new.assigned_to is distinct from old.assigned_to then
    perform app.audit('assigned', new.id, null, jsonb_build_object('to', new.assigned_to));
  end if;
  return new;
end $$;
create trigger requests_changed after update on public.requests
  for each row execute function app.on_request_change();

-- =====================================================================
--  RPC: العمليات المحمية (كلها تتحقق من الدور وتكتب التدقيق)
-- =====================================================================

-- فتح طلب من المسؤول (يسجّل "من فتح ومتى")
create function public.open_request(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (app.is_admin() or app.is_sensitive_handler()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.requests r where r.id = p_request
                 and ((app.is_admin() and not r.is_sensitive) or (app.is_sensitive_handler() and r.is_sensitive))) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  update public.requests set first_opened_at = coalesce(first_opened_at, now()) where id = p_request;
  perform app.audit('opened', p_request, null);
end $$;

-- تحويل طلب إلى إدارة أو أكثر (كل إدارة لها مسار استلام وتسليم مستقل)
create function public.forward_request(p_request uuid, p_depts smallint[], p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.requests; d smallint; dname text;
begin
  if not app.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into r from public.requests where id = p_request;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if r.is_sensitive then raise exception 'sensitive_not_forwardable' using errcode = '42501'; end if;
  if coalesce(array_length(p_depts, 1), 0) = 0 then raise exception 'no_departments' using errcode = '22023'; end if;

  foreach d in array p_depts loop
    select name into dname from public.departments where id = d and active;
    if dname is null then raise exception 'unknown_department' using errcode = '22023'; end if;
    insert into public.request_depts (request_id, dept_id, origin, status, forwarded_by, forwarded_at, forward_note)
    values (p_request, d, 'admin', 'forwarded', auth.uid(), now(), nullif(btrim(p_note), ''))
    on conflict (request_id, dept_id) do update set
      status       = case when public.request_depts.status = 'targeted' then 'forwarded' else public.request_depts.status end,
      forwarded_by = auth.uid(),
      forwarded_at = now(),
      forward_note = coalesce(excluded.forward_note, public.request_depts.forward_note);
    perform app.audit('forwarded', p_request, d, jsonb_build_object('note', nullif(btrim(p_note), '')));
    perform app.alert_dept(d, p_request, 'طلب محوَّل إلى إدارتكم ' || r.ref,
                           'حُوّل إلى إدارتكم طلب. يرجى الدخول إلى النظام لتأكيد الاستلام وإفادتنا بالإجراء المتخذ.');
  end loop;

  update public.requests set status = 'forwarded' where id = p_request and status = 'new';
end $$;

-- ممثل الإدارة: استلام / إجراء / تسليم
create function public.dept_receive(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare cur text;
begin
  if app.me_role() is distinct from 'dept_rep' then raise exception 'forbidden' using errcode = '42501'; end if;
  select status into cur from public.request_depts where request_id = p_request and dept_id = app.my_dept() and status <> 'targeted';
  if cur is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if cur <> 'forwarded' then return; end if;            -- تكرار الضغط لا يغيّر وقت الاستلام الأول
  update public.request_depts set status = 'received', received_at = now(), received_by = auth.uid()
   where request_id = p_request and dept_id = app.my_dept();
  perform app.audit('dept_received', p_request, app.my_dept());
  perform app.alert_admins(p_request, 'dept_received', 'استلمت إدارة طلباً محوّلاً', 'تم تأكيد استلام طلب محوَّل.', false);
end $$;

create function public.dept_action(p_request uuid, p_text text) returns void
language plpgsql security definer set search_path = '' as $$
declare cur text;
begin
  if app.me_role() is distinct from 'dept_rep' then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_text, ''))) < 3 then raise exception 'action_text_required' using errcode = '22023'; end if;
  select status into cur from public.request_depts where request_id = p_request and dept_id = app.my_dept();
  if cur is null or cur not in ('received', 'action_taken') then raise exception 'receive_first' using errcode = '55000'; end if;
  update public.request_depts set status = 'action_taken', action_text = btrim(p_text), action_at = now()
   where request_id = p_request and dept_id = app.my_dept();
  perform app.audit('dept_action', p_request, app.my_dept(), jsonb_build_object('text', btrim(p_text)));
end $$;

create function public.dept_deliver(p_request uuid, p_text text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare cur text;
begin
  if app.me_role() is distinct from 'dept_rep' then raise exception 'forbidden' using errcode = '42501'; end if;
  select status into cur from public.request_depts where request_id = p_request and dept_id = app.my_dept();
  if cur is distinct from 'action_taken' then raise exception 'action_required' using errcode = '55000'; end if;
  update public.request_depts set status = 'delivered', delivered_at = now(), delivered_by = auth.uid(), delivery_text = nullif(btrim(p_text), '')
   where request_id = p_request and dept_id = app.my_dept();
  perform app.audit('dept_delivered', p_request, app.my_dept());
  perform app.alert_admins(p_request, 'dept_delivered', 'سلّمت إدارة ردّها على طلب', 'تم تسليم الرد على طلب محوَّل.', false);
end $$;

-- رد أو ملاحظة من المسؤول
create function public.add_message(p_request uuid, p_kind text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind not in ('internal', 'public_reply') then raise exception 'bad_kind' using errcode = '22023'; end if;
  if not exists (select 1 from public.requests where id = p_request and not is_sensitive) then raise exception 'not_found' using errcode = 'P0002'; end if;
  insert into public.request_messages (request_id, kind, author, body) values (p_request, p_kind, auth.uid(), p_body);
  perform app.audit('message_' || p_kind, p_request, null);
end $$;

-- تذكيرات: طلبات لم تُفتح خلال المهلة (تنبيه فقط، بلا تصعيد) — يستدعيها pg_cron
create function public.run_reminders() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0; hrs int := coalesce((select (value)::int from public.settings where key = 'reminder_hours'), 24);
begin
  for r in select id, ref from public.requests
            where status = 'new' and first_opened_at is null and reminded_at is null and not is_sensitive
              and created_at < now() - make_interval(hours => hrs) loop
    perform app.alert_admins(r.id, 'reminder', 'تذكير: طلب ' || r.ref || ' لم يُفتح بعد',
                             'مرّت ' || hrs || ' ساعة على وصول الطلب دون فتحه.', false);
    update public.requests set reminded_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- =====================================================================
--  الصلاحيات (RLS + منح الأعمدة)
-- =====================================================================
alter table public.departments      enable row level security;
alter table public.profiles         enable row level security;
alter table public.settings         enable row level security;
alter table public.requests         enable row level security;
alter table public.request_depts    enable row level security;
alter table public.request_identity enable row level security;   -- بلا سياسات: service_role فقط
alter table public.request_messages enable row level security;
alter table public.audit_log        enable row level security;
alter table public.notifications    enable row level security;
alter table public.outbox           enable row level security;   -- بلا سياسات: service_role فقط

-- إلغاء الافتراضيات الواسعة
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema app    from public, anon, authenticated;
revoke all on schema app from public, anon, authenticated;
grant usage on schema app to authenticated;
grant execute on function app.me_role(), app.my_dept(), app.is_admin(), app.is_sensitive_handler() to authenticated;

-- قائمة الإدارات: عامة (يحتاجها نموذج الزوار)
grant select on public.departments to anon, authenticated;
create policy dept_read on public.departments for select to anon, authenticated using (active);

-- الملفات الشخصية
grant select on public.profiles to authenticated;
create policy profiles_self  on public.profiles for select to authenticated using (user_id = auth.uid());
create policy profiles_admin on public.profiles for select to authenticated using (app.is_admin());

-- الإعدادات
grant select on public.settings to authenticated;
grant update (value) on public.settings to authenticated;
create policy settings_read  on public.settings for select to authenticated using (app.is_admin());
create policy settings_write on public.settings for update to authenticated using (app.is_admin()) with check (app.is_admin());

-- الطلبات: المدير يرى غير الحساس، والحساس لمسؤوله فقط. رمز التتبّع غير ظاهر لأحد.
grant select (id, ref, type, category, is_sensitive, scope, body, submitter_kind, identity_disclosed,
              status, priority, assigned_to, admin_note, first_opened_at, created_at, updated_at)
  on public.requests to authenticated;
grant update (status, priority, assigned_to, admin_note) on public.requests to authenticated;
create policy req_select on public.requests for select to authenticated using (
  (app.is_admin() and not is_sensitive) or (app.is_sensitive_handler() and is_sensitive));
create policy req_update on public.requests for update to authenticated
  using      ((app.is_admin() and not is_sensitive) or (app.is_sensitive_handler() and is_sensitive))
  with check ((app.is_admin() and not is_sensitive) or (app.is_sensitive_handler() and is_sensitive));

-- الإدارات المحوّل إليها: للمدير فقط (الممثل يستخدم الواجهة المحدودة أدناه)
grant select on public.request_depts to authenticated;
create policy rd_admin on public.request_depts for select to authenticated using (
  app.is_admin() and exists (select 1 from public.requests r where r.id = request_id and not r.is_sensitive));

-- رسائل الطلب: للمدير
grant select on public.request_messages to authenticated;
create policy msg_admin on public.request_messages for select to authenticated using (
  app.is_admin() and exists (select 1 from public.requests r where r.id = request_id and not r.is_sensitive));

-- سجل التدقيق: قراءة للمدير فقط، ولا أحد يكتب مباشرة
grant select on public.audit_log to authenticated;
create policy audit_admin on public.audit_log for select to authenticated using (app.is_admin());

-- الإشعارات: كل مستخدم يرى إشعاراته ويعلّمها مقروءة فقط
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
create policy notif_own_select on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notif_own_update on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- واجهة ممثل الإدارة: ما يخص إدارته فقط، وبدون الهوية ولا الملاحظات الإدارية
create view public.dept_inbox as
select r.id, r.ref, r.type, r.category, r.body, r.priority, r.created_at,
       rd.dept_id, rd.status as dept_status, rd.forward_note, rd.forwarded_at,
       rd.received_at, rd.action_text, rd.action_at, rd.delivered_at, rd.delivery_text
  from public.requests r
  join public.request_depts rd on rd.request_id = r.id
 where app.me_role() = 'dept_rep'
   and rd.dept_id = app.my_dept()
   and rd.status <> 'targeted'
   and not r.is_sensitive;
revoke all on public.dept_inbox from anon, public;
grant select on public.dept_inbox to authenticated;

-- تنفيذ الدوال المحمية: للمسجّلين فقط (الدالة نفسها تتحقق من الدور)
grant execute on function public.open_request(uuid)                    to authenticated;
grant execute on function public.forward_request(uuid, smallint[], text) to authenticated;
grant execute on function public.dept_receive(uuid)                    to authenticated;
grant execute on function public.dept_action(uuid, text)               to authenticated;
grant execute on function public.dept_deliver(uuid, text)              to authenticated;
grant execute on function public.add_message(uuid, text, text)         to authenticated;
-- run_reminders: لا يُمنح لأحد (يشغّله pg_cron بصلاحية المالك)
