#!/usr/bin/env node
// Synthetic PostgreSQL test with a mock storage.objects schema. Does not upload or download actual files.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve,dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
const entry=process.env.EMBEDDED_POSTGRES_ENTRY;if(!entry)throw Error('Set EMBEDDED_POSTGRES_ENTRY to embedded-postgres/dist/index.js');
const {default:EmbeddedPostgres}=await import(pathToFileURL(entry).href);
const proposal=resolve(process.argv[2]||'personalpilot-payroll-proposal.sql');
const pg=new EmbeddedPostgres({databaseDir:resolve(process.argv[3]||dirname(proposal)+'/local-pg'),user:'postgres',password:'synthetic-local-tests-only',port:Number(process.env.PG_TEST_PORT||15435),persistent:false,autoRehydrateSymlinks:true,initdbFlags:['--locale=C','--encoding=UTF8'],postgresFlags:['-h','127.0.0.1','-k',''],onLog:()=>{}});
let c;
const a='10000000-0000-0000-0000-000000000001',b='10000000-0000-0000-0000-000000000002',boss='20000000-0000-0000-0000-000000000001',emp='20000000-0000-0000-0000-000000000002',other='20000000-0000-0000-0000-000000000003',otherBoss='20000000-0000-0000-0000-000000000004',inactive='20000000-0000-0000-0000-000000000005',peer='20000000-0000-0000-0000-000000000006',pending='20000000-0000-0000-0000-000000000007';
const valid=a+'/'+emp+'/published.pdf',unlinked=a+'/'+emp+'/unlinked.pdf',bad=a+'/'+other+'/bad.pdf',historical=a+'/'+inactive+'/history.pdf',pendingPath=a+'/'+pending+'/pending.pdf',cleanup=a+'/'+emp+'/cleanup.pdf';
const as=async(uid,body,role='authenticated')=>{await c.query('begin');try{await c.query('set local role '+role);await c.query("select set_config('request.jwt.claim.sub',$1,true)",[uid||'']);const r=await body();await c.query('commit');return r;}catch(e){await c.query('rollback');throw e;}};
const reject=(fn,code)=>assert.rejects(fn,e=>e.code===code);
const object=(uid,path,bucket='payroll-pdfs')=>as(uid,()=>c.query('insert into storage.objects(bucket_id,name) values($1,$2) returning id',[bucket,path]));
const metadata=(uid,company,employee,path,uploadedBy=uid)=>as(uid,()=>c.query("insert into public.payroll_documents(company_id,employee_id,payroll_year,payroll_month,file_name,storage_path,uploaded_by,created_at) values($1,$2,2027,1,'test.pdf',$3,$4,'2000-01-01') returning id,created_at",[company,employee,path,uploadedBy]));
const canReadDoc=async(uid,path)=>(await as(uid,()=>c.query('select id from public.payroll_documents where storage_path=$1',[path]))).rowCount;
const canReadObject=async(uid,path,bucket='payroll-pdfs')=>(await as(uid,()=>c.query('select id from storage.objects where name=$1 and bucket_id=$2',[path,bucket]))).rowCount;
try{
 await pg.initialise();await pg.start();c=pg.getPgClient();await c.connect();
 await c.query(`
 create role anon;create role authenticated;create schema auth;create schema storage;grant usage on schema auth,storage to anon,authenticated;
 create function auth.uid() returns uuid language sql stable as $uid$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$uid$;
 create table public.companies(id uuid primary key);
 create table public.profiles(user_id uuid primary key,company_id uuid not null references public.companies(id),role text not null,active boolean not null default true,ready boolean not null default true);
 create table public.payroll_documents(id uuid primary key default gen_random_uuid(),company_id uuid not null references public.companies(id),employee_id uuid not null references public.profiles(user_id),payroll_year integer not null,payroll_month integer not null check(payroll_month between 1 and 12),file_name text not null,storage_path text unique not null,uploaded_by uuid references public.profiles(user_id),created_at timestamptz not null default now());
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text not null,name text not null,unique(bucket_id,name));
 create function public.is_company_admin(target_company uuid) returns boolean language sql stable security definer set search_path='' as $f$select exists(select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.company_id=target_company and p.role='admin' and p.active=true)$f$;
 create function public.test_ready() returns boolean language sql stable security definer set search_path='' as $f$select exists(select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.ready=true)$f$;
 grant select,insert,update,delete on all tables in schema public,storage to authenticated;
 alter table public.profiles enable row level security;create policy profile_read on public.profiles for select to authenticated using(user_id=(select auth.uid()) or public.is_company_admin(company_id));
 alter table public.payroll_documents enable row level security;
 create policy payroll_read on public.payroll_documents for select to authenticated using(employee_id=(select auth.uid()) or public.is_company_admin(company_id));
 create policy payroll_admin_insert on public.payroll_documents for insert to authenticated with check(public.is_company_admin(company_id) and uploaded_by=(select auth.uid()));
 create policy payroll_admin_update on public.payroll_documents for update to authenticated using(public.is_company_admin(company_id)) with check(public.is_company_admin(company_id));
 create policy payroll_admin_delete on public.payroll_documents for delete to authenticated using(public.is_company_admin(company_id));
 create policy personalpilot_ready_gate on public.payroll_documents as restrictive for all to authenticated using(public.test_ready()) with check(public.test_ready());
 alter table storage.objects enable row level security;
 create policy payroll_admin_select on storage.objects for select to authenticated using(bucket_id='payroll-pdfs' and exists(select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.company_id::text=split_part(objects.name,'/',1) and p.role='admin' and p.active=true));
 create policy payroll_employee_select_own on storage.objects for select to authenticated using(bucket_id='payroll-pdfs' and split_part(name,'/',2)=((select auth.uid()))::text and exists(select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.company_id::text=split_part(objects.name,'/',1) and p.active=true));
 create policy payroll_admin_insert on storage.objects for insert to authenticated with check(bucket_id='payroll-pdfs' and exists(select 1 from public.profiles admin join public.profiles employee on employee.company_id=admin.company_id where admin.user_id=(select auth.uid()) and admin.role='admin' and admin.active=true and employee.user_id::text=split_part(objects.name,'/',2) and employee.active=true and admin.company_id::text=split_part(objects.name,'/',1)));
 create policy payroll_admin_delete on storage.objects for delete to authenticated using(bucket_id='payroll-pdfs' and exists(select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.company_id::text=split_part(objects.name,'/',1) and p.role='admin' and p.active=true));
 create policy other_bucket_all on storage.objects for all to authenticated using(bucket_id='other-bucket') with check(bucket_id='other-bucket');
 create policy personalpilot_ready_payroll_storage on storage.objects as restrictive for all to authenticated using(bucket_id<>'payroll-pdfs' or public.test_ready()) with check(bucket_id<>'payroll-pdfs' or public.test_ready());
 `);
 await c.query('insert into public.companies values($1),($2)',[a,b]);
 await c.query("insert into public.profiles values($1,$8,'admin',true,true),($2,$8,'employee',true,true),($3,$9,'employee',true,true),($4,$9,'admin',true,true),($5,$8,'employee',false,true),($6,$8,'employee',true,true),($7,$8,'employee',true,false)",[boss,emp,other,otherBoss,inactive,peer,pending,a,b]);
 for(const path of [bad,historical,pendingPath])await c.query("insert into storage.objects(bucket_id,name)values('payroll-pdfs',$1)",[path]);
 for(const [employee,path] of [[other,bad],[inactive,historical],[pending,pendingPath]])await c.query("insert into public.payroll_documents(company_id,employee_id,payroll_year,payroll_month,file_name,storage_path,uploaded_by)values($1,$2,2027,1,'test.pdf',$3,$4)",[a,employee,path,boss]);
 // Synthetic deliberately broad baseline confirms the test fixture exercises additional policy restrictions.
 assert.equal(await canReadDoc(boss,bad),1);assert.equal(await canReadObject(boss,bad),1);assert.equal(await canReadDoc(inactive,historical),1);
 await c.query(readFileSync(proposal,'utf8'));
 assert.equal(await canReadDoc(boss,bad),0);assert.equal(await canReadObject(boss,bad),0);assert.equal(await canReadDoc(other,bad),0);
 assert.equal(await canReadDoc(inactive,historical),0);assert.equal(await canReadObject(inactive,historical),0);
 assert.equal(await canReadDoc(boss,historical),1);assert.equal(await canReadObject(boss,historical),1);
 assert.equal(await canReadDoc(pending,pendingPath),0);assert.equal(await canReadObject(pending,pendingPath),0); // independent existing restrictive readiness still applies.
 assert.equal(await canReadDoc(boss,pendingPath),1);
 
 // Actual insert/SELECT/update behavior under synthetic RLS and trigger.
 await object(boss,valid);await object(boss,unlinked);await object(boss,cleanup);
 assert.equal(await canReadObject(emp,valid),0);assert.equal(await canReadObject(emp,unlinked),0);
 assert.equal(await canReadObject(boss,unlinked),1);
 const published=(await metadata(boss,a,emp,valid)).rows[0];assert(new Date(published.created_at)>new Date('2020-01-01'));
 assert.equal(await canReadDoc(emp,valid),1);assert.equal(await canReadObject(emp,valid),1);
 assert.equal(await canReadDoc(peer,valid),0);assert.equal(await canReadObject(peer,valid),0);
 assert.equal(await canReadDoc(otherBoss,valid),0);assert.equal(await canReadObject(otherBoss,valid),0);
 assert.equal(await canReadObject(emp,unlinked),0);
 assert.equal((await as(boss,()=>c.query("delete from storage.objects where bucket_id='payroll-pdfs' and name=$1 returning name",[cleanup]))).rowCount,1);
 await reject(()=>object(boss,a+'/'+other+'/x.pdf'),'42501');
 await reject(()=>object(boss,a+'/'+emp+'/sub/x.pdf'),'42501');
 await reject(()=>object(boss,a+'/'+emp+'/x.png'),'42501');
 await reject(()=>object(boss,a+'/'+inactive+'/x.pdf'),'42501');
 await reject(()=>object(emp,a+'/'+emp+'/x.pdf'),'42501');
 await reject(()=>metadata(boss,a,other,bad),'42501');
 await reject(()=>metadata(boss,a,emp,pendingPath),'22023');
 await reject(()=>metadata(boss,a,emp,a+'/'+emp+'/missing.pdf'),'22023');
 await reject(()=>metadata(boss,a,emp,unlinked,emp),'42501');
 await reject(()=>metadata(emp,a,emp,unlinked),'42501');
 await reject(()=>as(boss,()=>c.query('update public.payroll_documents set storage_path=$2 where id=$1',[published.id,unlinked])),'22023');
 await reject(()=>as(boss,()=>c.query('update public.payroll_documents set employee_id=$2 where id=$1',[published.id,peer])),'22023');
 await reject(()=>as(boss,()=>c.query('update public.payroll_documents set uploaded_by=$2 where id=$1',[published.id,emp])),'22023');
 assert.equal((await as(boss,()=>c.query("update public.payroll_documents set file_name='corrected.pdf' where id=$1 returning file_name",[published.id]))).rows[0].file_name,'corrected.pdf');
 await object(emp,'anything.png','other-bucket');assert.equal(await canReadObject(peer,'anything.png','other-bucket'),1);
 console.log('PASS PostgreSQL: synthetic tenant and active-account policy checks passed; valid same-company upload/publish/download, unpublished object hidden from employee, admin cleanup and historical inactive access, pending readiness composition, invalid path/extension/inactive target/forged metadata rejected, immutable assignment, other buckets unaffected.');
}finally{if(c)await c.end();await pg.stop().catch(()=>{});}
