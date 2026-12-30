const vm=require('vm'),fs=require('fs'),assert=require('assert/strict')
const read=name=>fs.readFileSync(name,'utf8')
const script="\nfunction createClient(a,b,{auth:o}){\nconst storage=o.storage||localStorage,key=o.storageKey||'normal';\nconst account={id:'jan',email:'jan@example.org',invited_at:'today'},admin={id:'chef',email:'admin@example.org'};\nfunction session(){return JSON.parse(storage.getItem(key))}\nfunction save(user){storage.setItem(key,JSON.stringify({user}));return {data:{user,session:session()}}}\nconst profile=()=>({first_name:'Test',last_name:'User',active:true,user_id:session().user.id,role:session().user.id==='chef'?'admin':'employee',employee_number:'1'});\nconst chain=new Proxy({},{get:(_,p)=>p==='then'?resolve=>resolve({data:[profile()]}):p==='single'?()=>({data:profile()}):p==='maybeSingle'?()=>({data:null}):()=>chain});\nwindow.sent=[];window.saved=[];window.otp=0;\nreturn {auth:{\ngetUser:()=>({data:session()}),getSession:()=>({data:{session:session()}}),\nonAuthStateChange:fn=>queueMicrotask(()=>fn('INITIAL_SESSION',session())),\nsetSession:()=>save(account),verifyOtp:args=>{window.otp++;return args.token_hash==='bad'?{error:true}:save(account)},\nupdateUser:args=>{if(window.fail)return {error:{code:'weak_password'}};window.saved.push(session().user.id);return save({...session().user,user_metadata:args.data})},\nsignInWithPassword:({email})=>{window.lastLogin=email;return save(admin)},resetPasswordForEmail:(email,opts)=>{window.reset=opts.redirectTo;return {}},\nsignOut:()=>storage.removeItem(key)\n},from:()=>chain,functions:{invoke:(n,{body})=>{if(body.action==='status')return {data:{ok:true,entries:[]}};window.sent.push(body);return window.sent.length===window.limit?{error:{context:{status:429}}}:{data:{ok:true,action:'invited'}}}}}\n}\n"+read('index.html').split('<script type="module">')[1].split('</script>')[0].replace(/^import .*$/m,'')
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}}
let localStorage=storage(),sessionStorage=storage(),w,$
const tick=()=>new Promise(r=>setImmediate(r))
async function load(path=''){
 const location=new URL('https://test.invalid/'+path),els={}
 function element(id,hidden=false){
  const classes=new Set(hidden?['hidden']:[])
  return els[id]={append(){},value:'',textContent:'',disabled:false,reset(){},checkValidity:()=>true,querySelector:q=>els[id+q]||element(id+q),classList:{add:k=>classes.add(k),remove:k=>classes.delete(k),contains:k=>classes.has(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)}}
 }
 for(const tag of read('index.html').matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g))element(tag[1],tag[0].includes('hidden'))
 $=id=>els[id]
 w={setInterval(){},setTimeout:()=>0,clearTimeout(){},TextEncoder,queueMicrotask,crypto,URLSearchParams,console,location,document:{createElement:()=>element(Math.random()),title:'',addEventListener(){},getElementById:$,querySelectorAll:()=>[],querySelector:q=>element(q)},history:{replaceState(){}},sessionStorage,localStorage,navigator:{},matchMedia:()=>({matches:false}),addEventListener(){},confirm:()=>true}
 w.window=w
 vm.runInNewContext(script,w);await tick()
}
const show=id=>{assert(!$(id).classList.contains('hidden'),id);if(id!=='app')assert($('app').classList.contains('hidden'))}
async function submit(p='12345678'){
 $('newpassword').value='12345678';$('confirmpassword').value=p;await $('activationform').onsubmit({preventDefault(){}})
}
;(async()=>{
 await load();show('login');
 assert.equal(vm.runInNewContext("wd('2027-01-01','2027-01-04')",w),1);
 assert.equal(vm.runInNewContext("wd('2027-03-26','2027-03-29')",w),0);
 $('createaccount').onclick();show('codepanel')
 $('accessnumber').value='007';$('accesscode').value='ABCD-EFGH-JKLM-NPQR-STUV';
 $('accesspassword').value='valid-pass-001';$('accessrepeat').value='wrong';
 await $('codeform').onsubmit({preventDefault(){}});assert.equal(w.sent.length,0);
 $('accessrepeat').value=$('accesspassword').value;
 await $('codeform').onsubmit({preventDefault(){}});show('app');assert.equal(w.sent[0].action,'redeem');assert.equal(w.lastLogin,'personal-007@zugang.gossenns.invalid');
 localStorage=storage();await load();show('login');$('email').value='admin@example.org';await $('forgot').onclick();assert.equal(w.reset,'https://test.invalid/?type=recovery')
 await $('loginform').onsubmit({target:$('loginform'),preventDefault(){}});show('app')
 const rows=Array.from({length:50},(_,i)=>'Max;Test;'+(10+i)+';30')
 $('bulkrows').value=[...rows,rows[0]].join('\n');await $('bulksend').onclick();assert.equal(w.sent.length,0)
 $('bulkrows').value=rows.join('\n');w.limit=3;await $('bulksend').onclick();assert.equal($('bulkrows').value.split('\n').length,48)
 await $('bulksend').onclick();assert.equal(w.sent.length,51);assert.equal($('bulkrows').value,'')
 console.log('PASS reset request, login, duplicate rejection, 50 staff, limit/resume')
 for(const link of ['?type=invite#access_token=x&refresh_token=y','#access_token=x&refresh_token=y&type=recovery','?type=invite#type=signup&access_token=x&refresh_token=y','?type=recovery&token_hash=ok','#type=invite&token_hash=ok']){
  await load(link)
  if(link.includes('hash=')){show('inviteconfirm');assert.equal(w.otp,0);await $('confirminvite').onclick();assert.equal(w.otp,1)}
  show('activation');await load();show('activation')
  await submit('87654321');assert.equal(w.saved.length,0)
  w.fail=true;await submit();show('activation');assert.equal(w.saved.length,0)
  w.fail=false;await submit();show('app');assert.equal(w.saved.join(),'jan');assert.equal(JSON.parse(localStorage.getItem('normal')).user.id,'chef')
  await load();show('app');console.log('PASS reload, mismatch, retry, admin isolation',link)
 }
 for(const link of ['?type=invite','?error=access_denied#error_code=otp_expired','?type=invite&token_hash=bad']){
  await load(link);show('inviteconfirm');if(link.includes('bad'))await $('confirminvite').onclick()
  assert.match($('inviteconfirm').querySelector('h2').textContent,/nicht gültig/)
 }
 sessionStorage=storage();localStorage.setItem('normal',JSON.stringify({user:{id:'jan',email:'jan@example.org',invited_at:'today'}}))
 await load();show('activation');await submit();show('app');$('changepassword').onclick();show('activation');await submit();show('app')
 console.log('PASS invalid links, legacy invited session, profile change')
})()