import {createClient} from 'npm:@supabase/supabase-js@2';
const url=Deno.env.get('SUPABASE_URL');
const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')||'{}').default;
const api=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const origins=['https://personalpilot.vercel.app','https://personalpilot-patrykfedo98-3057.vercel.app','https://personalpilot-git-main-patrykfedo98-3057.vercel.app','https://personalpilot-git-rebuild-stable-foundation-patrykfedo98-3057.vercel.app'];
const alphabet='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const codeText=()=>Array.from(crypto.getRandomValues(new Uint8Array(20)),b=>alphabet[b%32]).join('');
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,'0')).join('');
const codes=()=>api.from('employee_access_codes');
const profiles=()=>api.from('profiles');
const result=async q=>{const r=await q;if(r.error)throw new Error('database');return r.data};
const alias=n=>'personal-'+n.toLowerCase()+'@zugang.gossenns.invalid';
const isManaged=(u,n,company)=>u?.email===alias(n)&&u.app_metadata?.gossenns_org===company;
Deno.serve(async req=>{
 const origin=req.headers.get('origin')||'';
 const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin',
   'Access-Control-Allow-Origin':origins.includes(origin)?origin:origins[0],
   'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'};
 const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers});
 const fail=(status,error)=>reply(status,{error});
 const invalid=()=>fail(400,'Nummer oder Code ungültig, abgelaufen oder bereits verwendet. Bitte beim Chef einen neuen Code anfordern.');
 if(origin&&!origins.includes(origin))return fail(403,'App-Adresse nicht zugelassen.');
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return fail(405,'POST erforderlich.');
 try{
  const body=await req.json();
  const n=String(body.number||'').trim().toUpperCase();
  if(!/^[A-Z0-9][A-Z0-9-]{0,31}$/.test(n))return fail(400,'Ungültige Personalnummer.');
  if(body.action==='redeem'){
   const code=String(body.code||'').replace(/[\s-]/g,'').toUpperCase();
   if(code.length!==20||![...code].every(c=>alphabet.includes(c)))return invalid();
   if(typeof body.password!=='string'||body.password.trim().length<10||body.password.length>72||new TextEncoder().encode(body.password).length>72)return fail(400,'Bitte mindestens 10 Zeichen, maximal 72 Bytes wählen.');
   // Single atomic claim. Even on a timeout, never make a claimed code reusable.
   const now=new Date().toISOString();
   const row=await result(codes().update({claimed_at:now,code_digest:null}).eq('employee_number',n)
    .eq('code_digest',await digest(code)).gt('expires_at',now).is('claimed_at',null).select('employee_id,company_id').maybeSingle());
   if(!row)return invalid();
   const p=await result(profiles().select('user_id').eq('user_id',row.employee_id).eq('company_id',row.company_id)
    .eq('role','employee').eq('active',true).eq('employee_number',n).maybeSingle());
   if(!p)return invalid();
   const account=await api.auth.admin.getUserById(p.user_id);
   if(account.error||!isManaged(account.data.user,n,row.company_id))return invalid();
   const updated=await api.auth.admin.updateUserById(p.user_id,{password:body.password});
   if(updated.error)return fail(400,'Passwort konnte nicht gespeichert werden. Bitte einen neuen Code anfordern und ein anderes Passwort wählen.');
   await codes().update({activated_at:new Date().toISOString()}).eq('employee_id',p.user_id).eq('claimed_at',now);
   return reply(200,{ok:true});
  }
  if(!['create','replace','status'].includes(body.action))return fail(400,'Unbekannte Aktion.');
  const token=(req.headers.get('authorization')||'').match(/^Bearer (\S+)$/i)?.[1];
  if(!token)return fail(401,'Anmeldung erforderlich.');
  const caller=await api.auth.getUser(token);
  if(caller.error||!caller.data.user)return fail(401,'Bitte neu anmelden.');
  const admin=await result(profiles().select('company_id,user_id').eq('user_id',caller.data.user.id).eq('role','admin').eq('active',true).maybeSingle());
  if(!admin)return fail(403,'Nur aktive Administratoren dürfen Codes ausgeben.');
  const company=admin.company_id;
  if(body.action==='status'){
   const entries=await result(codes().select('employee_id,activated_at,claimed_at,expires_at').eq('company_id',company));
   return reply(200,{ok:true,entries});
  }
  const profile=await result(profiles().select('user_id,active,role').eq('company_id',company).eq('employee_number',n).maybeSingle());
  const code=codeText(),now=Date.now();
  const fields={issued_by:admin.user_id,issued_at:new Date(now).toISOString(),expires_at:new Date(now+86400000).toISOString(),code_digest:await digest(code),claimed_at:null};
  if(body.action==='create'){
   if(profile)return fail(409,'Personalnummer bereits vorhanden. Bitte die Mitarbeiterliste prüfen.');
   const first=String(body.first_name||'').trim(),last=String(body.last_name||'').trim(),days=body.annual_leave_days;
   if(!first||!last||first.length>100||last.length>100||!Number.isInteger(days)||days<0||days>60)return fail(400,'Name oder Urlaubstage prüfen.');
   const created=await api.auth.admin.createUser({email:alias(n),email_confirm:true,password:crypto.randomUUID()+crypto.randomUUID(),
    app_metadata:{gossenns_org:company}});
   if(created.error||!created.data.user)return fail(409,'Zugang konnte nicht angelegt werden. Nummer und Mitarbeiterliste prüfen.');
   const id=created.data.user.id;
   const inserted=await profiles().insert({user_id:id,company_id:company,role:'employee',active:true,employee_number:n,first_name:first,last_name:last,annual_leave_days:days});
   if(inserted.error){
    // Only clean up a newly created identity if the failed insert definitely left no profile.
    const exists=await result(profiles().select('user_id').eq('user_id',id).maybeSingle());
    if(!exists)await api.auth.admin.deleteUser(id);
    return fail(409,'Profil konnte nicht angelegt werden. Bitte Mitarbeiterliste prüfen.');
   }
   await result(codes().insert({...fields,employee_id:id,company_id:company,employee_number:n}));
  }else{
   if(!profile?.active||profile.role!=='employee'||profile.user_id===admin.user_id||body.employee_id!==profile.user_id)return fail(403,'Kein passendes Mitarbeiterkonto.');
   const account=await api.auth.admin.getUserById(profile.user_id);
   if(account.error||!isManaged(account.data.user,n,company))return fail(409,'Für dieses Konto bitte die E-Mail-Anmeldung verwenden.');
   const previous=await result(codes().select('issued_at,claimed_at').eq('employee_id',profile.user_id).maybeSingle());
   if(previous){
    if(previous.claimed_at&&now-Date.parse(previous.claimed_at)<120000)return fail(409,'Aktivierung läuft. Bitte zwei Minuten warten.');
    const saved=await result(codes().update(fields).eq('employee_id',profile.user_id).eq('company_id',company)
     .eq('issued_at',previous.issued_at).or('claimed_at.is.null,claimed_at.lt.'+new Date(now-120000).toISOString()).select('employee_id').maybeSingle());
    if(!saved)return fail(409,'Zugang wurde gerade geändert. Bitte Liste neu laden.');
   }else await result(codes().insert({...fields,employee_id:profile.user_id,company_id:company,employee_number:n}));
  }
  return reply(200,{ok:true,code:code.match(/.{4}/g).join('-'),expires_at:fields.expires_at});
 }catch{return fail(503,'Verbindung unterbrochen. Bitte zuerst die Mitarbeiterliste prüfen und bei Bedarf einen neuen Code ausgeben.')}
});
