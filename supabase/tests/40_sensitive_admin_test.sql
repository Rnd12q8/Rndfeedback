-- مدير النظام يرى الحساس ويفتحه ويرد عليه، ولا يحوّله، والممثل لا يراه
select test.as_user('00000000-0000-0000-0000-0000000000a1');
do $$
declare r2 uuid := (select v from test.ids where k = 'r2'); n int;
begin
  perform test.assert((select count(*) from public.requests where is_sensitive) = 1, 'المدير يرى الطلب الحساس');
  perform public.open_request(r2);
  perform test.assert((select first_opened_at from public.requests where id = r2) is not null, 'المدير يفتح الحساس');
  perform public.add_message(r2, 'internal', 'ملاحظة');
  perform test.assert((select count(*) from public.request_messages where request_id = r2) = 1, 'المدير يرد على الحساس ويقرأ المراسلات');
  perform test.assert(test.errs(format('select public.forward_request(%L, array[3::smallint])', r2), '42501'), 'الحساس لا يُحوَّل');
end $$;
reset role;
select test.as_user('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  perform test.assert(test.cnt('select 1 from public.dept_inbox') = 0 or not exists (select 1 from public.dept_inbox i join public.requests r on r.id = i.id where r.is_sensitive), 'الممثل لا يرى الحساس');
end $$;
reset role;
