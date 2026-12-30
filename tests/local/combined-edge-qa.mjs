import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {webcrypto,createHash} from 'node:crypto';
import pg from 'pg';
const {Pool}=pg;
export async function combinedTest({api,client,adminJWT,cwd}){
 const pool=new Pool({host:'127.0.0.1',port:15432,user:'postgres',password:'synthetic-db-password',database:'postgres',max:6});
 try{
  await client.query('create table public.companies(id uuid primary key default gen_random_uuid());create table public.profiles(user_id uuid primary key references auth.users(id),company_id uuid references public.companies(id),role text,active boolean,employee_number text,first_name text,last_name text,annual_leave_days integer,unique(company_id,employee_number));');
  await client.query(await fs.readFile(path.join(cwd,'supabase/migrations/20261230105715_employee_access_codes_service_only.sql'),'utf8'));
  const company=(await client.query('insert into public.companies default values returning id')).rows[0].id;
  const otherCompany=(await client.query('insert into public.companies default values returning id')).rows[0].id;
  async function createAdmin(email,cid){
   let a=await api('/admin/users','POST',{email,email_confirm:true,password:'SyntheticAdmin12345!'},adminJWT);assert.equal(a.status,200);let id=a.data.id||a.data.user.id;
   await client.query("insert into public.profiles values ($1,$2,'admin',true,'ADMIN','Demo','Chef',30)",[id,cid]);
   let login=await api('/token?grant_type=password','POST',{email,password:'SyntheticAdmin12345!'});assert.equal(login.status,200);return login.data.access_token
  }
  const adminToken=await createAdmin('chef-combined@example.test',company),otherToken=await createAdmin('other-chef@example.test',otherCompany);
  const authRes=(r)=>r.status>=200&&r.status<300?{data:{user:r.data.user||r.data},error:null}:{data:{user:null},error:{status:r.status,code:r.data.error_code,message:r.data.msg}};
  const auth={getUser:async token=>authRes(await api('/user','GET',undefined,token)),admin:{
   getUserById:async id=>authRes(await api('/admin/users/'+id,'GET',undefined,adminJWT)),
   createUser:async body=>authRes(await api('/admin/users','POST',body,adminJWT)),
   updateUserById:async(id,body)=>authRes(await api('/admin/users/'+id,'PUT',body,adminJWT)),
   listUsers:async({page,perPage})=>{let r=await api('/admin/users?page='+page+'&per_page='+perPage,'GET',undefined,adminJWT);return {data:r.data,error:r.status>=400?{status:r.status}:null}},
  }};
  function query(table){
   assert.ok(['profiles','employee_access_codes'].includes(table));
   let op='select',vals={},filters=[],projection='*',single=false;
   const ident=k=>{assert.match(k,/^[a-z_]+$/);return '"'+k+'"';};
   async function run(){
    let params=[],bind=x=>{params.push(x);return '$'+params.length};
    let fields=projection==='*'?'*':projection.split(',').map(k=>ident(k.trim())).join(',');
    let sql;
    if(op==='insert'){sql='insert into public.'+table+'('+Object.keys(vals).map(ident)+') values('+Object.values(vals).map(bind)+')'}
    else if(op==='update'){sql='update public.'+table+' set '+Object.entries(vals).map(([k,v])=>ident(k)+'='+bind(v)).join(',')}
    else sql='select '+fields+' from public.'+table;
    if(filters.length)sql+=' where '+filters.map(f=>f(bind)).join(' and ');
    if(op!=='select')sql+=' returning '+fields;
    try{let r=await pool.query(sql,params);let rows=JSON.parse(JSON.stringify(r.rows));return {data:single?rows[0]??null:rows,error:null}}
    catch(e){return {data:null,error:{message:e.message,code:e.code}}}
   }
   const q={select:(x='*')=>{projection=x;return q},eq:(k,v)=>{filters.push(bind=>ident(k)+'='+bind(v));return q},
    gt:(k,v)=>{filters.push(bind=>ident(k)+'>'+bind(v));return q},is:(k,v)=>{assert.equal(v,null);filters.push(()=>ident(k)+' is null');return q},
    or:(x)=>{const [,before]=x.split('claimed_at.lt.');filters.push(bind=>'(claimed_at is null or claimed_at<'+bind(before)+')');return q},
    insert:v=>{op='insert';vals=v;return q},update:v=>{op='update';vals=v;return q},maybeSingle:()=>{single=true;return q},
    then:(yes,no)=>run().then(yes,no)};
   return q
  }
  const raw=await fs.readFile(path.join(cwd,'supabase/functions/employee-access/index.js'),'utf8');
  let handler;const adapter={from:query,auth};
  vm.runInNewContext(raw.replace(/import \{createClient\} from .*?;/,'const createClient=globalThis.createClient;'),{
    Request,Response,Headers,TextEncoder,crypto:webcrypto,Deno:{env:{get:k=>({SUPABASE_URL:'http://127.0.0.1:19099',SUPABASE_SERVICE_ROLE_KEY:'synthetic-key'}[k])},serve:fn=>handler=fn},createClient:()=>adapter});
  async function request(body,token=adminToken){
   const r=await handler(new Request('https://synthetic.invalid',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token,origin:'https://personalpilot.vercel.app'},body:JSON.stringify(body)}));
   return {status:r.status,body:await r.json()}
  }
  const create=(number,token)=>request({action:'create',number,first_name:'Demo',last_name:'User',annual_leave_days:30},token);
  const redeem=(number,code,password)=>request({action:'redeem',number,code,password},'anon');
  const login=(number,password)=>api('/token?grant_type=password','POST',{email:'personal-'+number.toLowerCase()+'@zugang.gossenns.invalid',password});
  let a=await create('QA-EDGE-101');assert.equal(a.status,200,JSON.stringify(a.body));
  const codeRow=(await client.query("select employee_id, code_digest, activated_at from public.employee_access_codes where employee_number='QA-EDGE-101'")).rows[0];
  assert.equal(codeRow.code_digest,createHash('sha256').update(a.body.code.replaceAll('-','')).digest('hex'));assert.equal(codeRow.activated_at,null);
  assert.equal((await redeem('QA-EDGE-101','2222-2222-2222-2222-2222','ChosenReal12345!')).status,400);
  const parallel=await Promise.all([redeem('QA-EDGE-101',a.body.code,'ChosenReal12345!'),redeem('QA-EDGE-101',a.body.code,'ChosenReal12345!')]);assert.deepEqual(parallel.map(v=>v.status).sort(),[200,400],JSON.stringify(parallel));
  let signed=await login('QA-EDGE-101','ChosenReal12345!');assert.equal(signed.status,200);assert.equal((await request({action:'self-status'},signed.data.access_token)).body.ready,true);
  assert.equal((await request({action:'replace',number:'QA-EDGE-101',employee_id:codeRow.employee_id},otherToken)).status,403);
  console.log('PASS candidate Edge handler + real Postgres atomic claim + real GoTrue managed create, parallel redeem, sign-in, self-status and cross-tenant deny');
  let rep=await request({action:'replace',number:'QA-EDGE-101',employee_id:codeRow.employee_id});assert.equal(rep.status,200);
  assert.equal((await redeem('QA-EDGE-101',a.body.code,'NewReal12345!')).status,400);
  assert.equal((await redeem('QA-EDGE-101',rep.body.code,'NewReal12345!')).status,200);
  assert.equal((await login('QA-EDGE-101','ChosenReal12345!')).status,400);assert.equal((await login('QA-EDGE-101','NewReal12345!')).status,200);
  assert.ok((await api('/token?grant_type=refresh_token','POST',{refresh_token:signed.data.refresh_token})).status>=400);
  assert.ok((await api('/user','GET',undefined,signed.data.access_token)).status>=400);
  const oldSid=JSON.parse(Buffer.from(signed.data.access_token.split('.')[1],'base64url')).session_id;assert.equal((await client.query('select exists(select 1 from auth.sessions where id=$1) exists',[oldSid])).rows[0].exists,false);
  console.log('PASS candidate replacement and real Auth reset revoke previous refresh/session; old password denied, new works');
  let dupe=await Promise.all([create('QA-EDGE-102'),create('QA-EDGE-102')]);
  assert.equal(dupe.filter(v=>v.status===200).length,1,JSON.stringify(dupe));
  assert.equal((await client.query("select count(*)::int n from public.profiles where employee_number='QA-EDGE-102'")).rows[0].n,1);
  assert.equal((await client.query("select count(*)::int n from public.employee_access_codes where employee_number='QA-EDGE-102'")).rows[0].n,1);
  console.log('PASS concurrent create one account/profile/code only');
  let expired=await create('QA-EDGE-103');assert.equal(expired.status,200);await client.query("update public.employee_access_codes set expires_at=now()-interval '1 minute' where employee_number='QA-EDGE-103'");
  assert.equal((await redeem('QA-EDGE-103',expired.body.code,'ChosenReal12345!')).status,400);console.log('PASS expired code rejected by actual database comparison');
  await client.query("create function public.qa_repair_fault() returns trigger language plpgsql as $$begin if new.employee_number='QA-REPAIR' then raise exception 'synthetic insert fault';end if;return new;end$$;create trigger qa_repair_fault before insert on public.employee_access_codes for each row execute function public.qa_repair_fault()");
  let fail=await create('QA-REPAIR');assert.equal(fail.status,503,JSON.stringify(fail.body));
  await client.query('drop trigger qa_repair_fault on public.employee_access_codes');
  let recover=await create('QA-REPAIR');assert.equal(recover.status,200,JSON.stringify(recover.body));
  assert.equal((await client.query("select count(*)::int n from public.profiles where employee_number='QA-REPAIR'")).rows[0].n,1);
  console.log('PASS real database code insert failure then exact create retry repairs one managed identity');
  let final=await create('QA-FINALIZE');assert.equal(final.status,200);
  await client.query("create function public.qa_finalize_fault() returns trigger language plpgsql as $$begin if new.employee_number='QA-FINALIZE' and new.activated_at is distinct from old.activated_at then raise exception 'synthetic finalization fault';end if;return new;end$$;create trigger qa_finalize_fault before update on public.employee_access_codes for each row execute function public.qa_finalize_fault()");
  let denied=await redeem('QA-FINALIZE',final.body.code,'FinalReal12345!');assert.equal(denied.status,503);assert.equal(denied.body.code,'PASSWORD_SAVED_STATUS_UNKNOWN');
  let validLogin=await login('QA-FINALIZE','FinalReal12345!');assert.equal(validLogin.status,200);assert.equal((await request({action:'self-status'},validLogin.data.access_token)).body.ready,false);
  console.log('PASS real DB activation finalization failure reported honestly; actual password saved but self-status stays pending');
  for(let n=104;n<109;n++)assert.equal((await create('QA-EDGE-'+n)).status,200);
  console.log('PASS five sequential real managed creates without SMTP');
  console.log('RESULT combined candidate Edge+real Auth+PostgreSQL PASS (PostgREST wire adapter simulated; all local)');
 }finally{await pool.end()}
}
