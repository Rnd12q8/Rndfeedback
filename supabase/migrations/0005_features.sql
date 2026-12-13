-- =====================================================================
--  0005: المرفقات (صور فقط) + تقييم الرضا + تذكير الإدارات + تاريخ الحل
-- =====================================================================

-- ---------- تاريخ الحل (للتقارير الدقيقة) ----------
alter table public.requests add column resolved_at timestamptz;
update public.requests set resolved_at = updated_at where status in ('resolved', 'rejected', 'closed');

create function app.set_resolved_at() returns trigger language plpgsql as $$
begin
  if new.status in ('resolved', 'rejected', 'closed') then
    if old.status not in ('resolved', 'rejected', 'closed') then new.resolved_at := now(); end if;
  else
    new.resolved_at := null;     -- أُعيد فتح الطلب
  end if;
  return new;
end $$;
create trigger requests_resolved before update on public.requests
  for each row execute function app.set_resolved_at();
grant select (resolved_at) on public.requests to authenticated;

-- ---------- تذكير الإدارات (تنبيه فقط للإدارة نفسها، بلا تصعيد) ----------
alter table public.request_depts add column reminded_at timestamptz;
insert into public.settings (key, value) values ('dept_reminder_days', '5') on conflict do nothing;

create or replace function public.run_reminders() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
  hrs int := coalesce((select (value)::int from public.settings where key = 'reminder_hours'), 24);
  dd  int := coalesce((select (value)::int from public.settings where key = 'dept_reminder_days'), 5);
begin
  -- 1) طلبات لم يفتحها أحد (تنبيه للمسؤولين)
  for r in select id, ref from public.requests
            where status = 'new' and first_opened_at is null and reminded_at is null and not is_sensitive
              and created_at < now() - make_interval(hours => hrs) loop
    perform app.alert_admins(r.id, 'reminder', 'تذكير: طلب ' || r.ref || ' لم يُفتح بعد',
                             'مرّت ' || hrs || ' ساعة على وصول الطلب دون فتحه.', false);
    update public.requests set reminded_at = now() where id = r.id;
    n := n + 1;
  end loop;

  -- 2) إدارات لم تسلّم الرد خلال المهلة: تذكير لنفس الإدارة فقط، كل يومين كحدّ أقصى
  for r in select rd.id as rd_id, rd.request_id, rd.dept_id, q.ref
             from public.request_depts rd join public.requests q on q.id = rd.request_id
            where rd.status in ('forwarded', 'received', 'action_taken') and not q.is_sensitive
              and q.status not in ('resolved', 'rejected', 'closed')
              and rd.forwarded_at < now() - make_interval(days => dd)
              and (rd.reminded_at is null or rd.reminded_at < now() - interval '2 days') loop
    perform app.alert_dept(r.dept_id, r.request_id, 'تذكير: طلب ' || r.ref || ' بانتظار تسليم الرد',
                           'مرّت أكثر من ' || dd || ' أيام على تحويل الطلب إلى إدارتكم دون تسليم الرد.');
    update public.request_depts set reminded_at = now() where id = r.rd_id;
    insert into public.audit_log (action, request_id, dept_id, details) values ('dept_reminder', r.request_id, r.dept_id, null);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.run_reminders() from public, anon, authenticated;

-- ---------- المرفقات: صور فقط (تُعاد ترميزها في المتصفح لإزالة بيانات الموقع والجهاز) ----------
create table public.request_files (
  id         uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  path       text not null unique,                       -- مسار داخل التخزين (لا يُعرض لأحد)
  mime       text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  size       int  not null check (size between 1 and 3000000),
  created_at timestamptz not null default now()
);
create index request_files_req_idx on public.request_files (request_id);
alter table public.request_files enable row level security;
revoke all on public.request_files from anon, authenticated;
grant select (id, request_id, mime, size, created_at) on public.request_files to authenticated;

-- هل الإدارة الحالية محوّل إليها هذا الطلب؟ (دالة موثوقة لأن RLS لا يسمح للممثل بقراءة request_depts)
create function app.dept_sees(p_request uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.me_role() = 'dept_rep' and exists (
    select 1 from public.request_depts rd join public.requests r on r.id = rd.request_id
     where rd.request_id = p_request and rd.dept_id = app.my_dept() and rd.status <> 'targeted' and not r.is_sensitive)
$$;
revoke all on function app.dept_sees(uuid) from public, anon;
grant execute on function app.dept_sees(uuid) to authenticated;

create policy files_admin on public.request_files for select to authenticated using (
  app.is_admin() and exists (select 1 from public.requests r where r.id = request_id and not r.is_sensitive));
create policy files_dept on public.request_files for select to authenticated using (app.dept_sees(request_id));

-- بحدّ أقصى 5 صور لكل طلب؛ لا يُقبل ملف لطلب مغلق
create function public.attach_target(p_hash bytea) returns table (id uuid, closed boolean, n int)
language plpgsql security definer set search_path = '' as $$
declare r public.requests;
begin
  perform app.track_guard();
  select * into r from public.requests where track_hash = p_hash;
  if not found then insert into public.track_failures default values; return; end if;
  return query select r.id, r.status in ('closed', 'rejected', 'resolved'),
                      (select count(*)::int from public.request_files f where f.request_id = r.id);
end $$;

create function public.attach_register(p_request uuid, p_path text, p_mime text, p_size int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare fid uuid;
begin
  if (select count(*) from public.request_files where request_id = p_request) >= 5 then
    raise exception 'too_many' using errcode = '54000';
  end if;
  insert into public.request_files (request_id, path, mime, size) values (p_request, p_path, p_mime, p_size) returning id into fid;
  insert into public.audit_log (action, request_id) values ('file_added', p_request);
  return fid;
end $$;

-- مسار الملف لإنشاء رابط مؤقت (تستدعيه الوظيفة بعد التأكد من صلاحية المستخدم عبر RLS)
create function public.file_path(p_file uuid) returns text
language sql stable security definer set search_path = '' as $$
  select path from public.request_files where id = p_file
$$;

-- ---------- تقييم الرضا (مرة واحدة بعد حل الطلب، بلا أي بيانات تعريفية) ----------
create table public.request_feedback (
  request_id uuid primary key references public.requests (id) on delete cascade,
  rating     smallint not null check (rating between 1 and 5),
  comment    text check (comment is null or char_length(comment) <= 500),
  created_at timestamptz not null default now()
);
alter table public.request_feedback enable row level security;
revoke all on public.request_feedback from anon, authenticated;
grant select on public.request_feedback to authenticated;
create policy fb_admin on public.request_feedback for select to authenticated using (
  app.is_admin() and exists (select 1 from public.requests r where r.id = request_id and not r.is_sensitive));

create function public.track_rate(p_hash bytea, p_rating int, p_comment text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r public.requests; c text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  perform app.track_guard();
  if p_rating not between 1 and 5 or (c is not null and char_length(c) > 500) then raise exception 'bad_rating' using errcode = '22023'; end if;
  select * into r from public.requests where track_hash = p_hash;
  if not found then insert into public.track_failures default values; return false; end if;
  if r.status not in ('resolved', 'closed') then raise exception 'not_resolved' using errcode = '55000'; end if;
  if exists (select 1 from public.request_feedback where request_id = r.id) then raise exception 'already_rated' using errcode = '23505'; end if;
  insert into public.request_feedback (request_id, rating, comment) values (r.id, p_rating::smallint, c);
  insert into public.audit_log (action, request_id) values ('rated', r.id);
  return true;
end $$;

-- التتبّع يعيد الآن: هل قُيّم الطلب؟ وكم مرفقاً؟
create or replace function public.track_request(p_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.requests;
begin
  perform app.track_guard();
  select * into r from public.requests where track_hash = p_hash;
  if not found then
    insert into public.track_failures default values;
    return null;
  end if;
  return jsonb_build_object(
    'ref', r.ref, 'type', r.type,
    'status', case r.status
                when 'new' then 'received'
                when 'forwarded' then 'in_review' when 'in_review' then 'in_review'
                else r.status::text end,
    'created_at', r.created_at, 'updated_at', r.updated_at,
    'rated', exists (select 1 from public.request_feedback f where f.request_id = r.id),
    'files', (select count(*) from public.request_files f where f.request_id = r.id),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('kind', m.kind, 'body', m.body, 'at', m.created_at) order by m.created_at), '[]'::jsonb)
                   from public.request_messages m
                  where m.request_id = r.id and m.kind in ('public_reply', 'submitter_reply')));
end $$;

-- ---------- المنح: service_role فقط ----------
revoke all on function public.attach_target(bytea)                     from public, anon, authenticated;
revoke all on function public.attach_register(uuid, text, text, int)   from public, anon, authenticated;
revoke all on function public.file_path(uuid)                          from public, anon, authenticated;
revoke all on function public.track_rate(bytea, int, text)             from public, anon, authenticated;
revoke all on function public.track_request(bytea)                     from public, anon, authenticated;
