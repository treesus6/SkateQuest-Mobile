create trigger trg_sanitize_client_activity_feed_insert before insert on public.activity_feed for each row execute function public.sanitize_client_activity_feed_insert();
create trigger guard_protected_profile_stats_trigger before update on public.profiles for each row execute function public.guard_protected_profile_stats();
create trigger trg_enforce_ledgered_profile_xp before update of xp on public.profiles for each row execute function private.enforce_ledgered_profile_xp();
create trigger trg_guard_profile_progression_fields before insert or update on public.profiles for each row execute function public.guard_profile_progression_fields();
create trigger trg_update_is_minor before insert or update of birthdate on public.profiles for each row execute function public.update_is_minor();
