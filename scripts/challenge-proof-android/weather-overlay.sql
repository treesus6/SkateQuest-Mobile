-- Disposable fixture only, exact current catalog RPC and relevant table shape.
create extension if not exists postgis with schema public;
do $$ begin if not exists(select 1 from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname='postgis' and n.nspname='public') then raise exception 'Expected public PostGIS schema'; end if; end $$;
alter table public.skate_spots
 add column name text not null,
 add column latitude double precision not null check(latitude between -90 and 90),
 add column longitude double precision not null check(longitude between -180 and 180),
 add column difficulty text check(difficulty in ('Beginner','Intermediate','Advanced')),
 add column tricks text[] default '{}',
 add column rating double precision,
 add column image_url text,
 add column added_by uuid,
 add column created_at timestamptz default now(),
 add column sponsor_name text,
 add column sponsor_url text,
 add column sponsor_logo_url text,
 add column spot_type text;
create policy "Anyone can view spots" on public.skate_spots for select using(true);
grant select on public.skate_spots to anon,authenticated;
create table public.spot_photos(id uuid primary key default gen_random_uuid(),spot_id uuid references public.skate_spots(id) on delete cascade,media_id uuid references public.media(id) on delete cascade,uploaded_by uuid references public.profiles(id) on delete set null,is_primary boolean default false,created_at timestamptz default now());
alter table public.spot_photos enable row level security;
create policy "Anyone can view spot photos" on public.spot_photos for select using(true);
grant select on public.spot_photos to anon,authenticated;
grant all on public.spot_photos to service_role;
CREATE OR REPLACE FUNCTION public.get_nearby_spots(lat double precision, lng double precision, radius_meters integer DEFAULT 50000)
 RETURNS TABLE(id uuid, name text, latitude double precision, longitude double precision, difficulty text, tricks text[], rating double precision, image_url text, added_by uuid, created_at timestamp with time zone, sponsor_name text, sponsor_url text, sponsor_logo_url text, spot_type text, distance_meters double precision)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    spot.id,
    spot.name,
    spot.latitude,
    spot.longitude,
    spot.difficulty,
    spot.tricks,
    spot.rating,
    COALESCE(
      NULLIF(btrim(spot.image_url), ''),
      (
        SELECT media.url
        FROM public.spot_photos AS photo
        JOIN public.media AS media ON media.id = photo.media_id
        WHERE photo.spot_id = spot.id
        ORDER BY photo.is_primary DESC NULLS LAST, photo.created_at ASC
        LIMIT 1
      )
    ) AS image_url,
    spot.added_by,
    spot.created_at,
    spot.sponsor_name,
    spot.sponsor_url,
    spot.sponsor_logo_url,
    spot.spot_type,
    ST_Distance(
      ST_MakePoint(lng, lat)::geography,
      ST_MakePoint(spot.longitude, spot.latitude)::geography
    ) AS distance_meters
  FROM public.skate_spots AS spot
  WHERE ST_DWithin(
    ST_MakePoint(lng, lat)::geography,
    ST_MakePoint(spot.longitude, spot.latitude)::geography,
    radius_meters
  )
  ORDER BY distance_meters ASC
  LIMIT 500;
$function$
;
grant execute on function public.get_nearby_spots(double precision,double precision,integer) to anon,authenticated;
notify pgrst,'reload schema';
