import {combinedTest} from './combined-edge-qa.mjs';
import EmbeddedPostgres from 'embedded-postgres';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import {createServer as httpServer} from 'node:http';
import {createServer as tcpServer} from 'node:net';
import {createHmac} from 'node:crypto';
import path from 'node:path';
if(!process.env.GOTRUE_LOCAL_DIR)throw Error('Set GOTRUE_LOCAL_DIR to the extracted official Auth release directory');
const cwd=path.resolve(import.meta.dirname,'../..');
const base='http://127.0.0.1:19099';
const authSecret='test-only-synthetic-secret-abc-12345-DO-NOT-USE';
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(role){const msg=b64({alg:'HS256',typ:'JWT'})+'.'+b64({role,aud:'authenticated',exp:Math.floor(Date.now()/1000)+3600});return msg+'.'+createHmac('sha256',authSecret).update(msg).digest('base64url')}
const adminJWT=jwt('service_role');
const messages=[];let currentEmail;
const smtp=tcpServer(sock=>{
 sock.setEncoding('utf8');sock.write('220 test-catcher ESMTP\r\n');let remainder='',data=false,body=[],recipients=[];
 sock.on('data',chunk=>{
  remainder+=chunk;let end;
  while((end=remainder.indexOf('\r\n'))>=0){
   const line=remainder.slice(0,end);remainder=remainder.slice(end+2);
   if(data){if(line==='.') {messages.push({recipients:[...recipients],body:body.join('\n')});body=[];recipients=[];data=false;sock.write('250 captured locally\r\n')}else body.push(line);continue;}
   if(/^EHLO|^HELO/i.test(line))sock.write('250-test-catcher\r\n250 8BITMIME\r\n');
   else if(/^MAIL FROM|^RSET/i.test(line)){recipients=[];sock.write('250 ok\r\n')}
   else if(/^RCPT TO/i.test(line)){recipients.push(line);sock.write('250 ok\r\n')}
   else if(/^DATA/i.test(line)){data=true;sock.write('354 end with .\r\n')}
   else if(/^QUIT/i.test(line)){sock.write('221 bye\r\n');sock.end()}
   else sock.write('250 ok\r\n');
  }
 });
});
const template=httpServer(async(req,res)=>{
  res.setHeader('content-type','text/html');
  if(req.url==='/invite'){res.end(await fs.readFile(path.join(cwd,'supabase/templates/invite.html')));return}
  if(req.url==='/recovery'){res.end('<a href="{{ .RedirectTo }}#type=recovery&amp;token_hash={{ .TokenHash }}">Reset</a>');return}
  res.statusCode=404;res.end();
});
async function listen(s,p){await new Promise((ok,err)=>{s.once('error',err);s.listen(p,'127.0.0.1',ok)})}
const pg=new EmbeddedPostgres({databaseDir:process.env.QA_PG_DIR||path.join('/tmp','personalpilot-auth-'+Date.now()),user:'postgres',password:'synthetic-db-password',port:15432,persistent:false,autoRehydrateSymlinks:true,initdbFlags:['--locale=C','--encoding=UTF8'],postgresFlags:['-h','127.0.0.1','-k',''],onLog:(m)=>console.log("PGLOG",m),onError:e=>console.log('PG',String(e))});
let child,client;
async function api(url,method='GET',body,token){
 const headers={'content-type':'application/json'};if(token)headers.authorization='Bearer '+token;
 const r=await fetch(base+url,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
 let v;try{v=await r.json()}catch{v={}}
 return {status:r.status,data:v};
}
const assert=(condition,msg)=>{if(!condition)throw Error(msg)};
async function waitReady(){for(let i=0;i<60;i++){try{const r=await fetch(base+'/health');if(r.ok)return}catch{}await new Promise(r=>setTimeout(r,500))}throw Error('Local Auth not ready')}
async function waitMail(count){for(let i=0;i<50;i++){if(messages.length>=count)return messages.at(-1);await new Promise(r=>setTimeout(r,100))}throw Error('Missing local mail')}
function tokenFromMail(mail,type){
 // Mailer emits quoted-printable; unfold soft line wraps and decode printable hex escapes.
 let body=mail.body.replace(/=\n/g,'').replace(/=([0-9A-F]{2})/g,(_,hex)=>String.fromCharCode(parseInt(hex,16))).replace(/&amp;/g,'&');
 let m=body.match(new RegExp('type='+type+'&token_hash=([A-Za-z0-9_-]+)'));
 if(!m)throw Error('Token not found in synthetic local mail ('+type+')');
 return m[1];
}
try{
 await listen(smtp,12525);await listen(template,18082);
 await pg.initialise();await pg.start();client=pg.getPgClient();await client.connect();
 await client.query('CREATE SCHEMA IF NOT EXISTS auth; ALTER ROLE postgres SET search_path TO auth, public; CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;');
 const env={...process.env,GOTRUE_DB_DRIVER:'postgres',DATABASE_URL:'postgres://postgres:synthetic-db-password@127.0.0.1:15432/postgres?sslmode=disable',GOTRUE_DB_DATABASE_URL:'postgres://postgres:synthetic-db-password@127.0.0.1:15432/postgres?sslmode=disable',DB_NAMESPACE:'auth',GOTRUE_DB_NAMESPACE:'auth',GOTRUE_DB_MIGRATIONS_PATH:path.join(process.env.GOTRUE_LOCAL_DIR,'migrations'),GOTRUE_API_HOST:'127.0.0.1',PORT:'19099',GOTRUE_API_PORT:'19099',API_EXTERNAL_URL:base,GOTRUE_SITE_URL:'https://personalpilot.local',GOTRUE_URI_ALLOW_LIST:'https://personalpilot.local/**',GOTRUE_JWT_SECRET:authSecret,GOTRUE_JWT_ADMIN_ROLES:'service_role',GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_MAILER_AUTOCONFIRM:'false',GOTRUE_SMTP_HOST:'127.0.0.1',GOTRUE_SMTP_PORT:'12525',GOTRUE_SMTP_ADMIN_EMAIL:'sender@example.test',GOTRUE_SMTP_MAX_FREQUENCY:'1ms',GOTRUE_RATE_LIMIT_EMAIL_SENT:'100',GOTRUE_MAILER_TEMPLATES_INVITE:'http://127.0.0.1:18082/invite',GOTRUE_MAILER_TEMPLATES_RECOVERY:'http://127.0.0.1:18082/recovery',GOTRUE_MAILER_URLPATHS_INVITE:'/verify',GOTRUE_MAILER_URLPATHS_RECOVERY:'/verify',GOTRUE_DISABLE_SIGNUP:'false'};
 const migration=spawn(path.join(process.env.GOTRUE_LOCAL_DIR,'auth'),['migrate'],{env,cwd:process.env.GOTRUE_LOCAL_DIR,stdio:['ignore','pipe','pipe']}); migration.stdout.on('data',b=>{if(/fatal|error/i.test(b.toString()))console.log('MIGRATE',b.toString())});migration.stderr.on('data',b=>{if(/fatal|error/i.test(b.toString()))console.log('MIGRATE',b.toString())}); await new Promise((ok,err)=>migration.once('exit',c=>c===0?ok():err(Error('migration exit '+c))));
 child=spawn(path.join(process.env.GOTRUE_LOCAL_DIR,'auth'),['serve'],{env,cwd:process.env.GOTRUE_LOCAL_DIR,stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',b=>{const s=b.toString();if(/fatal|panic|error/i.test(s))console.log('AUTH',s.replaceAll(authSecret,'[synthetic]'))});child.stderr.on('data',b=>{if(/level\":\"error|level\":\"fatal|panic/i.test(b.toString()))console.log('AUTHERR',b.toString())});child.once('exit',c=>console.log('AUTH exit',c));
 await waitReady();console.log('PASS local GoTrue v2.201.0 + PostgreSQL 17.12 + SMTP catcher boot');
 const inv=await api('/invite?redirect_to=https%3A%2F%2Fpersonalpilot.local','POST',{email:'jan@example.test',data:{first_name:'Demo'}},adminJWT);
 assert(inv.status===200||inv.status===201,'Invite failed '+JSON.stringify(inv));
 const mail=await waitMail(1);const token=tokenFromMail(mail,'invite');console.log('PASS actual invite created and repo template rendered to local email');
 const v=await api('/verify','POST',{token_hash:token,type:'invite'});assert(v.status===200&&v.data.access_token,'Invite token verify failed '+v.status);
 const id=v.data.user.id;
 console.log('PASS actual one-time invitation confirmation');
 const set=await api('/user','PUT',{password:'Original12345!',data:{gossenns_password_set:true}},v.data.access_token);assert(set.status===200,'Set password failed '+set.status);
 const after=await client.query('select encrypted_password is not null and length(encrypted_password)>0 as has_password from auth.users where id=$1',[id]);
 assert(after.rows[0].has_password===true,'Missing password after update');console.log('PASS employee selected password in real Auth');
 const replay=await api('/verify','POST',{token_hash:token,type:'invite'});assert(replay.status>=400,'Consumed invite reused');console.log('PASS consumed invite rejected');
 const login=await api('/token?grant_type=password','POST',{email:'jan@example.test',password:'Original12345!'});assert(login.status===200,'Password login failed '+login.status);console.log('PASS password re-login');
 const req=await api('/recover?redirect_to=https%3A%2F%2Fpersonalpilot.local','POST',{email:'jan@example.test'});assert(req.status===200,'Recover failed '+req.status);
 const rt=tokenFromMail(await waitMail(2),'recovery');
 const rv=await api('/verify','POST',{token_hash:rt,type:'recovery'});assert(rv.status===200,'Recovery verify failed '+rv.status);
 const update=await api('/user','PUT',{password:'Replacement12345!'},rv.data.access_token);assert(update.status===200,'Reset save failed '+update.status);
 const old=await api('/token?grant_type=password','POST',{email:'jan@example.test',password:'Original12345!'});
 const fresh=await api('/token?grant_type=password','POST',{email:'jan@example.test',password:'Replacement12345!'});
 assert(old.status>=400&&fresh.status===200,'Password reset login failed '+old.status+'/'+fresh.status);console.log('PASS reset and old password rejected / new password accepted');
 for(let i=0;i<3;i++){let x=await api('/invite?redirect_to=https%3A%2F%2Fpersonalpilot.local','POST',{email:'batch'+i+'@example.test'},adminJWT);assert(x.status===200||x.status===201,'Batch invite '+i+' failed '+x.status)}
 await waitMail(5);console.log('PASS 3 consecutive real Auth invites, 5 email messages captured locally');
 // Compare existing unconfirmed invite resend type signup behavior, no production request.
 let first=await api('/invite?redirect_to=https%3A%2F%2Fpersonalpilot.local','POST',{email:'pending@example.test'},adminJWT);
 assert(first.status===200||first.status===201,'Pending invite failed');await waitMail(6);
 let resend=await api('/resend?redirect_to=https%3A%2F%2Fpersonalpilot.local','POST',{email:'pending@example.test',type:'signup'});
 console.log('OBSERVED pending invite resend(type=signup) HTTP',resend.status,'messages',messages.length);
 const managed=await api('/admin/users','POST',{email:'personal-qa@zugang.gossenns.invalid',email_confirm:true,password:'RandomInitial12345!',app_metadata:{gossenns_org:'synthetic-org'}},adminJWT); assert(managed.status===200||managed.status===201,'Managed account create failed '+JSON.stringify(managed)); const managedId=managed.data.id||managed.data.user?.id; const firstPassword=await api('/admin/users/'+managedId,'PUT',{password:'UserChosen12345!'},adminJWT); assert(firstPassword.status===200,'Managed password setup failed '+firstPassword.status); const signed=await api('/token?grant_type=password','POST',{email:'personal-qa@zugang.gossenns.invalid',password:'UserChosen12345!'});assert(signed.status===200,'Managed employee sign-in failed '+signed.status);console.log('PASS actual managed alias account admin password setup and sign-in'); const resetAdmin=await api('/admin/users/'+managedId,'PUT',{password:'UserReset12345!'},adminJWT);assert(resetAdmin.status===200,'Managed reset failed '+resetAdmin.status); const oldRefresh=await api('/token?grant_type=refresh_token','POST',{refresh_token:signed.data.refresh_token});const oldAccess=await api('/user','GET',undefined,signed.data.access_token);const oldPass=await api('/token?grant_type=password','POST',{email:'personal-qa@zugang.gossenns.invalid',password:'UserChosen12345!'});const newPass=await api('/token?grant_type=password','POST',{email:'personal-qa@zugang.gossenns.invalid',password:'UserReset12345!'});assert(oldPass.status>=400&&newPass.status===200,'Managed reset credential behavior incorrect');console.log('OBSERVED managed admin password reset old refresh HTTP',oldRefresh.status,'old access GET /user HTTP',oldAccess.status,'old password HTTP',oldPass.status,'new password HTTP',newPass.status);await combinedTest({api,client,adminJWT,cwd});console.log('RESULT real local Auth flows PASS (not production SMTP or PostgREST/RLS)');
}catch(e){console.error('FAIL',e?.message||String(e));process.exitCode=1}
finally{if(child)child.kill('SIGTERM');if(client)await client.end().catch(()=>{});await Promise.race([pg.stop().catch(()=>{}),new Promise(r=>setTimeout(r,2000))]);smtp.close();template.close()}
