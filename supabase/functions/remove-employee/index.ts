import { createClient } from "npm:@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL") || "";
const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS") || "{}";
let secretKeys: Record<string, string> = {};
try {
  secretKeys = JSON.parse(secretKeysRaw);
} catch {
  throw new Error("SUPABASE_SECRET_KEYS is not valid JSON");
}
const keyName = Deno.env.get("INVITE_SECRET_KEY_NAME") || "default";
const secret = secretKeys[keyName];
const publicKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";

if (!url || typeof secret !== "string" || !secret || !publicKey) {
  throw new Error("Missing function configuration: URL or API keys");
}

const admin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
const reply = (status: number, body: Record<string, unknown>, headers: Headers) =>
  new Response(JSON.stringify(body), { status, headers });

Deno.serve(async req => {
  // The endpoint remains protected by a verified user JWT and an active admin profile.
  // Wildcard CORS avoids browser preflight failures across the production and preview app URLs.
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply(405, { ok: false, error: "Method not allowed" }, headers);

  try {
    const token = (req.headers.get("authorization") || "").match(/^Bearer\\s+(\\S+)$/i)?.[1];
    if (!token) return reply(401, { ok: false, error: "Bitte erneut anmelden." }, headers);

    const caller = createClient(url, publicKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: authData, error: authError } = await caller.auth.getUser(token);
    if (authError || !authData.user) {
      console.error("remove-employee auth failed:", authError?.message || "No user");
      return reply(401, { ok: false, error: "Sitzung abgelaufen. Bitte erneut anmelden." }, headers);
    }

    const { data: adminProfile, error: adminError } = await admin.from("profiles")
      .select("user_id,company_id,role,active").eq("user_id", authData.user.id).maybeSingle();
    if (adminError) {
      console.error("remove-employee admin profile lookup failed:", adminError.message);
      return reply(500, { ok: false, error: "Admin-Profil konnte nicht geprüft werden." }, headers);
    }
    if (!adminProfile || adminProfile.role !== "admin" || adminProfile.active !== true) {
      return reply(403, { ok: false, error: "Nur aktive Administratoren dürfen Mitarbeiter entfernen." }, headers);
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return reply(400, { ok: false, error: "Ungültige Anfrage." }, headers);
    }
    const targetId = String(body.user_id || "");
    if (!targetId || targetId === authData.user.id) {
      return reply(400, { ok: false, error: "Das eigene Admin-Konto kann hier nicht entfernt werden." }, headers);
    }

    const { data: target, error: targetError } = await admin.from("profiles")
      .select("user_id,company_id,role,first_name,last_name").eq("user_id", targetId).maybeSingle();
    if (targetError) {
      console.error("remove-employee target lookup failed:", targetError.message);
      return reply(500, { ok: false, error: "Mitarbeiter konnte nicht geprüft werden." }, headers);
    }
    if (!target || target.company_id !== adminProfile.company_id) {
      return reply(404, { ok: false, error: "Mitarbeiter wurde nicht gefunden." }, headers);
    }

    const payroll = await admin.from("payroll_documents").select("storage_path").eq("employee_id", targetId);
    if (payroll.error) {
      console.error("remove-employee payroll lookup failed:", payroll.error.message);
      return reply(500, { ok: false, error: "Dokumente konnten nicht geprüft werden; es wurde nichts gelöscht." }, headers);
    }
    const paths = (payroll.data || []).map(x => x.storage_path).filter(Boolean);
    if (paths.length) {
      const storage = await admin.storage.from("payroll-pdfs").remove(paths);
      if (storage.error) {
        console.error("remove-employee storage removal failed:", storage.error.message);
        return reply(500, { ok: false, error: "Lohn-PDFs konnten nicht entfernt werden; Konto bleibt bestehen." }, headers);
      }
    }

    const payrollDelete = await admin.from("payroll_documents").delete().eq("employee_id", targetId);
    if (payrollDelete.error) return reply(500, { ok: false, error: "Lohn-Dokumenteinträge konnten nicht entfernt werden." }, headers);
    const leaveDelete = await admin.from("leave_requests").delete().eq("employee_id", targetId);
    if (leaveDelete.error) return reply(500, { ok: false, error: "Urlaubsanträge konnten nicht entfernt werden." }, headers);
    const balanceDelete = await admin.from("leave_balances").delete().eq("employee_id", targetId);
    if (balanceDelete.error) return reply(500, { ok: false, error: "Urlaubskonto konnte nicht entfernt werden." }, headers);
    const profileDelete = await admin.from("profiles").delete().eq("user_id", targetId);
    if (profileDelete.error) return reply(500, { ok: false, error: "Mitarbeiterprofil konnte nicht entfernt werden." }, headers);

    const authDelete = await admin.auth.admin.deleteUser(targetId);
    if (authDelete.error) {
      console.error("remove-employee auth deletion failed:", authDelete.error.message);
      return reply(500, { ok: false, error: "Profil entfernt, aber Auth-Konto konnte nicht gelöscht werden. Bitte im Supabase-Dashboard prüfen." }, headers);
    }
    return reply(200, { ok: true, message: "Mitarbeiter und Konto vollständig entfernt." }, headers);
  } catch (error) {
    console.error("remove-employee unexpected error:", error instanceof Error ? error.message : String(error));
    return reply(500, { ok: false, error: "Interner Fehler beim Entfernen des Mitarbeiters." }, headers);
  }
});
