-- REVIEW ONLY: not an applied migration. Validate old-client compatibility and obtain approval before deployment.
-- Preserve RPC signature, current one-use-per-code behavior, and create/read paths.
begin;
drop policy if exists users_see_own_referrals on public.referrals;
create policy "referrals_participants_read" on public.referrals for select to authenticated
using (referrer_id = (select auth.uid()) or referred_id = (select auth.uid()));
create policy "referrals_create_unclaimed" on public.referrals for insert to authenticated
with check (referrer_id = (select auth.uid()) and referred_id is null and claimed is false);

CREATE OR REPLACE FUNCTION public.apply_referral_code(p_code text, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_referral public.referrals%rowtype;
begin
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    return jsonb_build_object('success',false,'error','Not authorized');
  end if;
  select * into v_referral from public.referrals where code=p_code and claimed=false for update;
  if not found then return jsonb_build_object('success',false,'error','Invalid or already claimed code'); end if;
  if v_referral.referrer_id = p_user_id then
    return jsonb_build_object('success',false,'error','You cannot use your own referral code');
  end if;
  update public.referrals set claimed=true,referred_id=p_user_id where id=v_referral.id and claimed=false;
  perform private.award_ledgered_xp(v_referral.referrer_id,'referral:'||v_referral.id::text||':recruiter','referral_recruiter',500);
  perform private.award_ledgered_xp(p_user_id,'referral:'||v_referral.id::text||':new_user','referral_new_user',250);
  return jsonb_build_object('success',true);
end;
$function$;
commit;
