-- =====================================================================
--  0006: مدير النظام يرى الطلبات الحسّاسة («سلوك أو مخالفة») ويفتحها ويرد عليها.
--  بقيت قيود: لا تُحوَّل إلى إدارات، وكشف الهوية يتطلب الصلاحية والسبب والتدقيق كغيرها.
--  مسؤول المسار الحسّاس (الخامل) يحتفظ بصلاحيته على الحساس.
-- =====================================================================

-- الطلبات: المدير يرى ويعدّل الكل
drop policy req_select on public.requests;
drop policy req_update on public.requests;
create policy req_select on public.requests for select to authenticated using (
  app.is_admin() or (app.is_sensitive_handler() and is_sensitive));
create policy req_update on public.requests for update to authenticated
  using      (app.is_admin() or (app.is_sensitive_handler() and is_sensitive))
  with check (app.is_admin() or (app.is_sensitive_handler() and is_sensitive));

-- الجداول التابعة
drop policy rd_admin on public.request_depts;
create policy rd_admin on public.request_depts for select to authenticated using (app.is_admin());
drop policy msg_admin on public.request_messages;
create policy msg_admin on public.request_messages for select to authenticated using (app.is_admin());
drop policy files_admin on public.request_files;
create policy files_admin on public.request_files for select to authenticated using (app.is_admin());
drop policy fb_admin on public.request_feedback;
create policy fb_admin on public.request_feedback for select to authenticated using (app.is_admin());

-- فتح طلب
create or replace function public.open_request(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (app.is_admin() or app.is_sensitive_handler()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.requests r where r.id = p_request
                 and (app.is_admin() or (app.is_sensitive_handler() and r.is_sensitive))) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  update public.requests set first_opened_at = coalesce(first_opened_at, now()) where id = p_request;
  perform app.audit('opened', p_request, null);
end $$;

-- رد أو ملاحظة
create or replace function public.add_message(p_request uuid, p_kind text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind not in ('internal', 'public_reply') then raise exception 'bad_kind' using errcode = '22023'; end if;
  if not exists (select 1 from public.requests where id = p_request) then raise exception 'not_found' using errcode = 'P0002'; end if;
  insert into public.request_messages (request_id, kind, author, body) values (p_request, p_kind, auth.uid(), p_body);
  perform app.audit('message_' || p_kind, p_request, null);
end $$;

-- نصوص الإشعارات والملخص والتذكير: تعديل التعريفات القائمة دون إعادة كتابتها
do $$
declare d text;
begin
  select pg_get_functiondef('app.on_new_request()'::regprocedure) into d;
  d := replace(d, 'طلب جديد (مسار مغلق)', 'طلب جديد حسّاس');
  d := replace(d, 'وصل طلب جديد يتطلب مسؤولاً مخوّلاً.', 'وصل طلب في تصنيف «سلوك أو مخالفة». افتح لوحة الإدارة.');
  execute d;

  select pg_get_functiondef('public.track_reply(bytea,text)'::regprocedure) into d;
  d := replace(d, 'رد جديد على طلب (مسار مغلق)', 'رد جديد على طلب حسّاس');
  d := replace(d, 'وصل رد جديد يتطلب مسؤولاً مخوّلاً.', 'أضاف مقدّم الطلب معلومات جديدة.');
  execute d;

  select pg_get_functiondef('public.run_digest()'::regprocedure) into d;
  d := replace(d, 'where status = ''new'' and not is_sensitive;', 'where status = ''new'';');
  d := replace(d, 'where status not in (''resolved'', ''rejected'', ''closed'') and not is_sensitive', 'where status not in (''resolved'', ''rejected'', ''closed'')');
  execute d;

  select pg_get_functiondef('public.run_reminders()'::regprocedure) into d;
  d := replace(d, 'reminded_at is null and not is_sensitive', 'reminded_at is null');
  execute d;
end $$;
