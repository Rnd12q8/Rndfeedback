-- =====================================================================
--  دوال تستدعيها Edge Functions فقط (service_role). لا تُمنح للزوار ولا للمسجّلين.
-- =====================================================================

-- ---------- الإرسال: عملية واحدة ذرّية (الطلب + الإدارات + الهوية المشفّرة) ----------
create function public.submit_request(p jsonb, p_hash bytea, p_cipher bytea default null, p_hint text default null)
returns table (id uuid, ref text)
language plpgsql security definer set search_path = '' as $$
declare r public.requests; d text;
begin
  insert into public.requests (type, category, is_sensitive, scope, body, submitter_kind, identity_disclosed, track_hash)
  values ((p->>'type')::public.req_type, p->>'category', coalesce((p->>'is_sensitive')::boolean, false),
          p->>'scope', p->>'body', (p->>'who')::public.submitter_kind,
          coalesce((p->>'identity_disclosed')::boolean, false), p_hash)
  returning * into r;

  if p->>'scope' = 'depts' then
    for d in select jsonb_array_elements_text(p->'dept_ids') loop
      insert into public.request_depts (request_id, dept_id, origin) values (r.id, d::smallint, 'submitter');
    end loop;
  end if;

  if p_cipher is not null then
    insert into public.request_identity (request_id, ciphertext, hint) values (r.id, p_cipher, p_hint);
  end if;
  return query select r.id, r.ref;
end $$;

-- ---------- التتبّع بالرمز (يُمرَّر SHA-256 للرمز، لا الرمز نفسه) ----------
create table public.track_failures (at timestamptz not null default now());
create index track_failures_at_idx on public.track_failures (at);
alter table public.track_failures enable row level security;

create function app.track_guard() returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.track_failures where at < now() - interval '1 hour';
  -- حدّ عام (لا نخزّن أي بيانات عن الزائر): أكثر من 30 محاولة فاشلة في الدقيقة تُوقف التتبّع مؤقتاً
  if (select count(*) from public.track_failures where at > now() - interval '1 minute') >= 30 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;
end $$;

create function public.track_request(p_hash bytea) returns jsonb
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
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('kind', m.kind, 'body', m.body, 'at', m.created_at) order by m.created_at), '[]'::jsonb)
                   from public.request_messages m
                  where m.request_id = r.id and m.kind in ('public_reply', 'submitter_reply')));
end $$;

create function public.track_reply(p_hash bytea, p_body text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r public.requests; b text := btrim(coalesce(p_body, ''));
begin
  perform app.track_guard();
  if char_length(b) not between 1 and 2000 then raise exception 'bad_body' using errcode = '22023'; end if;
  select * into r from public.requests where track_hash = p_hash;
  if not found then insert into public.track_failures default values; return false; end if;
  if r.status in ('closed', 'rejected') then raise exception 'closed' using errcode = '55000'; end if;
  -- حدّ لكل طلب: 10 ردود في الساعة
  if (select count(*) from public.request_messages where request_id = r.id and kind = 'submitter_reply' and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;
  insert into public.request_messages (request_id, kind, body) values (r.id, 'submitter_reply', b);
  if r.status = 'awaiting_info' then update public.requests set status = 'in_review' where id = r.id; end if;
  insert into public.audit_log (action, request_id) values ('submitter_reply', r.id);
  if r.is_sensitive then
    perform app.alert_admins(r.id, 'reply_sensitive', 'رد جديد على طلب (مسار مغلق)', 'وصل رد جديد يتطلب مسؤولاً مخوّلاً.', true);
  else
    perform app.alert_admins(r.id, 'reply', 'رد جديد من مقدّم الطلب ' || r.ref, 'أضاف مقدّم الطلب معلومات جديدة.', false);
  end if;
  return true;
end $$;

-- ---------- الملخص اليومي (يستدعيه pg_cron) ----------
create function public.run_digest() returns void
language plpgsql security definer set search_path = '' as $$
declare n_new int; n_wait int; n_late int; n_done int; txt text; u uuid;
        sla int := coalesce((select (value)::int from public.settings where key = 'sla_resolve_days'), 14);
begin
  select count(*) into n_new  from public.requests where status = 'new' and not is_sensitive;
  select count(*) into n_wait from public.request_depts rd join public.requests r on r.id = rd.request_id
                              where rd.status = 'forwarded' and not r.is_sensitive;
  select count(*) into n_late from public.requests
                              where status not in ('resolved', 'rejected', 'closed') and not is_sensitive
                                and created_at < now() - make_interval(days => sla);
  select count(*) into n_done from public.requests where status = 'resolved' and updated_at > now() - interval '1 day';
  txt := 'جديد: ' || n_new || ' · بانتظار استلام الإدارات: ' || n_wait || ' · متأخر: ' || n_late || ' · حُلّ اليوم: ' || n_done;
  for u in select user_id from public.profiles where role = 'system_admin' and active loop
    insert into public.outbox (channel, to_user, subject, body) values ('email', u, 'الملخص اليومي — المقترحات والشكاوى', txt);
  end loop;
  insert into public.outbox (channel, subject, body) values ('telegram', 'الملخص اليومي', txt);
end $$;

-- ---------- صندوق الصادر: استلام دفعة للإرسال ثم تسجيل النتيجة ----------
create function public.claim_outbox(p_limit int default 20)
returns table (id bigint, channel text, to_email text, subject text, body text, urgent boolean)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with c as (
    select o.id from public.outbox o
     where o.sent_at is null and o.attempts < 5
     order by o.urgent desc, o.id
     limit p_limit for update skip locked
  ), u as (
    update public.outbox o set attempts = o.attempts + 1 from c where o.id = c.id
    returning o.id, o.channel, o.to_user, o.subject, o.body, o.urgent
  )
  select u.id, u.channel, (select a.email::text from auth.users a where a.id = u.to_user), u.subject, u.body, u.urgent from u;
end $$;

create function public.finish_outbox(p_id bigint, p_error text default null) returns void
language sql security definer set search_path = '' as $$
  update public.outbox set sent_at = case when p_error is null then now() end, error = p_error where id = p_id
$$;

-- ---------- المنح: service_role فقط ----------
revoke all on function public.submit_request(jsonb, bytea, bytea, text) from public, anon, authenticated;
revoke all on function public.track_request(bytea)                      from public, anon, authenticated;
revoke all on function public.track_reply(bytea, text)                  from public, anon, authenticated;
revoke all on function public.run_digest()                              from public, anon, authenticated;
revoke all on function public.claim_outbox(int)                         from public, anon, authenticated;
revoke all on function public.finish_outbox(bigint, text)               from public, anon, authenticated;
revoke all on function app.track_guard()                                from public, anon, authenticated;
revoke all on public.track_failures                                     from anon, authenticated;
grant execute on function public.submit_request(jsonb, bytea, bytea, text) to service_role;
grant execute on function public.track_request(bytea)                      to service_role;
grant execute on function public.track_reply(bytea, text)                  to service_role;
grant execute on function public.claim_outbox(int)                         to service_role;
grant execute on function public.finish_outbox(bigint, text)               to service_role;
grant select, insert, delete on public.track_failures to service_role;
