import { createClient } from "npm:@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL") || "";
const publishableKey =
  Deno.env.get("SUPABASE_ANON_KEY") ||
  Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ||
  "";
// Supabase may expose the newer named secret-key map or the legacy service-role key.
let secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
try {
  const configured = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
  const keyName = Deno.env.get("INVITE_SECRET_KEY_NAME") || "default";
  if (typeof configured?.[keyName] === "string" && configured[keyName]) secret = configured[keyName];
} catch {
  console.error("Could not parse SUPABASE_SECRET_KEYS; using service-role fallback.");
}
const configuredOrigins = (Deno.env.get("INVITE_ALLOWED_ORIGINS") || "")
  .split(",").map((x) => x.trim().replace(/\/$/, "")).filter(Boolean);
const defaultOrigins = [
  "https://personalpilot.vercel.app",
  "https://personalpilot-git-rebuild-stable-foundation-patrykfedo98-3057.vercel.app",
  "https://personalpilot-fk731pnwa-patrykfedo98-3057.vercel.app",
];
const origins = [...new Set([...configuredOrigins, ...defaultOrigins])];
const admin = url && secret ? createClient(url, secret, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
}) : null;

const reply = (status: number, body: Record<string, unknown>, headers: Headers) =>
  new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req) => {
  const origin = (req.headers.get("origin") || "").replace(/\/$/, "");
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });

  if (origin && origins.includes(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  }

  if (!url || !secret || !publishableKey || !admin) return reply(500, { ok: false, error: "Einladungsdienst ist nicht vollständig konfiguriert. Bitte Administrator informieren." }, headers);
  if (origin && !origins.includes(origin)) return reply(403, { ok: false, error: "Origin not allowed" }, headers);
  if (req.method === "OPTIONS") {
    if (!origin || !origins.includes(origin)) return reply(403, { ok: false, error: "Origin required" }, headers);
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== "POST") return reply(405, { ok: false, error: "Method not allowed" }, headers);

  try {
    const auth = req.headers.get("authorization") || "";
    const match = auth.match(/^Bearer\s+(\S+)$/i);
    if (!match) return reply(401, { ok: false, error: "Bitte melde dich erneut an." }, headers);

    // Validate the caller's access token with the public client. Do not validate
    // an employee JWT using the service/secret-key client.
    const caller = createClient(url, publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const { data: userData, error: authError } = await caller.auth.getUser(match[1]);
    if (authError || !userData.user) {
      console.error("Caller authentication failed:", authError?.message || "No user");
      return reply(401, { ok: false, error: "Sitzung abgelaufen. Bitte erneut anmelden." }, headers);
    }

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("user_id, company_id, role, active")
      .eq("user_id", userData.user.id)
      .maybeSingle();

    if (profileError) {
      console.error("Admin profile lookup failed:", profileError.message);
      return reply(500, { ok: false, error: "Admin-Profil konnte nicht geprüft werden." }, headers);
    }
    if (!profile || profile.role !== "admin" || profile.active !== true) {
      return reply(403, { ok: false, error: "Nur aktive Administratoren dürfen Mitarbeiter einladen." }, headers);
    }

    const body = await req.json();
    const first = String(body.first_name || "").trim();
    const last = String(body.last_name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const number = String(body.employee_number || "").trim();
    const days = Number(body.annual_leave_days);

    if (!first || !last || first.length > 100 || last.length > 100 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
        !Number.isInteger(days) || days < 0 || days > 60 || number.length > 64) {
      return reply(400, { ok: false, error: "Bitte prüfe Name, E-Mail, Personalnummer und Urlaubstage (0–60)." }, headers);
    }

    // Find an existing Auth user before creating anything. Never create duplicate
    // profiles or replace an already activated employee account.
    let existingUser: any = null;
    for (let page = 1; page <= 20; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 500 });
      if (error) {
        console.error("User lookup failed:", error.message);
        return reply(500, { ok: false, error: "Bestehende Konten konnten nicht geprüft werden." }, headers);
      }
      existingUser = data.users.find((u) => (u.email || "").toLowerCase() === email) || null;
      if (existingUser || data.users.length < 500) break;
    }

    const redirectTo = origin || "https://personalpilot.vercel.app";
    let invitedUser: any = null;
    if (existingUser) {
      const { data: existingProfile, error: existingProfileError } = await admin
        .from("profiles")
        .select("user_id, company_id, role, active")
        .eq("user_id", existingUser.id)
        .maybeSingle();

      if (existingProfileError) {
        console.error("Existing profile lookup failed:", existingProfileError.message);
        return reply(500, { ok: false, error: "Vorhandenes Mitarbeiterprofil konnte nicht geprüft werden." }, headers);
      }

      // Never attach an existing account from another company or an unrelated
      // account. A same-company employee can request a fresh activation/reset link.
      const isSameCompanyActiveAccount = existingProfile?.company_id === profile.company_id &&
        existingProfile?.active === true &&
        (existingProfile?.role === "employee" || existingProfile?.role === "admin");
      if (!isSameCompanyActiveAccount) {
        return reply(409, {
          ok: false,
          error: "Diese E-Mail-Adresse gehört bereits zu einem anderen, inaktiven oder nicht passenden Konto. Es wurde nichts verändert.",
        }, headers);
      }

      // An existing admin account must never be converted into an employee.
      // Existing active accounts can safely receive another recovery link.
      if (existingUser.email_confirmed_at || existingUser.confirmed_at || existingUser.last_sign_in_at) {
        const { error } = await caller.auth.resetPasswordForEmail(email, { redirectTo });
        if (error) {
          console.error("Password reset email request failed:", error.message);
          return reply(400, { ok: false, error: "Der Wiederherstellungslink konnte nicht angefordert werden. Bitte später erneut versuchen." }, headers);
        }
        return reply(200, {
          ok: true,
          success: true,
          message: existingProfile.role === "admin"
            ? "Existing admin account recovery email sent"
            : "Employee password reset email sent",
          action: existingProfile.role === "admin" ? "account_recovery" : "password_reset",
        }, headers);
      }

      // Existing, unconfirmed account: resend its activation email. The account
      // and its existing role/profile remain unchanged; no duplicate is created.
      const { error } = await caller.auth.resend({
        type: "signup",
        email,
        options: { emailRedirectTo: redirectTo },
      });
      if (error) {
        console.error("Pending signup resend failed:", error.message);
        return reply(400, {
          ok: false,
          error: "Der Aktivierungslink konnte nicht erneut versendet werden. Bitte kurz warten und erneut versuchen.",
        }, headers);
      }
      if (existingProfile.role === "admin") {
        return reply(200, { ok: true, success: true, message: "Admin account activation email resent", action: "account_recovery_resent" }, headers);
      }
      invitedUser = existingUser;
    } else {
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
        data: { first_name: first, last_name: last },
        redirectTo,
      });
      if (error || !data.user) {
        console.error("Invite creation failed:", error?.message || "No user returned");
        return reply(400, { ok: false, error: "Einladung konnte nicht erstellt werden. Prüfe, ob die E-Mail-Adresse bereits registriert ist." }, headers);
      }
      invitedUser = data.user;
    }

    const { data: savedProfile, error: profileSaveError } = await admin
      .from("profiles")
      .upsert({
        user_id: invitedUser.id,
        company_id: profile.company_id,
        role: "employee",
        first_name: first,
        last_name: last,
        employee_number: number || null,
        annual_leave_days: days,
        active: true,
      }, { onConflict: "user_id" })
      .select("user_id")
      .single();

    if (profileSaveError || !savedProfile) {
      console.error("Employee profile save failed:", profileSaveError?.message || "No profile returned");
      // Do not delete the Auth user: the email invite may already have been sent.
      return reply(500, { ok: false, error: "Einladung wurde möglicherweise versendet, aber das Mitarbeiterprofil konnte nicht gespeichert werden. Bitte nicht erneut einladen, bevor der Mitarbeiterstatus geprüft wurde." }, headers);
    }


    return reply(existingUser ? 200 : 201, { ok: true, success: true, message: existingUser ? "Invitation link resent" : "Employee invited", action: existingUser ? "invite_resent" : "invited" }, headers);
  } catch (error) {
    console.error("Unexpected invite error:", error instanceof Error ? error.message : String(error));
    return reply(500, { ok: false, error: "Interner Fehler beim Erstellen der Einladung." }, headers);
  }
});
