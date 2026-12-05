import "server-only";
import { createHash } from "node:crypto";
import { supabaseUrl } from "@/lib/supabase/config";
import { allowedOrigins } from "./model";

/** Client service_role (serveur uniquement) pour la table showcase_items. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function showcaseDb(): Promise<any | null> {
  const url = supabaseUrl();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(url, key, { auth: { persistSession: false } });
}

/** Empreinte (non réversible) de l'adresse IP du visiteur, pour limiter les envois. */
export function submitterHash(req: Request): string {
  const ip = (req.headers.get("x-forwarded-for")?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "unknown").trim();
  const salt = process.env.SHOWCASE_SALT ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "mgs";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 40);
}

/** En-têtes CORS : seules les origines du site public peuvent soumettre. */
export function corsHeaders(req: Request, methods = "POST, OPTIONS"): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allowed = allowedOrigins();
  return {
    ...(allowed.includes(origin) ? { "access-control-allow-origin": origin, vary: "Origin" } : {}),
    "access-control-allow-methods": methods,
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "600",
  };
}

export function originAllowed(req: Request): boolean {
  const origin = req.headers.get("origin");
  // Requêtes sans Origin (outils serveur) refusées : la soumission vient du navigateur.
  return !!origin && allowedOrigins().includes(origin);
}
