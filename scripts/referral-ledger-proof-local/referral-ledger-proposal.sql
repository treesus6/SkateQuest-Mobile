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
  -- The shared helper selects pending credits by amount, not exact key.
  -- Require both newly awarded amounts AND the exact applied referral entries.
  if private.award_ledgered_xp(v_referral.referrer_id,'referral:'||v_referral.id::text||':recruiter','referral_recruiter',500) <> 500 then
    raise exception 'Referral reward ledger does not match the claim';
  end if;
  if not exists (
       select 1 from public.xp_reward_ledger l
       where l.user_id=v_referral.referrer_id
         and l.reward_key='referral:'||v_referral.id::text||':recruiter'
         and l.source='referral_recruiter' and l.xp_amount=500 and l.applied_at is not null
     ) then
    raise exception 'Referral reward ledger does not match the claim';
  end if;
  if private.award_ledgered_xp(p_user_id,'referral:'||v_referral.id::text||':new_user','referral_new_user',250) <> 250 then
    raise exception 'Referral reward ledger does not match the claim';
  end if;
  if not exists (
       select 1 from public.xp_reward_ledger l
       where l.user_id=p_user_id
         and l.reward_key='referral:'||v_referral.id::text||':new_user'
         and l.source='referral_new_user' and l.xp_amount=250 and l.applied_at is not null
     ) then
    raise exception 'Referral reward ledger does not match the claim';
  end if;
  return jsonb_build_object('success',true);
end;
$function$;
commit;
