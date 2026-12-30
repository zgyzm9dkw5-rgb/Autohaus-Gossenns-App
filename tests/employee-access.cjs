const assert=require('node:assert/strict');
const db={profiles:[{user_id:'chef',role:'admin',active:true,company_id:'org'}],employee_access_codes:[]},users={};
let handler,seq=0;
const api={auth:{getUser:async token=>({data:{user:{id:token}}}),admin:{
 createUser:async u=>{let id='id'+ ++seq;users[id]={...u,id};return {data:{user:users[id]}}},
 getUserById:async id=>({data:{user:users[id]}}),updateUserById:async(id,change)=>{Object.assign(users[id],change);return {}}}},
 from(table){
 let rows=db[table],filters=[],patch,single=false;
 const q={eq(k,v){filters.push(x=>x[k]===v);return q},is(k,v){return q.eq(k,v)},gt(k,v){filters.push(x=>x[k]>v);return q},
 or(){return q},select(){return q},insert(v){rows.push(v);return {}},update(v){patch=v;return q},maybeSingle(){single=true;return q},
 then(resolve){let data=rows.filter(x=>filters.every(fn=>fn(x)));if(patch)data.forEach(x=>Object.assign(x,patch));resolve({data:single?data[0]||null:data})}}
 return q;
 }};
new Function('createClient','Deno',require('fs').readFileSync('supabase/functions/employee-access/index.js','utf8').replace(/^import .*$/m,''))(()=>api,{env:{get:()=> 'mock'},serve:fn=>handler=fn});
const call=async(body,token='chef')=>{let r=await handler(new Request('https://mock.invalid',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(body)}));return {status:r.status,...await r.json()}};
(async()=>{
const fields={action:'create',number:'13',first_name:'Test',last_name:'User',annual_leave_days:30};
assert.equal((await call(fields,'other')).status,403)
const a=await call(fields);assert.equal(a.status,200);assert.equal((await call(fields)).status,409);
const reset={action:'replace',number:'13',employee_id:'id1'};
const b=await call(reset);assert(b.code&&b.code!==a.code);
const redeem=code=>call({action:'redeem',number:'13',password:'fake-password-42',code},'anon')
assert.equal((await redeem(a.code)).status,400)
const results=await Promise.all([redeem(b.code),redeem(b.code)]);assert.deepEqual(results.map(x=>x.status).sort(),[200,400])
assert.equal(users.id1.password,'fake-password-42')
assert.equal((await call(reset)).status,409);
db.profiles[1].role='admin';assert.equal((await call(reset)).status,403)
for(let i=20;i<70;i++)assert.equal((await call({...fields,number:String(i)})).status,200)
assert.equal(new Set(db.employee_access_codes.map(x=>x.code_digest)).size,51);
db.employee_access_codes.at(-1).expires_at='2000-01-01';
console.log('PASS admin-only, duplicate, reissue, replay, parallel redemption, admin protection, 50 staff')
})()
