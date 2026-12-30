#!/usr/bin/env node
// Synthetic PostgreSQL 17 tests. Run using local EmbeddedPostgres installation.
// No production network, accounts or records. Use an unused loopback port and isolated PG directory.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
const pkg=process.env.EMBEDDED_POSTGRES_ENTRY;
if(!pkg)throw Error('Set EMBEDDED_POSTGRES_ENTRY to the installed embedded-postgres/dist/index.js');
const {default:EmbeddedPostgres}=await import(pathToFileURL(pkg).href);
const proposal=resolve(process.argv[2]||'personalpilot-leave-admin-proposal.sql');
const dbpath=resolve(process.argv[3]||dirname(proposal)+'/local-pg');
const pg=new EmbeddedPostgres({databaseDir:dbpath,user:'postgres',password:'synthetic-local-tests-only',port:Number(process.env.PG_TEST_PORT||15433),persistent:false,autoRehydrateSymlinks:true,initdbFlags:['--locale=C','--encoding=UTF8'],postgresFlags:['-h','127.0.0.1','-k',''],onLog:()=>{}});
let c,c2;
const a='10000000-0000-0000-0000-000000000001', b='10000000-0000-0000-0000-000000000002';
const boss='20000000-0000-0000-0000-000000000001',emp='20000000-0000-0000-0000-000000000002',other='20000000-0000-0000-0000-000000000003',otherBoss='20000000-0000-0000-0000-000000000004',inactive='20000000-0000-0000-0000-000000000005',inactiveBoss='20000000-0000-0000-0000-000000000006';
const req='30000000-0000-0000-0000-000000000001', req2='30000000-0000-0000-0000-000000000002', req3='30000000-0000-0000-0000-000000000003';
const asOn=async (client,uid,body,role='authenticated')=>{
 await client.query('begin');
 try{await client.query('set local role '+role);await client.query("select set_config('request.jwt.claim.sub',$1,true)",[uid||'']);const result=await body();await client.query('commit');return result;}
 catch(err){await client.query('rollback');throw err;}
};
const as=(uid,body,role='authenticated')=>asOn(c,uid,body,role);
const allowance=(uid,target,year=2027,entitlement=28.5,carryover=4.5)=>as(uid,()=>c.query('select public.set_leave_balance($1,$2,$3,$4) as result',[target,year,entitlement,carryover]));
const reject=async (fn,code)=>assert.rejects(fn,e=>e.code===code);
try{
 await pg.initialise();await pg.start();c=pg.getPgClient();await c.connect();
 // Minimal schema mirrors relevant observed live column types, constraints and access policies. No actual records copied.
 await c.query(`
 create role anon; create role authenticated;
 create schema auth; grant usage on schema auth to anon,authenticated;
 create function auth.uid() returns uuid language sql stable as $uid$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$uid$;
 create table public.companies(id uuid primary key);
 create table public.profiles(user_id uuid primary key,company_id uuid not null references public.companies(id),role text not null check(role in('admin','employee')),annual_leave_days numeric(5,2) not null default 30,active boolean not null default true);
 create table public.leave_balances(id uuid primary key default gen_random_uuid(),company_id uuid not null references public.companies(id),employee_id uuid not null references public.profiles(user_id),year integer not null,entitlement numeric(5,2) not null default 30,carryover numeric(5,2) not null default 0,unique(employee_id,year));
 create table public.leave_requests(id uuid primary key default gen_random_uuid(),company_id uuid not null references public.companies(id),employee_id uuid not null references public.profiles(user_id),start_date date not null,end_date date not null,days numeric(5,2) not null check(days>0),reason text,status text not null default 'pending' check(status in('pending','approved','rejected','cancelled')),reviewed_by uuid references public.profiles(user_id),reviewed_at timestamptz,created_at timestamptz default now(),check(end_date>=start_date));
 create function public.is_company_admin(target_company uuid) returns boolean language sql stable security definer set search_path='' as $f$select exists(select 1 from public.profiles p where p.user_id=(select auth.uid()) and p.company_id=target_company and p.role='admin' and p.active=true)$f$;
 grant select,insert,update,delete on all tables in schema public to authenticated;
 alter table public.profiles enable row level security;
 create policy profile_read on public.profiles for select to authenticated using(user_id=(select auth.uid()) or public.is_company_admin(company_id));
 alter table public.leave_balances enable row level security;
 create policy balance_read on public.leave_balances for select to authenticated using(employee_id=(select auth.uid()) or public.is_company_admin(company_id));
 alter table public.leave_requests enable row level security;
 create policy leave_read on public.leave_requests for select to authenticated using(employee_id=(select auth.uid()) or public.is_company_admin(company_id));
 create policy leave_admin_update on public.leave_requests for update to authenticated using(public.is_company_admin(company_id)) with check(public.is_company_admin(company_id));
 `);
 await c.query('insert into public.companies values($1),($2)',[a,b]);
 await c.query("insert into public.profiles(user_id,company_id,role,annual_leave_days,active) values($1,$7,'admin',30,true),($2,$7,'employee',30,true),($3,$8,'employee',30,true),($4,$8,'admin',30,true),($5,$7,'employee',30,false),($6,$7,'admin',30,false)",[boss,emp,other,otherBoss,inactive,inactiveBoss,a,b]);
 await c.query("insert into public.leave_requests(id,company_id,employee_id,start_date,end_date,days) values($1,$4,$5,'2027-01-11','2027-01-12',2),($2,$4,$5,'2027-02-01','2027-02-02',2),($3,$4,$5,'2027-03-01','2027-03-01',1)",[req,req2,req3,a,emp]);
 await c.query(readFileSync(proposal,'utf8'));
 const saved=(await allowance(boss,emp)).rows[0].result;
 assert.equal(saved.entitlement,28.5); assert.equal(saved.carryover,4.5); assert.equal(saved.year,2027);
 assert.deepEqual((await c.query('select entitlement,carryover,year from public.leave_balances where employee_id=$1',[emp])).rows,[{entitlement:'28.50',carryover:'4.50',year:2027}]);
 await allowance(boss,emp,2027,29,3);await allowance(boss,emp,2028,31,0);
 assert.equal((await c.query('select count(*)::int as n from public.leave_balances where employee_id=$1',[emp])).rows[0].n,2);
 assert.equal((await c.query('select annual_leave_days from public.profiles where user_id=$1',[emp])).rows[0].annual_leave_days,'30.00');
 const audit=(await c.query('select actor_id,entitlement_year,old_entitlement,old_carryover,new_entitlement,new_carryover from personalpilot_leave_private.balance_audit order by id')).rows;
 assert.equal(audit.length,3); assert.equal(audit[0].actor_id,boss);assert.equal(audit[0].old_entitlement,'30.00');assert.equal(audit[1].old_entitlement,'28.50');assert.equal(audit[1].old_carryover,'4.50');
 await reject(()=>allowance(emp,emp),'42501');
 await reject(()=>allowance(boss,other),'42501');
 await reject(()=>allowance(boss,inactive),'42501');
 await reject(()=>allowance(inactiveBoss,emp),'42501');
 await reject(()=>allowance(boss,emp,2027,61,0),'22023');
 await reject(()=>allowance(boss,emp,2027,28.3,0),'22023');
 await reject(()=>allowance(boss,emp,2027,28,0.3),'22023');
 await reject(()=>allowance(boss,emp,2201,28,0),'22023');
 await reject(()=>as(null,()=>c.query('select public.set_leave_balance($1,2027,30,0)',[emp]),'anon'),'42501');
 await reject(()=>as(boss,()=>c.query('select * from personalpilot_leave_private.balance_audit')),'42501');
 assert.equal((await as(boss,()=>c.query('update public.leave_balances set entitlement=60 where employee_id=$1',[emp]))).rowCount,0);
 assert.equal((await as(emp,()=>c.query('select entitlement from public.leave_balances where employee_id=$1 and year=2027',[emp]))).rows[0].entitlement,'29.00');
 assert.equal((await as(otherBoss,()=>c.query('select entitlement from public.leave_balances where employee_id=$1',[emp]))).rowCount,0);

 const approved=await as(boss,()=>c.query("update public.leave_requests set status='approved',reviewed_by=$2,reviewed_at='2000-01-01' where id=$1 and status='pending' returning *",[req,emp]));
 assert.equal(approved.rows[0].reviewed_by,boss);assert.equal(approved.rows[0].status,'approved');assert(new Date(approved.rows[0].reviewed_at)>new Date('2020-01-01'));
 assert.equal((await as(boss,()=>c.query("update public.leave_requests set status='rejected' where id=$1 and status='pending'",[req]))).rowCount,0);
 await reject(()=>as(boss,()=>c.query("update public.leave_requests set status='rejected' where id=$1",[req])),'22023');
 await reject(()=>as(boss,()=>c.query("update public.leave_requests set status='approved',days=1 where id=$1",[req2])),'22023');
 await reject(()=>as(boss,()=>c.query("update public.leave_requests set status='cancelled' where id=$1",[req2])),'22023');
 assert.equal((await as(emp,()=>c.query("update public.leave_requests set status='approved' where id=$1",[req2]))).rowCount,0);
 assert.equal((await as(otherBoss,()=>c.query("update public.leave_requests set status='approved' where id=$1",[req2]))).rowCount,0);
 assert.equal((await as(inactiveBoss,()=>c.query("update public.leave_requests set status='approved' where id=$1",[req2]))).rowCount,0);
 assert.equal((await as(boss,()=>c.query("update public.leave_requests set status='rejected' where id=$1 returning status",[req2]))).rows[0].status,'rejected');
 assert.equal((await c.query('select status from public.leave_requests where id=$1',[req3])).rows[0].status,'pending');
 // Real two-connection concurrency: a same-row approval/rejection race must only affect one row.
 c2=pg.getPgClient();await c2.connect();
 const reviewAction=(client,status)=>asOn(client,boss,()=>client.query("update public.leave_requests set status=$2 where id=$1 and status='pending' returning status",[req3,status]));
 const concurrent=await Promise.all([reviewAction(c,'approved'),reviewAction(c2,'rejected')]);
 assert.equal(concurrent.reduce((sum,x)=>sum+x.rowCount,0),1);
 assert(['approved','rejected'].includes((await c.query('select status from public.leave_requests where id=$1',[req3])).rows[0].status));
 // Concurrent edit of the same annual account must serialize audit old/new values.
 const balanceAction=(client,n)=>asOn(client,boss,()=>client.query('select public.set_leave_balance($1,2029,$2,0)',[emp,n]));
 await Promise.all([balanceAction(c,25),balanceAction(c2,26)]);
 const concurrentAudit=(await c.query('select old_entitlement,new_entitlement from personalpilot_leave_private.balance_audit where employee_id=$1 and entitlement_year=2029 order by id',[emp])).rows;
 assert.equal(concurrentAudit.length,2);assert.equal(concurrentAudit[0].old_entitlement,'30.00');assert.equal(concurrentAudit[1].old_entitlement,concurrentAudit[0].new_entitlement);
 assert.equal((await c.query('select entitlement from public.leave_balances where employee_id=$1 and year=2029',[emp])).rows[0].entitlement,concurrentAudit[1].new_entitlement);
 console.log('PASS PostgreSQL: year-specific create/upsert/other year, preserve default, audit old/new, active same-company admin role, rejects employee/cross-company/inactive/anonymous/invalid inputs and direct balance writes; pending-only server-owned review, immutable fields, forged reviewer/timestamp overwritten, duplicate and invalid status rejected, employee/other-company/inactive-admin update denied; two-connection concurrent review and allowance audit serialization passed.');
}finally{if(c2)await c2.end();if(c)await c.end();await pg.stop().catch(()=>{});}
