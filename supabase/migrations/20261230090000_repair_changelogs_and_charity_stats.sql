-- Code-vs-live audit 2026-12-30: lib/changelogService.ts + ChangelogScreen
-- read/write changelogs columns that live lacks (live: id, version, title,
-- body, published_at), so every changelog query ordering/filtering on
-- release_date/is_critical fails. lib/qrCodeService.getCharityStats reads
-- charity_stats, which does not exist live. Additive only.

alter table public.changelogs
  add column if not exists description text,
  add column if not exists release_notes text,
  add column if not exists features text[] not null default '{}',
  add column if not exists bug_fixes text[] not null default '{}',
  add column if not exists known_issues text[] not null default '{}',
  add column if not exists release_date timestamptz,
  add column if not exists released_by uuid,
  add column if not exists platform text[] not null default '{ios,android}',
  add column if not exists is_critical boolean not null default false,
  add column if not exists created_at timestamptz not null default now();

update public.changelogs
set release_date = coalesce(release_date, published_at),
    created_at = coalesce(created_at, published_at, now()),
    description = coalesce(description, body)
where release_date is null or description is null;

-- Single-row aggregate the client reads with .single(). Aggregate-only
-- (no per-user rows), so owner-rights view + authenticated-only grant.
create or replace view public.charity_stats as
select
  coalesce((select sum(charity_points) from public.profiles), 0)::bigint
    as total_charity_points,
  (select count(*) from public.profiles where coalesce(charity_points, 0) > 0)::bigint
    as donor_count,
  (select count(*) from public.xp_donations)::bigint as total_donations,
  coalesce((select sum(xp_amount) from public.xp_donations), 0)::bigint
    as total_xp_donated,
  coalesce((select sum(usd_value) from public.xp_donations), 0)::numeric
    as total_usd_value;

revoke all on public.charity_stats from public, anon;
grant select on public.charity_stats to authenticated;
