create table public.profiles(id uuid primary key);
create table public.user_reports(
 id uuid primary key default gen_random_uuid(),
 reporter_id uuid not null references public.profiles(id) on delete cascade,
 reported_user_id uuid not null references public.profiles(id) on delete cascade,
 report_type text not null check(report_type in ('abuse','harassment','inappropriate_content','fraud','spam','other')),
 reason text not null, context text, context_id text,
 status text default 'pending' check(status in ('pending','reviewed','resolved','dismissed')),
 moderator_notes text, moderator_id uuid references public.profiles(id) on delete set null,
 reviewed_at timestamptz, created_at timestamptz default now()
);
grant select,insert,update on public.user_reports to anon,authenticated;
alter table public.user_reports enable row level security;
create policy "Users can submit reports" on public.user_reports for insert to authenticated
 with check (reporter_id = (select auth.uid()));
create policy "Users can view their own reports" on public.user_reports for select to authenticated
 using ((reporter_id = (select auth.uid())) or (reported_user_id = (select auth.uid()))
 or coalesce(((select auth.jwt())->'app_metadata'->>'role'),'')='admin');
create policy "Admins can update report status" on public.user_reports for update to authenticated
 using (coalesce(((select auth.jwt())->'app_metadata'->>'role'),'')='admin')
 with check (coalesce(((select auth.jwt())->'app_metadata'->>'role'),'')='admin');
CREATE OR REPLACE FUNCTION public.report_user(p_reporter_id uuid, p_reported_user_id uuid, p_report_type text, p_reason text, p_context text, p_context_id text)
 RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public'
AS $function$ declare v_id uuid; begin if auth.uid() is null or auth.uid()<>p_reporter_id then raise exception 'not authorized'; end if; if p_reporter_id=p_reported_user_id then raise exception 'cannot report yourself'; end if; select id into v_id from user_reports where reporter_id=p_reporter_id and reported_user_id=p_reported_user_id and created_at>now()-interval '24 hours' and status='pending' limit 1; if v_id is not null then return v_id; end if; insert into user_reports(reporter_id,reported_user_id,report_type,reason,context,context_id) values(p_reporter_id,p_reported_user_id,p_report_type,p_reason,p_context,p_context_id) returning id into v_id; return v_id; end $function$;
revoke execute on function public.report_user(uuid,uuid,text,text,text,text) from public,anon;
grant execute on function public.report_user(uuid,uuid,text,text,text,text) to authenticated;

grant select,insert,update,delete on public.profiles,public.user_reports to service_role;
-- Relevant clip identity columns and live read rule only; not a staging clone.
create table public.skatetv_clips(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade
);
alter table public.skatetv_clips enable row level security;
grant select on public.skatetv_clips to authenticated;
grant select,insert,delete on public.skatetv_clips to service_role;
create policy anyone_can_view_skatetv on public.skatetv_clips for select to authenticated using (true);
notify pgrst, 'reload schema';
