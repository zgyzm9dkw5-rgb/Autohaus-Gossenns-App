"""QA uses actual app HTML and real pinned Supabase JS; all network calls are intercepted.
No request reaches the project's Supabase endpoint. The fake server simulates API protocol,
not live Auth/Postgres/SMTP. Run from qa/."""
import time, json, base64, uuid, traceback, re
from pathlib import Path
import os
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect
HERE=Path(__file__).resolve().parent
ROOT=HERE.parent.parent
ORIGIN="https://personalpilot.local"
APP=(ROOT/"index.html").read_bytes()
SDK=(HERE/"sdk.mjs").read_bytes()
SUPABASE_HOST=re.search(r"createClient\('https://([^']+)",APP.decode()).group(1)
ADMIN_ID="10000000-0000-4000-8000-000000000001"
EMP_ID="10000000-0000-4000-8000-000000000002"
COMPANY="10000000-0000-4000-8000-000000000003"
NOW="2026-12-30T10:00:00Z"
def b64(v):return base64.urlsafe_b64encode(json.dumps(v).encode()).decode().rstrip("=")
def user(id,email,invited=False):
    return {"id":id,"aud":"authenticated","role":"authenticated","email":email,
            "created_at":NOW,"updated_at":NOW,"email_confirmed_at":NOW,
            "app_metadata":{"provider":"email","providers":["email"]},"user_metadata":{},
            **({"invited_at":NOW} if invited else {})}
def profile(u,role="employee",n="002"):return {"user_id":u["id"],"company_id":COMPANY,"role":role,
    "first_name":"Demo","last_name":"Chef" if role=="admin" else "Mitarbeiter",
    "employee_number":n,"annual_leave_days":30,"active":True}
class Fake:
    def __init__(self):
        self.users={ADMIN_ID:user(ADMIN_ID,"chef@example.test"),EMP_ID:user(EMP_ID,"jan@example.test",True)}
        self.profiles={ADMIN_ID:profile(self.users[ADMIN_ID],"admin","001"),EMP_ID:profile(self.users[EMP_ID])}
        self.passwords={ADMIN_ID:"Chef12345!"}
        self.tokens={"synthetic-invite":(EMP_ID,"invite")}
        self.invites=[];self.recover=[];self.requests=[];self.fail_at=None
        self.blocked=[]
    def sess(self,id):
        u=self.users[id]; exp=int(time.time())+3600
        token=b64({"alg":"HS256","typ":"JWT"})+"."+b64({"sub":id,"aud":"authenticated","role":"authenticated","exp":exp,"iat":exp-3600})+".syntheticsig"
        return {"access_token":token,"refresh_token":"refresh-"+id,"token_type":"bearer",
                "expires_in":3600,"expires_at":exp,"user":u}
    def caller(self,req):
        v=req.headers.get("authorization","").split(" ")[-1]
        try:
            p=v.split(".")[1];return json.loads(base64.urlsafe_b64decode(p+"="*(-len(p)%4)))["sub"]
        except:return None
    def route(self,route):
        req=route.request;u=urlparse(req.url)
        def res(data=None,status=200,ct="application/json",headers=None):
            h={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,PUT,PATCH,DELETE,OPTIONS"}
            if headers:h.update(headers)
            route.fulfill(status=status,content_type=ct,headers=h,body=data if isinstance(data,bytes) else json.dumps(data) if ct=="application/json" else (data or ""))
        if u.netloc=="personalpilot.local":
            if u.path=="/":return res(APP,ct="text/html")
            local=ROOT/u.path.lstrip("/")
            if local.is_file():return res(local.read_bytes(),ct="application/javascript" if local.suffix==".js" else "image/svg+xml" if local.suffix==".svg" else "application/json")
            return res({},404)
        if u.netloc=="cdn.jsdelivr.net" and "supabase-js" in u.path:return res(SDK,ct="application/javascript")
        if u.netloc!=SUPABASE_HOST:
            self.blocked.append(req.url);return route.abort()
        if req.method=="OPTIONS":return res(None,204)
        self.requests.append((req.method,u.path,u.query))
        try: d=req.post_data_json or {}
        except:d={}
        caller=self.caller(req)
        path=u.path; q=parse_qs(u.query)
        if path=="/auth/v1/verify":
            rec=self.tokens.pop(d.get("token_hash"),None)
            if rec is None or rec[1]!=d.get("type"):return res({"code":"otp_expired","msg":"Email link is invalid or has expired"},403)
            return res(self.sess(rec[0]))
        if path=="/auth/v1/user":
            if caller not in self.users:return res({"code":"session_not_found","msg":"session missing"},401)
            if req.method=="PUT":
                if d.get("password")==self.passwords.get(caller):return res({"code":"same_password","msg":"same password"},422)
                if d.get("password"):self.passwords[caller]=d["password"]
                if d.get("data"):self.users[caller]["user_metadata"].update(d["data"])
            return res(self.users[caller])
        if path=="/auth/v1/token":
            if q.get("grant_type")==["refresh_token"]:
                id=d.get("refresh_token","").removeprefix("refresh-")
                return res(self.sess(id)) if id in self.users else res({"code":"invalid_grant","msg":"bad refresh"},400)
            id=next((k for k,v in self.users.items() if v["email"]==d.get("email")),None)
            if id and self.passwords.get(id)==d.get("password"):return res(self.sess(id))
            return res({"code":"invalid_credentials","msg":"Invalid login credentials"},400)
        if path=="/auth/v1/recover":
            id=next((k for k,v in self.users.items() if v["email"]==d.get("email")),None)
            self.recover.append(d.get("email"))
            if id:self.tokens["synthetic-recovery"]=(id,"recovery")
            return res({})
        if path=="/auth/v1/logout":return res(None,204)
        if path=="/functions/v1/invite-employee":
            if caller!=ADMIN_ID:return res({"ok":False,"error":"Forbidden"},403)
            if self.fail_at is not None and len(self.invites)>=self.fail_at:
                return res({"ok":False,"code":"EMAIL_RATE_LIMIT","error":"Versandlimit"},429)
            id=str(uuid.uuid4());self.users[id]=user(id,d["email"],True)
            self.profiles[id]={**profile(self.users[id],n=d["employee_number"]),**{k:d[k] for k in ("first_name","last_name","annual_leave_days")}}
            self.invites.append(d["email"])
            return res({"ok":True,"action":"invited"},201)
        if path.startswith("/rest/v1/"):
            table=path.split("/")[-1];single="application/vnd.pgrst.object+json" in req.headers.get("accept","")
            if table=="profiles":
                idq=q.get("user_id",[""])[0].removeprefix("eq.")
                if idq and idq in self.profiles:return res(self.profiles[idq] if single else [self.profiles[idq]])
                return res(list(self.profiles.values()))
            if table=="leave_balances":return res(None if single else [])
            return res([])
        return res({"error":"unimplemented synthetic endpoint"},404)
def click(p,id):p.locator("#"+id).click()
def visible(p,id):expect(p.locator("#"+id)).to_be_visible(timeout=10000)
def hidden(p,id):expect(p.locator("#"+id)).to_be_hidden(timeout=10000)
def fill(p,id,v):p.locator("#"+id).fill(v)
def logout(p):
    with p.expect_navigation(wait_until="domcontentloaded",timeout=10000):click(p,"logout")
    visible(p,"login")
def choosepw(p,pw):fill(p,"newpassword",pw);fill(p,"confirmpassword",pw);click(p,"activatebtn")
def login(p,email,pw):visible(p,"login");fill(p,"email",email);fill(p,"password",pw);p.locator("#loginform button:not([type=button])").click()
def go(p,fragment=""):p.goto(ORIGIN+"/"+fragment,wait_until="domcontentloaded")
def test(name,fn,results):
    try:fn();print("PASS",name,flush=True);results.append((name,True))
    except Exception as e:print("FAIL",name,str(e),flush=True);traceback.print_exc();results.append((name,False))
def main():
  fake=Fake();results=[]
  with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH","/tmp/chromium"),args=["--no-sandbox"])
    ctx=browser.new_context(service_workers="block");ctx.route("**/*",fake.route)
    p=ctx.new_page();p.on("pageerror",lambda e: print("PAGE ERROR",e,flush=True))
    def invite():
        go(p,"#type=invite&token_hash=synthetic-invite");visible(p,"inviteconfirm");hidden(p,"app")
        click(p,"confirminvite");visible(p,"activation");hidden(p,"app")
        fill(p,"newpassword","Example123!");fill(p,"confirmpassword","Mismatch123!");click(p,"activatebtn")
        expect(p.locator("#activationmsg")).to_contain_text("stimmen nicht")
        assert EMP_ID not in fake.passwords
        p.reload();visible(p,"activation");hidden(p,"app")
        choosepw(p,"Example123!");visible(p,"app");assert fake.passwords[EMP_ID]=="Example123!"
        assert fake.users[EMP_ID]["user_metadata"]["gossenns_password_set"] is True
    test("invite confirmation, mismatch rejection, reload gate, save and dashboard",invite,results)
    def relogin():
        logout(p)
        login(p,"jan@example.test","Example123!");visible(p,"app");hidden(p,"activation")
        logout(p)
    test("logout and password re-login",relogin,results)
    def reset():
        fill(p,"email","jan@example.test");click(p,"forgot")
        expect(p.locator("#loginmsg")).to_contain_text("angefordert",timeout=10000)
        assert fake.recover==["jan@example.test"]
        go(p,"#type=recovery&token_hash=synthetic-recovery");visible(p,"inviteconfirm");hidden(p,"app")
        click(p,"confirminvite");visible(p,"activation");hidden(p,"app")
        choosepw(p,"Example456!");visible(p,"app");assert fake.passwords[EMP_ID]=="Example456!"
        logout(p);login(p,"jan@example.test","Example123!")
        expect(p.locator("#loginmsg")).to_contain_text("fehlgeschlagen",timeout=10000)
        login(p,"jan@example.test","Example456!");visible(p,"app")
        logout(p)
    test("password reset, reject old password, re-login with new password",reset,results)
    def used():
        go(p,"#type=invite&token_hash=synthetic-invite");visible(p,"inviteconfirm")
        click(p,"confirminvite");expect(p.locator("#inviteconfirm h2")).to_have_text("Link nicht gültig",timeout=10000);hidden(p,"app")
        click(p,"confirminvite");visible(p,"login")
    test("used invitation link fails closed",used,results)
    def bulk():
        login(p,"chef@example.test","Chef12345!");visible(p,"app")
        p.locator('[data-tab="people"]').click();visible(p,"people")
        p.locator("#people details summary").click()
        p.on("dialog",lambda d:d.accept())
        fill(p,"bulkrows","A;Eins;a@example.test;11;30\nB;Zwei;b@example.test;12;30\nC;Drei;c@example.test;13;30")
        click(p,"bulksend");expect(p.locator("#bulkmsg")).to_contain_text("3 von 3",timeout=10000)
        assert fake.invites==["a@example.test","b@example.test","c@example.test"]
        expect(p.locator("#bulkrows")).to_have_value("")
    test("admin bulk 3 sequential synthetic invitations",bulk,results)
    def limit():
        fake.fail_at=4
        fill(p,"bulkrows","D;Vier;d@example.test;14;30\nE;Fünf;e@example.test;15;30")
        click(p,"bulksend");expect(p.locator("#bulkmsg")).to_contain_text("Versandlimit",timeout=10000)
        expect(p.locator("#bulkrows")).to_have_value("E;Fünf;e@example.test;15;30")
        assert fake.invites[-1]=="d@example.test"
    test("bulk partial rate-limit preserves unsent rows",limit,results)
    print("Network attempts intercepted",len(fake.requests),"nonallowlisted aborted",fake.blocked,flush=True)
    browser.close()
  print("RESULT",sum(v for _,v in results),"/",len(results),flush=True)
  return 0 if all(v for _,v in results) else 1
if __name__=="__main__":raise SystemExit(main())
