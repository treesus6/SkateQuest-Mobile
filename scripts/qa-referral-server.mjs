import http from 'node:http';
const userId='10000000-0000-4000-8000-000000000002', hostId='10000000-0000-4000-8000-000000000001';
const sessionId='20000000-0000-4000-8000-000000000001', spotId='30000000-0000-4000-8000-000000000001';
const user={id:userId,aud:'authenticated',role:'authenticated',email:'synthetic@example.test',email_confirmed_at:new Date().toISOString(),created_at:new Date().toISOString(),app_metadata:{provider:'email'},user_metadata:{}};
const enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
const jwt=enc({alg:'HS256',typ:'JWT'})+'.'+enc({sub:userId,aud:'authenticated',role:'authenticated',iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+7200})+'.Zml4dHVyZQ';
const session={id:sessionId,title:'Synthetic ledge session',spot_id:null,spot_name:'Synthetic park',scheduled_time:new Date(Date.now()+86400000).toISOString(),description:'QA fixture',creator_id:hostId,max_participants:4,participants:[hostId]};
const event={logins:0,authAttempts:0,authRejected:0,authenticatedReads:0,rsvpWrites:0,rsvpReadbacks:0,spotWrites:0,detailReads:0,mapReadsAfterWrite:0,referralReads:0,referralWrites:0,referralReadbacks:0,legacyReferralReads:0};
let spot=null;
let referral=null;
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://fixture.local'), p=url.pathname;
  const signed=req.headers.authorization==='Bearer '+jwt;
  const obj=req.headers.accept?.includes('vnd.pgrst.object+json');
  const send=(v,s=200)=>{res.writeHead(s,{'Content-Type':'application/json'});res.end(JSON.stringify(v));};
  async function payload(){const parts=[]; for await(const b of req) parts.push(b); return JSON.parse(Buffer.concat(parts).toString()||'{}');}
  try {
    if(p==='/fixture/status') return send(event);
    if(p==='/auth/v1/token'&&req.method==='POST'){
      const b=await payload();
      const grant=url.searchParams.get('grant_type');
      if(grant==='password') event.authAttempts++;
      if(!((grant==='password'&&b.email===user.email&&b.password==='Synthetic-qa-42')||(grant==='refresh_token'&&b.refresh_token==='synthetic-refresh'))) {
        if(grant==='password') event.authRejected++;
        return send({error_code:'invalid_credentials',msg:'Invalid synthetic login'},400);
      }
      if(grant==='password') event.logins++;
      return send({user,access_token:jwt,token_type:'bearer',expires_in:7200,refresh_token:'synthetic-refresh'});
    }
    if(p==='/auth/v1/user') return signed?send(user):send({msg:'Unauthorized'},401);
    if(!p.startsWith('/rest/v1/')) return send({message:'Synthetic route unavailable'},404);
    if(p==='/rest/v1/referral_codes'){
      event.legacyReferralReads++;
      return send({code:'PGRST205',message:'Synthetic fixture has no referral_codes table'},404);
    }
    if(p==='/rest/v1/referrals'){
      if(!signed) return send({message:'Signed-in fixture request required'},401);
      const columns='id,referrer_id,referred_id,code,claimed,created_at';
      if(url.searchParams.get('select')!==columns) return send({message:'Unexpected referral columns'},400);
      if(req.method==='POST'){
        const body=await payload();
        if(referral||body.referrer_id!==userId||body.referred_id!==null||body.code!=='REFQA42'||body.claimed!==false)
          return send({message:'Unexpected referral insert'},400);
        referral={...body,id:'40000000-0000-4000-8000-000000000001',created_at:'2026-12-12T12:00:00Z'};
        event.referralWrites++;
        return send(obj?referral:[referral],201);
      }
      if(req.method!=='GET'||url.searchParams.get('referrer_id')!=='eq.'+userId) return send({message:'Unexpected referral lookup'},400);
      event.referralReads++;
      if(referral) event.referralReadbacks++;
      return send(referral?[referral]:[]);
    }
    if(p==='/rest/v1/rpc/get_referral_stats'){
      if(req.method!=='POST'||!signed||(await payload()).p_user_id!==userId)
        return send({message:'Unexpected referral stats request'},400);
      return send({total:referral?1:0,claimed:0});
    }
    if(p==='/rest/v1/skate_sessions'){
      if(!signed) return send({message:'Fixture requires signed-in reads'},401);
      event.authenticatedReads++; if(event.rsvpWrites>0&&session.participants.includes(userId)) event.rsvpReadbacks++;
      return send(obj?session:[session]);
    }
    if(p==='/rest/v1/rpc/set_session_rsvp'){
      const b=await payload();
      if(!signed||b.p_session_id!==sessionId||typeof b.p_attending!=='boolean') return send({message:'Unexpected fixture RSVP'},400);
      session.participants=b.p_attending?[hostId,userId]:[hostId];
      event.rsvpWrites++;
      return send({is_attending:b.p_attending,attendee_count:session.participants.length});
    }
    if(p==='/rest/v1/profiles'){
      const rows=[{id:userId,username:'synthetic-skater',xp:0,level:1},{id:hostId,username:'synthetic-host',xp:0,level:1}];
      const filtered=url.searchParams.get('id')?.startsWith('eq.')?rows.filter(r=>'eq.'+r.id===url.searchParams.get('id')):rows;
      return send(obj?filtered[0]??null:filtered);
    }
    if(p==='/rest/v1/rpc/find_duplicate_spot'){
      if(!signed) return send({message:'Fixture requires signed-in duplicate check'},401);
      return send([]);
    }
    if(p==='/rest/v1/rpc/create_spot_with_full_details'){
      const b=await payload();
      if(!signed||b.p_name!=='Synthetic QA Spot'||!Number.isFinite(b.p_latitude)||!Number.isFinite(b.p_longitude)||spot) return send({message:'Unexpected synthetic spot payload'},400);
      spot={id:spotId,name:b.p_name,latitude:b.p_latitude,longitude:b.p_longitude,difficulty:b.p_difficulty,added_by:userId,spot_type:b.p_spot_type,rating:b.p_quality_rating,rating_count:1,potential_rating:b.p_potential_rating,difficulty_rating:b.p_difficulty_rating,spot_photos:[],challenges:[],obstacles:[],tricks:[]};
      event.spotWrites++; return send({id:spotId});
    }
    if(p==='/rest/v1/skate_spots'){
      if(spot&&url.searchParams.get('id')==='eq.'+spotId){if(!signed)return send({message:'Fixture requires signed-in spot read'},401);event.detailReads++;return send(obj?spot:[spot]);}
      return send(obj?null:[]);
    }
    if(p==='/rest/v1/rpc/get_nearby_spots'){
      if(!signed) return send({message:'Fixture requires signed-in map read'},401);
      if(spot) event.mapReadsAfterWrite++;
      return send(spot?[spot]:[]);
    }
    return send(obj?null:[]);
  } catch {return send({message:'Malformed synthetic request'},400);}
});
server.listen(Number(process.env.QA_PORT)||54321,'0.0.0.0');
