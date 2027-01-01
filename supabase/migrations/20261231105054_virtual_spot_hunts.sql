-- Virtual geocache markers at curated, officially listed public skateparks.
-- No physical item, live location sharing, raw location history or reward for scanning.
begin;
create table private.virtual_spot_hunts (
 id uuid primary key default gen_random_uuid(), spot_id uuid not null unique references public.skate_spots(id) on delete cascade,
 park_name text not null, region text not null, clue text not null, source_url text not null check(source_url like 'https://%'),
 latitude double precision not null check(latitude between -90 and 90), longitude double precision not null check(longitude between -180 and 180),
 starter_trick text not null,starter_description text not null,advanced_trick text not null,advanced_description text not null,
 active bool not null default true
);
create table private.hunt_markers(
 token uuid primary key default gen_random_uuid(), user_id uuid not null references public.profiles(id) on delete cascade,
 hunt_id uuid not null references private.virtual_spot_hunts(id) on delete cascade,
 expires_at timestamptz not null, consumed_at timestamptz,
 unique(user_id,hunt_id)
);
create table private.hunt_discoveries(
 user_id uuid not null references public.profiles(id) on delete cascade, hunt_id uuid not null references private.virtual_spot_hunts(id) on delete cascade,
 challenge_id uuid not null unique references public.challenges(id) on delete cascade,
 discovered_at timestamptz not null default now(), difficulty text not null check(difficulty in ('starter','advanced')),
 primary key(user_id,hunt_id)
);
alter table private.virtual_spot_hunts enable row level security;
alter table private.hunt_markers enable row level security;
alter table private.hunt_discoveries enable row level security;
revoke all on private.virtual_spot_hunts,private.hunt_markers,private.hunt_discoveries from public,anon,authenticated;

-- Official public park pages checked Dec 31; insert only if the exact known map
-- record still matches the verified place and coordinate. Missing rows skip safely.
insert into private.virtual_spot_hunts(spot_id,park_name,region,clue,source_url,latitude,longitude,starter_trick,starter_description,advanced_trick,advanced_description)
select s.id,v.name,v.region,v.clue,v.source_url,v.lat,v.lng,v.starter,v.starter_desc,v.advanced,v.advanced_desc
from (values
 ('07872426-2599-4d26-8f54-9ef77d68f541'::uuid,'Pier Park Skate Park','North Portland, OR','Follow the tree-lined park in St. Johns. Its skate course has a curving entry with banks and ledges.','https://www.portland.gov/parks/pier-park',45.6031142,-122.7604865,'Ollie','Film one clean flatground ollie in the designated skate area.','Ollie + Manual line','Film a continuous line with a clean ollie followed by a controlled manual in the designated street course. Choose a flat, clear route within your ability.'),
 ('8b7f88ae-6357-42df-832e-a4ad10f1b747'::uuid,'Luuwit View Skate Park','Northeast Portland, OR','Find the neighborhood park named for a mountain, with a view toward Mount St. Helens.','https://www.portland.gov/parks/luuwit-view-park',45.5506392,-122.5288718,'Manual','Film a controlled manual on clear flat ground inside the skate area.','Ollie + Shove-it line','Film a single continuous line containing a clean ollie and a shove-it in either order on clear flat ground.'),
 ('330ceac5-f778-4b51-a361-d9f1cf9787c8'::uuid,'Scappoose Skate Park','Scappoose, OR','Look for the city park near the public library and City Hall.','https://www.scappoose.gov/facilities/facility/details/Heritage-Park-7',45.7573782,-122.8773386,'Kickturn','Film a controlled kickturn on a suitable small transition or bank.','Rock to fakie','Film one clean rock to fakie on a transition appropriate for your skill; do not attempt if uncomfortable.')
) v(id,name,region,clue,source_url,lat,lng,starter,starter_desc,advanced,advanced_desc)
join public.skate_spots s on s.id=v.id and s.name=v.name and abs(s.latitude-v.lat)<0.0002 and abs(s.longitude-v.lng)<0.0002
where lower(s.spot_type)='park' and lower(s.status)='active' and lower(s.bust_risk)='low';

-- Preserve ordinary challenge read access, but an unsubmitted hunt assignment
-- reveals the owner and their park only to that owner. After voluntary proof
-- submission, the existing community judging flow can display the challenge.
create policy "Private unsubmitted virtual hunt challenges" on public.challenges as restrictive for select to authenticated
using (coalesce(template_key,'') not like 'virtual_hunt:%' or challenger_id=(select auth.uid()) or exists(
 select 1 from public.challenge_submissions cs where cs.challenge_id=challenges.id));

create or replace function private.validate_hunt_location(p_lat double precision,p_lng double precision,p_accuracy double precision,p_hunt uuid)
returns void language plpgsql stable security definer set search_path='' as $$
declare h private.virtual_spot_hunts%rowtype; a double precision; dist double precision;
begin
 if p_lat is null or p_lng is null or p_accuracy is null or not (p_lat between -90 and 90) or not(p_lng between -180 and 180) or not(p_accuracy between 0 and 100) then raise exception 'A fresh accurate location is required'; end if;
 select vh.* into h from private.virtual_spot_hunts vh join public.skate_spots s on s.id=vh.spot_id
 where vh.id=p_hunt and vh.active and s.name=vh.park_name
 and abs(s.latitude-vh.latitude)<0.0002 and abs(s.longitude-vh.longitude)<0.0002
 and lower(s.status)='active' and lower(s.spot_type)='park' and lower(s.bust_risk)='low';
 if not found then raise exception 'This public skatepark hunt is not available'; end if;
 a:=power(sin(radians(p_lat-h.latitude)/2),2)+cos(radians(p_lat))*cos(radians(h.latitude))*power(sin(radians(p_lng-h.longitude)/2),2);
 dist:=6371000*2*asin(sqrt(least(1,greatest(0,a))));
 if dist+p_accuracy>150 then raise exception 'Move closer to the public skatepark marker'; end if;
end; $$;

create or replace function public.list_virtual_spot_hunts()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid(); result jsonb;
begin
 if u is null then raise exception 'Authentication required'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'region',h.region,'clue',h.clue,
   'area_latitude',round(h.latitude::numeric,2),'area_longitude',round(h.longitude::numeric,2),
   'park_name',case when d.user_id is not null then h.park_name end,'spot_id',case when d.user_id is not null then s.id end,
   'source_url',case when d.user_id is not null then h.source_url end,'challenge_id',d.challenge_id,'challenge_title',c.title,'challenge_description',c.description,'trick',c.trick,
   'completed',exists(select 1 from public.challenge_completions cc where cc.challenge_id=d.challenge_id and cc.user_id=u and cc.completed and cc.verified),
   'discovered_at',d.discovered_at) order by h.region,h.id),'[]') into result
 from private.virtual_spot_hunts h join public.skate_spots s on s.id=h.spot_id
 left join private.hunt_discoveries d on d.hunt_id=h.id and d.user_id=u
 left join public.challenges c on c.id=d.challenge_id
 where (h.active and s.name=h.park_name
 and abs(s.latitude-h.latitude)<0.0002 and abs(s.longitude-h.longitude)<0.0002
 and lower(s.status)='active' and lower(s.spot_type)='park' and lower(s.bust_risk)='low') or d.user_id is not null;
 return result;
end; $$;

create or replace function public.request_virtual_hunt_marker(p_hunt_id uuid,p_latitude double precision,p_longitude double precision,p_accuracy double precision)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); m private.hunt_markers%rowtype; existing uuid;
begin
 if u is null then raise exception 'Authentication required'; end if;
 perform pg_advisory_xact_lock(hashtextextended('virtual-hunt:'||u::text||':'||p_hunt_id::text,0));
 select challenge_id into existing from private.hunt_discoveries where user_id=u and hunt_id=p_hunt_id;
 if found then return jsonb_build_object('challenge_id',existing,'already_discovered',true); end if;
 perform private.validate_hunt_location(p_latitude,p_longitude,p_accuracy,p_hunt_id);
 insert into private.hunt_markers(user_id,hunt_id,expires_at) values(u,p_hunt_id,now()+interval '3 minutes')
 on conflict(user_id,hunt_id) do update set token=gen_random_uuid(),expires_at=now()+interval '3 minutes',consumed_at=null
 returning * into m;
 return jsonb_build_object('token',m.token,'expires_at',m.expires_at,'already_discovered',false);
end; $$;

create or replace function public.redeem_virtual_hunt_marker(p_token uuid,p_latitude double precision,p_longitude double precision,p_accuracy double precision,p_difficulty text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); m private.hunt_markers%rowtype; h private.virtual_spot_hunts%rowtype; found_challenge uuid; new_challenge uuid; title text; park_name text; trick text; info text; reward int; level int;
begin
 if u is null then raise exception 'Authentication required'; end if;
 if p_difficulty is null or p_difficulty not in ('starter','advanced') then raise exception 'Choose a valid challenge level'; end if;
 select * into m from private.hunt_markers where token=p_token and user_id=u;
 if not found then raise exception 'Marker is invalid or expired'; end if;
 perform pg_advisory_xact_lock(hashtextextended('virtual-hunt:'||u::text||':'||m.hunt_id::text,0));
 select * into m from private.hunt_markers where token=p_token and user_id=u for update;
 if not found then raise exception 'Marker is invalid or expired'; end if;
 select challenge_id into found_challenge from private.hunt_discoveries where user_id=u and hunt_id=m.hunt_id;
 if found then return jsonb_build_object('challenge_id',found_challenge,'already_discovered',true); end if;
 if m.expires_at<=now() or m.consumed_at is not null then raise exception 'Marker is invalid or expired'; end if;
 perform private.validate_hunt_location(p_latitude,p_longitude,p_accuracy,m.hunt_id);
 select * into h from private.virtual_spot_hunts where id=m.hunt_id;
 park_name:=h.park_name;
 title:=park_name||' // FOUND';
 if p_difficulty='advanced' then trick:=h.advanced_trick;info:=h.advanced_description;reward:=125;level:=3;
 else trick:=h.starter_trick;info:=h.starter_description;reward:=75;level:=1; end if;
 insert into public.challenges(spot_id,challenger_id,status,title,description,trick,xp_reward,challenge_type,difficulty,active,starts_at,mission_category,template_key)
 values(h.spot_id,u,'pending',title,info||' Required location: '||park_name||'. Skate within park rules and your ability. Video proof must clearly show the full trick or line at this named park.',trick,reward,'SPOT_SPECIFIC',level,true,now(),'secret','virtual_hunt:'||h.id::text)
 returning id into new_challenge;
 insert into private.hunt_discoveries(user_id,hunt_id,challenge_id,difficulty) values(u,h.id,new_challenge,p_difficulty);
 update private.hunt_markers set consumed_at=now() where token=p_token;
 return jsonb_build_object('challenge_id',new_challenge,'already_discovered',false);
end; $$;
revoke all on function private.validate_hunt_location(double precision,double precision,double precision,uuid) from public,anon,authenticated;
revoke all on function public.list_virtual_spot_hunts() from public,anon;
revoke all on function public.request_virtual_hunt_marker(uuid,double precision,double precision,double precision) from public,anon;
revoke all on function public.redeem_virtual_hunt_marker(uuid,double precision,double precision,double precision,text) from public,anon;
grant execute on function public.list_virtual_spot_hunts() to authenticated;
grant execute on function public.request_virtual_hunt_marker(uuid,double precision,double precision,double precision) to authenticated;
grant execute on function public.redeem_virtual_hunt_marker(uuid,double precision,double precision,double precision,text) to authenticated;
commit;
