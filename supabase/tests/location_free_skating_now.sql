-- Run after the migration. Fixtures and mutations are always rolled back.
begin;
insert into auth.users(id,email,raw_user_meta_data,role,aud) values
 ('4a90d33a-caf1-4877-8764-76315265daf3','sq-presence-a-4a90d33a@example.invalid','{"username":"sq_presence_a_4a90d33a"}','authenticated','authenticated'),
 ('a2e08731-af25-4e59-aaaa-87ac34eeec31','sq-presence-b-a2e08731@example.invalid','{"username":"sq_presence_b_a2e08731"}','authenticated','authenticated');
update public.profiles set is_public=true where id in ('4a90d33a-caf1-4877-8764-76315265daf3','a2e08731-af25-4e59-aaaa-87ac34eeec31');
set local role authenticated;
select set_config('request.jwt.claim.sub','4a90d33a-caf1-4877-8764-76315265daf3',true);
select public.start_skating_now();
select public.start_skating_now();
do $$ begin
  if (select count(*) from public.skating_now where user_id=auth.uid() and expires_at=started_at+interval '1 hour') <> 1 then raise exception 'start/renew did not persist one hour-long status'; end if;
  if (select xp from public.profiles where id=auth.uid()) <> 0 or exists (select 1 from public.live_checkins where user_id=auth.uid()) then raise exception 'presence awarded XP or fabricated a visit'; end if;
  if has_table_privilege('authenticated','public.skating_now','INSERT') or has_table_privilege('authenticated','public.skating_now','UPDATE') then raise exception 'direct status mutation allowed'; end if;
end $$;
select set_config('request.jwt.claim.sub','a2e08731-af25-4e59-aaaa-87ac34eeec31',true);
do $$ declare n int; begin
  if not exists (select 1 from public.skating_now where user_id='4a90d33a-caf1-4877-8764-76315265daf3') then raise exception 'peer cannot see opted-in public status'; end if;
  delete from public.skating_now where user_id='4a90d33a-caf1-4877-8764-76315265daf3';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'peer deleted another status'; end if;
end $$;
reset role;
update public.profiles set is_public=false where id='4a90d33a-caf1-4877-8764-76315265daf3';
set local role authenticated;
do $$ begin
  if exists (select 1 from public.skating_now where user_id='4a90d33a-caf1-4877-8764-76315265daf3') then raise exception 'private status leaked'; end if;
end $$;
reset role;
update public.profiles set is_public=true where id='4a90d33a-caf1-4877-8764-76315265daf3';
insert into public.blocked_users(user_id,blocked_user_id) values('4a90d33a-caf1-4877-8764-76315265daf3','a2e08731-af25-4e59-aaaa-87ac34eeec31');
set local role authenticated;
do $$ begin
  if exists (select 1 from public.skating_now where user_id='4a90d33a-caf1-4877-8764-76315265daf3') then raise exception 'blocked status leaked'; end if;
end $$;
reset role;
delete from public.blocked_users where user_id='4a90d33a-caf1-4877-8764-76315265daf3';
update public.skating_now set started_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where user_id='4a90d33a-caf1-4877-8764-76315265daf3';
set local role authenticated;
do $$ begin
  if exists (select 1 from public.skating_now where user_id='4a90d33a-caf1-4877-8764-76315265daf3') then raise exception 'expired peer status leaked'; end if;
end $$;
select set_config('request.jwt.claim.sub','4a90d33a-caf1-4877-8764-76315265daf3',true);
select public.start_skating_now();
delete from public.skating_now where user_id=auth.uid();
do $$ begin
  if exists (select 1 from public.skating_now where user_id=auth.uid()) then raise exception 'stop did not persist'; end if;
end $$;
select public.start_skating_now();
reset role;
-- Fixture: no GPS, reward or real park. Tests only the mode-switch trigger.
insert into public.live_checkins(user_id,park_name,created_at,expires_at)
values('4a90d33a-caf1-4877-8764-76315265daf3','ROLLBACK TEST',now(),now()+interval '4 hours');
do $$ begin
  if exists (select 1 from public.skating_now where user_id='4a90d33a-caf1-4877-8764-76315265daf3') then raise exception 'spot status did not replace cruising'; end if;
end $$;
set local role authenticated;
select public.start_skating_now();
do $$ begin
  if exists (select 1 from public.live_checkins where user_id=auth.uid() and expires_at > now()) then raise exception 'cruising did not end stale spot broadcast'; end if;
  if not exists (select 1 from public.skating_now where user_id=auth.uid() and expires_at > now()) then raise exception 'cruising switch not persisted'; end if;
end $$;
reset role;
select 'PASS: start, renewal, peer read, privacy, blocks, expiry, owner stop, no XP and mode-switch' as test_result;
rollback;
