-- Real trick and line challenges, rotated per skater. Starting a card creates
-- an owner-targeted challenge in the existing proof / Judge's Booth pipeline.
begin;
create table private.skill_proof_catalog (
 key text primary key,cadence text not null check(cadence in ('daily','weekly')),slot int not null,
 title text not null,trick text not null,criteria text not null,skill_min int not null check(skill_min between 0 and 3),
 difficulty int not null check(difficulty between 1 and 5),reward int not null check(reward between 1 and 200),
 check((cadence='daily' and slot in (1,2)) or (cadence='weekly' and slot=1))
);
create table private.skill_proof_slots (
 id uuid primary key default gen_random_uuid(),user_id uuid not null references public.profiles(id) on delete cascade,
 template_key text not null references private.skill_proof_catalog(key),cadence text not null,slot int not null,period_start date not null,
 title text not null,trick text not null,criteria text not null,difficulty int not null,reward int not null,
 challenge_id uuid unique references public.challenges(id) on delete cascade,
 unique(user_id,cadence,period_start,slot)
);
alter table private.skill_proof_catalog enable row level security;
alter table private.skill_proof_slots enable row level security;
revoke all on private.skill_proof_catalog,private.skill_proof_slots from public,anon,authenticated;
insert into private.skill_proof_catalog values
 ('ollie-clean','daily',1,'Pop & Roll','Ollie','One clean flatground ollie, roll away under control.',0,1,50),
 ('manual-balance','daily',1,'Manual Mileage','Manual','One continuous video of a controlled manual held at least three seconds, then ride away.',0,1,55),
 ('kickturn','daily',1,'Turn It Around','Kickturn','Controlled kickturn on clear flat ground or a small bank appropriate for your ability.',0,1,50),
 ('tic-tac','daily',1,'Find Your Flow','Tic-tac','Film five consecutive controlled tic-tacs on flat ground, without stepping off.',0,1,45),
 ('shove-it','daily',1,'Spin Deck','Shove-it','Film a clean shove-it on flat ground and roll away.',0,2,65),
 ('fakie-ollie','daily',1,'Backwards Pop','Fakie Ollie','Film one clean fakie ollie on flat ground.',1,2,75),
 ('switch-ollie','daily',1,'Switch It Up','Switch Ollie','Show your usual stance first, then a clean switch ollie in a continuous take.',2,3,90),
 ('nollie','daily',1,'Nose Pop','Nollie','Film one controlled nollie on flat ground.',2,3,90),
 ('no-comply','daily',1,'Creative Pop','No Comply','Film a controlled no comply on clear flat ground.',1,2,75),
 ('flip-one','daily',2,'Flip Session','Kickflip','Film one clean kickflip on clear flat ground and roll away.',1,3,100),
 ('heel-one','daily',2,'Heel Check','Heelflip','Film one clean heelflip on clear flat ground and roll away.',1,3,100),
 ('fs-180','daily',2,'Frontside 180','Frontside 180','Show a clean frontside 180 on clear flat ground and roll away.',1,2,85),
 ('bs-180','daily',2,'Backside 180','Backside 180','Show a clean backside 180 on clear flat ground and roll away.',1,2,85),
 ('tre','daily',2,'Three-Sixty Flip','Tre Flip','Film a clean 360 flip on clear flat ground.',2,4,125),
 ('fakie-shove','daily',2,'Fakie Spin','Fakie Shove-it','Film a clean fakie shove-it and roll away.',0,2,65),
 ('ollie-line','daily',2,'Double Pop','Ollie line','Film two clean ollies in one uninterrupted flatground clip.',0,1,65),
 ('manual-line','daily',2,'Balance Break','Manual line','Film two controlled manuals in a continuous take with a clean ride between.',0,1,65),
 ('revert','daily',2,'Spin Back','Revert','Film a controlled revert on flat ground and roll away.',0,1,55),
 ('weekly-ollie-manual','weekly',1,'Line Builder','Ollie + Manual line','In one continuous take, land an ollie, roll away, then hold a manual for three seconds. Do not cut the clip.',0,2,150),
 ('weekly-turn-line','weekly',1,'Flow Line','Kickturn + Tic-tac line','Film a continuous line with a controlled kickturn and five tic-tacs on clear flatground.',0,1,125),
 ('weekly-shove-manual','weekly',1,'Spin & Balance','Shove-it + Manual line','In one uninterrupted take, land a shove-it and then a controlled manual.',1,2,175),
 ('weekly-flip-line','weekly',1,'Flip & Turn','Kickflip + 180 line','Film a clean kickflip followed by a clean 180 in an uninterrupted flatground line.',2,3,200),
 ('weekly-stance','weekly',1,'Switch Week','Regular + Switch Ollie line','Show your usual stance, land a regular ollie and then a switch ollie in one continuous take.',2,3,200),
 ('weekly-repeat','weekly',1,'Consistency Line','Ollie consistency','Film three clean flatground ollies in succession without a cut or stepping off.',0,1,125);

-- Do not reveal a personal challenge before the skater volunteers proof.
create policy "Private unsubmitted rotating skill challenges" on public.challenges as restrictive for select to authenticated
using(coalesce(template_key,'') not like 'skill_proof:%' or challenger_id=(select auth.uid()) or exists(select 1 from public.challenge_submissions cs where cs.challenge_id=challenges.id));

create or replace function public.list_rotating_proof_challenges()
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date; w date:=date_trunc('week',now() at time zone 'UTC')::date; band int; kind text; period date; pos int; t private.skill_proof_catalog%rowtype; result jsonb;
begin
 if u is null then raise exception 'Authentication required';end if;
 perform pg_advisory_xact_lock(hashtextextended('skill-proof:'||u::text,0));
 select case lower(coalesce(skill_level,'')) when 'intermediate' then 1 when 'advanced' then 2 when 'pro' then 3 else 0 end into band from public.profiles where id=u;
 if not found then raise exception 'Profile not found';end if;
 foreach kind in array array['daily','weekly'] loop
  period:=case kind when 'daily' then d else w end;
  for pos in 1..(case kind when 'daily' then 2 else 1 end) loop
   if exists(select 1 from private.skill_proof_slots where user_id=u and cadence=kind and period_start=period and slot=pos) then continue;end if;
   select c.* into t from private.skill_proof_catalog c where c.cadence=kind and c.slot=pos and c.skill_min<=band
   order by (select max(s.period_start) from private.skill_proof_slots s where s.user_id=u and s.template_key=c.key) asc nulls first,md5(u::text||period::text||c.key),c.key limit 1;
   if not found then raise exception 'No suitable trick challenge';end if;
   insert into private.skill_proof_slots(user_id,template_key,cadence,slot,period_start,title,trick,criteria,difficulty,reward) values(u,t.key,kind,pos,period,t.title,t.trick,t.criteria,t.difficulty,t.reward);
  end loop;
 end loop;
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'cadence',s.cadence,'title',s.title,'trick',s.trick,'criteria',s.criteria,'difficulty',s.difficulty,'reward',s.reward,'challenge_id',s.challenge_id,'completed',exists(select 1 from public.challenge_completions cc where cc.challenge_id=s.challenge_id and cc.user_id=u and cc.completed and cc.verified),'pending',exists(select 1 from public.challenge_submissions cs where cs.challenge_id=s.challenge_id and cs.user_id=u and upper(cs.status)='PENDING')) order by s.cadence,s.slot),'[]') into result
 from private.skill_proof_slots s where s.user_id=u and s.period_start=case s.cadence when 'daily' then d else w end;
 return result;
end; $$;
create or replace function public.start_rotating_proof_challenge(p_slot_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); s private.skill_proof_slots%rowtype; c uuid; d date:=(now() at time zone 'UTC')::date; w date:=date_trunc('week',now() at time zone 'UTC')::date;
begin
 if u is null then raise exception 'Authentication required';end if;
 perform pg_advisory_xact_lock(hashtextextended('skill-proof:'||u::text,0));
 select * into s from private.skill_proof_slots where id=p_slot_id and user_id=u for update;
 if not found then raise exception 'Challenge choice is not available';end if;
 if s.challenge_id is not null then return jsonb_build_object('challenge_id',s.challenge_id,'already_started',true);end if;
 if s.period_start<>(case s.cadence when 'daily' then d else w end) then raise exception 'This challenge choice has rotated out';end if;
 insert into public.challenges(challenger_id,status,title,description,trick,xp_reward,challenge_type,difficulty,active,starts_at,expires_at,mission_category,template_key)
 values(u,'pending',s.title,s.criteria||' Skate within your ability at a permitted skate area. Judges must see the full stated trick/sequence, not an edited montage.',s.trick,s.reward,upper(s.cadence),s.difficulty,true,now(),now()+interval '14 days','trick','skill_proof:'||s.id::text) returning id into c;
 update private.skill_proof_slots set challenge_id=c where id=s.id;
 return jsonb_build_object('challenge_id',c,'already_started',false);
end; $$;
revoke all on function public.list_rotating_proof_challenges() from public,anon;
revoke all on function public.start_rotating_proof_challenge(uuid) from public,anon;
grant execute on function public.list_rotating_proof_challenges() to authenticated;
grant execute on function public.start_rotating_proof_challenge(uuid) to authenticated;
commit;
