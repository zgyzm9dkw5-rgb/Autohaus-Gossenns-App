
import { createClient } from "npm:@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const keyName = Deno.env.get("INVITE_SECRET_KEY_NAME") || "default";
const secret = keys[keyName];
const origins = (Deno.env.get("INVITE_ALLOWED_ORIGINS") || "")
  .split(",").map(x => x.trim()).filter(Boolean);

if (!url || typeof secret !== "string" || !secret || !origins.length) {
  throw new Error("Missing function configuration");
}

const admin = createClient(url, secret, {
  auth: { autoRefreshToken: false, persistSession: false }
});

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Vary": "Origin"
  });

  if (origin && origins.includes(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers",
      "authorization, apikey, content-type, x-client-info");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  }

  const reply = (status: number, body: object) =>
    new Response(JSON.stringify(body), { status, headers });

  if (origin && !origins.includes(origin))
    return reply(403, { error: "Origin not allowed" });

  if (req.method === "OPTIONS")
    return origin && origins.includes(origin)
      ? new Response(null, { status: 204, headers })
      : reply(403, { error: "Origin required" });

  if (req.method !== "POST")
    return reply(405, { error: "Method not allowed" });

  try {
    const auth = req.headers.get("authorization") || "";
    const match = auth.match(/^Bearer\s+(\S+)$/i);
    if (!match) return reply(401, { error: "Unauthorized" });

    const token = match[1];

const { data: userData, error: authError } =
  await admin.auth.getUser(token);

if (authError || !userData?.user) {
  console.error("Auth validation failed:", authError?.message);
  return reply(401, {
    error: "Unauthorized",
    detail: authError?.message || "User not found"
  });
}

    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("user_id, company_id, role, active")
      .eq("user_id", userData.user.id)
      .maybeSingle();

    if (profileError) return reply(500, { error: "Profile lookup failed" });

    if (!profile || profile.role !== "admin" || profile.active !== true)
      return reply(403, { error: "Admin access required" });

    const body = await req.json();
    const first = String(body.first_name || "").trim();
    const last = String(body.last_name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const number = String(body.employee_number || "").trim();
    const days = body.annual_leave_days;

    if (!first || !last || first.length > 100 || last.length > 100 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !Number.isInteger(days) || days < 0 || days > 60) {
      return reply(400, { error: "Invalid employee details" });
    }

    const { data: invitation, error: inviteError } =
      await admin.auth.admin.inviteUserByEmail(email, {
        data: { first_name: first, last_name: last }
      });

    if (inviteError || !invitation.user)
      return reply(400, { error: "Invitation could not be created" });

    const { error: insertError } = await admin.from("profiles").insert({
      user_id: invitation.user.id,
      company_id: profile.company_id,
      role: "employee",
      first_name: first,
      last_name: last,
      employee_number: number || null,
      annual_leave_days: days,
      active: true
    });

    if (insertError) {
      await admin.auth.admin.deleteUser(invitation.user.id);
      return reply(500, { error: "Employee profile creation failed" });
    }

    return reply(201, { success: true, message: "Employee invited" });

  } catch {
    return reply(500, { error: "Internal server error" });
  }
});
