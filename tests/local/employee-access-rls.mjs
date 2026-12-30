import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const cwd=path.resolve(import.meta.dirname,'../..');
const gate=await fs.readFile(path.join(cwd,'docs/reviewed-sql/01-employee-access-gate.sql'),'utf8');
const baseline=await fs.readFile(path.join(cwd,'supabase/migrations/20261230105715_employee_access_codes_service_only.sql'),'utf8');
const pg=new EmbeddedPostgres({databaseDir:process.env.QA_PG_DIR||path.join('/tmp','personalpilot-rls-'+Date.now()),user:'postgres',password:'synthetic-db-password',port:Number(process.env.PG_TEST_PORT||15434),persistent:false,autoRehydrateSymlinks:true,initdbFlags:['--locale=C','--encoding=UTF8'],postgresFlags:['-h','127.0.0.1','-k',''],onLog:()=>{},onError:e=>console.log('PG',String(e))});
let db;
const admin='10000000-0000-4000-8000-000000000001',emp='10000000-0000-4000-8000-000000000002',other='10000000-0000-4000-8000-000000000003',legacy='10000000-0000-4000-8000-000000000004',tenant='10000000-0000-4000-8000-000000000010',tenantB='10000000-0000-4000-8000-000000000011',session='10000000-0000-4000-8000-000000000020';
const tables=['companies','company_messages','leave_balances','leave_requests','payroll_documents','push_subscriptions','work_sessions'];
const ids=[admin,emp,other,legacy];
async function q(sql,params=[]){return db.query(sql,params)}
async function impersonate(user,sid=session){await q('set role authenticated');await q("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:user,session_id:sid})])}
async function owner(){await q('reset role')}
async function counts(){let out={};for(const t of tables)out[t]=Number((await q('select count(*) from public.'+t)).rows[0].count);out.profiles=Number((await q('select count(*) from public.profiles')).rows[0].count);out.payroll=Number((await q("select count(*) from storage.objects where bucket_id='payroll-pdfs'")).rows[0].count);out.otherBucket=Number((await q("select count(*) from storage.objects where bucket_id='unrelated'")).rows[0].count);return out}
function verifyReady(out){for(const t of tables)assert.ok(out[t]>0,t);assert.equal(out.payroll,1);assert.equal(out.otherBucket,1)}
function verifyPending(out){for(const t of tables)assert.equal(out[t],0,t);assert.equal(out.payroll,0);assert.equal(out.profiles,1);assert.equal(out.otherBucket,1)}
try{
 await pg.initialise();await pg.start();db=pg.getPgClient();await db.connect();
 await q(`create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;
 create schema auth;create schema storage;grant usage on schema auth,storage to authenticated;
 create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
 create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
 create table auth.users(id uuid primary key,raw_app_meta_data jsonb);
 create table auth.sessions(id uuid primary key,user_id uuid references auth.users);
 create table public.companies(id uuid primary key,company_id uuid);
 create table public.profiles(user_id uuid primary key,company_id uuid references public.companies(id),role text,active boolean,employee_number text);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,company_id uuid);
 `);
 for(const t of tables.filter(t=>t!=='companies'))await q('create table public.'+t+'(id uuid primary key default gen_random_uuid(),company_id uuid,employee_id uuid)');
 // A synthetic existing permissive policy: matching tenant selected via own profile.
 // Deliberately broad enough to prove the new restrictive gate independently.
 await q("create function public.synthetic_tenant() returns uuid language sql stable security definer set search_path='' as $$select company_id from public.profiles where user_id=auth.uid()$$");
 for(const t of tables){await q('alter table public.'+t+' enable row level security');await q('grant select,insert,update,delete on public.'+t+' to authenticated');await q('create policy original_company on public.'+t+' for all to authenticated using(company_id=public.synthetic_tenant()) with check(company_id=public.synthetic_tenant())')}
 await q("alter table public.profiles enable row level security; grant select,insert,update,delete on public.profiles to authenticated; create policy original_profile on public.profiles for all to authenticated using(company_id=public.synthetic_tenant()) with check(company_id=public.synthetic_tenant());alter table storage.objects enable row level security;grant select,insert,update,delete on storage.objects to authenticated;create policy original_storage on storage.objects for all to authenticated using(company_id=public.synthetic_tenant()) with check(company_id=public.synthetic_tenant())");
 await q('insert into public.companies values ($1,$1),($2,$2)',[tenant,tenantB]);
 for(const id of ids){await q('insert into auth.users values($1,$2)',[id,id===emp?{gossenns_org:tenant}:{}]);await q('insert into public.profiles values ($1,$2,$3,true,$4)',[id,id===other?tenantB:tenant,id===admin?'admin':'employee',id===emp?'QA-1':id===admin?'ADMIN':id===legacy?'LEGACY':'OTHER'])}
 await q('insert into auth.sessions values ($1,$2)',[session,emp]);
 for(const t of tables.filter(t=>t!=='companies')){await q('insert into public.'+t+'(company_id,employee_id) values($1,$2),($3,$4)',[tenant,emp,tenantB,other])}
 await q("insert into storage.objects(bucket_id,company_id) values('payroll-pdfs',$1),('unrelated',$1),('payroll-pdfs',$2)",[tenant,tenantB]);
 await q(baseline);await q('insert into public.employee_access_codes(employee_id,company_id,employee_number,issued_by,code_digest,expires_at) values($1,$2,$3,$4,$5,now()+interval \'1 hour\')',[emp,tenant,'QA-1',admin,'a'.repeat(64)]);
 await q(gate);
 await impersonate(admin);verifyReady(await counts());console.log('PASS existing active admin not locked out');
 await impersonate(legacy);verifyReady(await counts());console.log('PASS legacy active email employee access unchanged');
 await impersonate(emp);verifyPending(await counts());console.log('PASS pending employee sees self profile only; every business table/payroll denied');
 try{await q('insert into public.work_sessions(company_id,employee_id) values($1,$2)',[tenant,emp]);throw Error('pending write succeeded')}catch(e){if(e.message==='pending write succeeded')throw e;assert.equal(e.code,'42501')}
 try{await q('select * from public.employee_access_codes');throw Error('client read code table succeeded')}catch(e){if(e.message==='client read code table succeeded')throw e;assert.equal(e.code,'42501')}
 console.log('PASS pending write and direct code-table access denied');
 await owner();await q('update public.employee_access_codes set activated_at=now() where employee_id=$1',[emp]);await impersonate(emp);verifyReady(await counts());console.log('PASS activated managed employee restored expected tenant access');
 assert.equal(Number((await q('select count(*) from public.companies')).rows[0].count),1);
 await owner();await q('delete from auth.sessions where user_id=$1',[emp]);await impersonate(emp);verifyPending(await counts());console.log('PASS revoked stale session denied even though JWT claim persists');
 await owner();await q('insert into auth.sessions values ($1,$2)',[session,emp]);await q('update public.profiles set active=false where user_id=$1',[emp]);await impersonate(emp);verifyPending(await counts());console.log('PASS deactivated managed employee denied business access');
 await owner();await q('update public.profiles set active=true where user_id=$1',[emp]);await q('delete from public.employee_access_codes where employee_id=$1',[emp]);await impersonate(emp);verifyPending(await counts());console.log('PASS managed orphan without code row denied business access');
 console.log('RESULT SQL gate PASS on PostgreSQL 17.12 synthetic schema; live policy integration not changed/tested.');
}catch(e){console.error('FAIL',e);process.exitCode=1}
finally{if(db)await db.end().catch(()=>{});await Promise.race([pg.stop().catch(()=>{}),new Promise(r=>setTimeout(r,2000))])}
