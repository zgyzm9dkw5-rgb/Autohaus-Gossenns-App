import fs from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {webcrypto,createHash} from 'node:crypto';
const raw=await fs.readFile(new URL('../supabase/functions/employee-access/index.js',import.meta.url),'utf8');
const code=raw.replace(/import \{createClient\} from .*?;/,'const createClient=globalThis.createClient;');
const digest=x=>createHash('sha256').update(x).digest('hex');
function setup(){
 const s={users:new Map(),profiles:[{user_id:'admin',company_id:'org-A',role:'admin',active:true,employee_number:'A1'},{user_id:'other-admin',company_id:'org-B',role:'admin',active:true,employee_number:'B1'}],codes:[],passwordChanges:0,signOuts:0,failActivatedWrite:false,failCodeInsert:false,failPassword:false,failPasswordAmbiguous:false};
 const query=(table)=>{
  let conditions=[],op='select',vals,out='*',single=false;
  const rows=()=>table==='profiles'?s.profiles:s.codes;
  const filtered=()=>rows().filter(r=>conditions.every(fn=>fn(r)));
  const run=()=>{
   let matches=filtered();
   if(op==='insert'){
    if(table==='employee_access_codes'&&s.failCodeInsert)return {data:null,error:{message:'simulated code insert failure'}};
    if(table==='employee_access_codes'&&rows().some(r=>r.employee_id===vals.employee_id||r.employee_number===vals.employee_number||r.code_digest===vals.code_digest))return {data:null,error:{message:'duplicate'}};
    if(table==='profiles'&&rows().some(r=>r.user_id===vals.user_id||r.employee_number===vals.employee_number&&r.company_id===vals.company_id))return {data:null,error:{message:'duplicate'}};
    matches=[{activated_at:null,...vals}];rows().push(matches[0]);
   }
   if(op==='update'){
    if(vals.activated_at&&s.failActivatedWrite)return {data:null,error:{message:'simulated activated_at failure'}};
    for(const r of matches)Object.assign(r,vals);
   }
   const data=matches.map(r=>out==='*'?{...r}:Object.fromEntries(out.split(',').map(k=>[k.trim(),r[k.trim()]])));
   return {data:single?data[0]??null:data,error:null};
  };
  const q={select:(o='*')=>{out=o;return q},eq:(k,v)=>{conditions.push(r=>r[k]===v);return q},
  gt:(k,v)=>{conditions.push(r=>r[k]>v);return q},is:(k,v)=>{conditions.push(r=>(r[k]??null)==v);return q},
  or:(str)=>{const [,before]=str.split('claimed_at.lt.');conditions.push(r=>r.claimed_at==null||r.claimed_at<before);return q},
  update:v=>{op='update';vals=v;return q},insert:v=>{op='insert';vals=v;return q},
  maybeSingle:()=>{single=true;return q},then:(yes,no)=>Promise.resolve(run()).then(yes,no)};
  return q;
 };
 const svc={from:query,auth:{getUser:async token=>({data:{user:token==='admin-token'?{id:'admin'}:token==='other-token'?{id:'other-admin'}:s.users.get(token)||{id:'ordinary'}},error:null}),
  admin:{listUsers:async()=>({data:{users:[...s.users.values()]},error:null}),createUser:async opts=>{
   if([...s.users.values()].some(u=>u.email===opts.email))return {data:{},error:{message:'duplicate email'}};
   const u={...opts,id:'employee-'+(s.users.size+1)};s.users.set(u.id,u);return {data:{user:u},error:null};
  },getUserById:async id=>({data:{user:s.users.get(id)},error:null}),updateUserById:async(id,opts)=>{
   s.passwordChanges++;if(s.failPassword)return {error:{message:'simulated validation rejection',status:422,code:'weak_password'}};if(s.failPasswordAmbiguous)return {error:{message:'simulated transport failure',status:503,code:'unexpected_failure'}};Object.assign(s.users.get(id),opts);return {error:null};
  },deleteUser:async id=>{s.users.delete(id);return {error:null}},signOut:async()=>{s.signOuts++;return {error:null}}}}};
 let handler;
 const context={Request,Response,Headers,TextEncoder,crypto:webcrypto,console,Deno:{env:{get:k=>({SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic-secret'}[k])},serve:fn=>handler=fn},createClient:()=>svc};
 vm.runInNewContext(code,context);
 const request=async(body,token='admin-token')=>{
  let r=await handler(new Request('https://synthetic.invalid/functions/v1/employee-access',{method:'POST',
    headers:{origin:'https://personalpilot.vercel.app',authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)}));
  return {status:r.status,body:await r.json()};
 };
 const create=(number='123',token='admin-token')=>request({action:'create',number,first_name:'Demo',last_name:'User',annual_leave_days:30},token);
 const redeem=(number,c,password='Chosen12345!')=>request({action:'redeem',number,code:c,password},'public');
 return {s,request,create,redeem};
}
let r=[];
async function check(name,fn){try{await fn();r.push(true);console.log('PASS',name)}catch(e){r.push(false);console.log('FAIL',name,e.message)}}
await check('create cryptographic code, only digest persisted, 24-hour expiry',async()=>{
 let {s,create}=setup(),a=await create();assert.equal(a.status,200);assert.match(a.body.code,/^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/);assert.equal(s.codes[0].code_digest,digest(a.body.code.replaceAll('-','')));assert.ok(Date.parse(a.body.expires_at)-Date.now()>23*3600000);
});
await check('ordinary user cannot issue codes',async()=>{let {create,s}=setup();assert.equal((await create('123','ordinary')).status,403);assert.equal(s.codes.length,0)});
await check('wrong/expired code fails without password change',async()=>{let {create,redeem,s}=setup();let a=await create();let wrong=await redeem('123','2222-2222-2222-2222-2222');assert.equal(wrong.status,400);s.codes[0].expires_at='2000-01-01T00:00:00Z';assert.equal((await redeem('123',a.body.code)).status,400);assert.equal(s.passwordChanges,0)});
await check('short password rejected without consuming code, then valid redemption succeeds',async()=>{let {create,redeem,s}=setup();let a=await create();assert.equal((await redeem('123',a.body.code,'short')).status,400);assert.ok(s.codes[0].code_digest);assert.equal((await redeem('123',a.body.code)).status,200);assert.equal(s.codes[0].code_digest,null);assert.ok(s.codes[0].activated_at);assert.equal(s.passwordChanges,1)});
await check('two parallel redemption calls: one wins, replay denied',async()=>{let {create,redeem,s}=setup();let a=await create();let z=await Promise.all([redeem('123',a.body.code),redeem('123',a.body.code,'Different12345!')]);assert.deepEqual(z.map(v=>v.status).sort(),[200,400]);assert.equal(s.passwordChanges,1);assert.equal((await redeem('123',a.body.code)).status,400)});
await check('other company cannot replace employee code',async()=>{let {create,request,s}=setup();await create();assert.equal((await request({action:'replace',number:'123',employee_id:s.codes[0].employee_id},'other-token')).status,403)});
await check('status action accepts no arbitrary number',async()=>{let {request}=setup();let a=await request({action:'status'});assert.equal(a.status,200,'HTTP '+a.status+' '+a.body.error)});
await check('failed Auth password update leaves recoverable code state without requiring admin replacement',async()=>{let {create,redeem,s}=setup();let a=await create();s.failPassword=true;assert.equal((await redeem('123',a.body.code)).status,400);s.failPassword=false;let second=await redeem('123',a.body.code);assert.equal(second.status,200,'HTTP '+second.status+' '+second.body.error)});
await check('activation status write failure does not falsely report success',async()=>{let {create,redeem,s}=setup();let a=await create();s.failActivatedWrite=true;let b=await redeem('123',a.body.code);assert.notEqual(b.status,200,'HTTP 200 despite missing activated_at')});
await check('self-status pending until successful redemption',async()=>{let {create,s,redeem,request}=setup();let a=await create(),id=s.codes[0].employee_id;assert.equal((await request({action:'self-status'},id)).body.ready,false);assert.equal((await redeem('123',a.body.code)).status,200);assert.equal((await request({action:'self-status'},id)).body.ready,true)});
await check('new code insert failure can be retried idempotently',async()=>{let {create,s}=setup();s.failCodeInsert=true;let a=await create();assert.equal(a.status,503);s.failCodeInsert=false;let b=await create();assert.equal(b.status,200,'HTTP '+b.status+' '+b.body.error)});
await check('replacement code still routes real Auth admin password update',async()=>{let {create,redeem,request,s}=setup();let a=await create();await redeem('123',a.body.code);let rep=await request({action:'replace',number:'123',employee_id:s.codes[0].employee_id});assert.equal(rep.status,200);await redeem('123',rep.body.code,'Reset12345!');assert.equal(s.users.get(s.codes[0].employee_id).password,'Reset12345!')});
await check('ambiguous Auth failure never re-arms a claimed code',async()=>{let {create,redeem,s,request}=setup();let a=await create();s.failPasswordAmbiguous=true;assert.equal((await redeem('123',a.body.code)).status,503);s.failPasswordAmbiguous=false;assert.equal((await redeem('123',a.body.code)).status,400);assert.equal(s.passwordChanges,1);const rep=await request({action:'replace',number:'123',employee_id:s.codes[0].employee_id});assert.equal(rep.status,409)});
console.log('RESULT',r.filter(Boolean).length,'/',r.length);process.exitCode=r.every(Boolean)?0:1;
