import "server-only";
import { adminSupabase } from "./server-projects";
import { activeRendersOf } from "./engine";

/**
 * Limites d'export par utilisateur (protègent la capacité AWS et les coûts) :
 * - RENDER_USER_CONCURRENT (défaut 1) exports en attente ou en cours à la fois ;
 * - RENDER_USER_HOURLY (défaut 20) exports lancés par heure glissante.
 * Le propriétaire (MCP_USER_ID) et RENDER_LIMIT_EXEMPT (identifiants séparés par des virgules) sont exemptés.
 */
export async function checkUserRenderLimits(userId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!userId) return { ok: true };
  const exempt = new Set([process.env.MCP_USER_ID, ...(process.env.RENDER_LIMIT_EXEMPT ?? "").split(",")].map((v) => v?.trim()).filter(Boolean));
  if (exempt.has(userId)) return { ok: true };

  const concurrent = Math.max(1, Number(process.env.RENDER_USER_CONCURRENT) || 1);
  if (activeRendersOf(userId) >= concurrent) {
    return {
      ok: false,
      message:
        concurrent === 1
          ? "Vous avez déjà un export en cours. Attendez qu'il soit terminé pour en lancer un autre."
          : `Vous avez déjà ${concurrent} exports en cours. Attendez qu'un export se termine.`,
    };
  }

  const hourly = Math.max(1, Number(process.env.RENDER_USER_HOURLY) || 20);
  try {
    const client = await adminSupabase();
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { data } = await client
      .from("studio_renders")
      .select("created_at")
      .eq("user_id", userId)
      .gte("created_at", since)
      .order("created_at", { ascending: true })
      .limit(hourly);
    const rows = (data ?? []) as { created_at: string }[];
    if (rows.length >= hourly) {
      const freeAt = Date.parse(rows[0].created_at) + 3600_000;
      const minutes = Math.max(1, Math.ceil((freeAt - Date.now()) / 60_000));
      return { ok: false, message: `Limite atteinte : ${hourly} exports par heure. Vous pourrez relancer un export dans ${minutes} min.` };
    }
  } catch {
    // Base indisponible : on ne bloque pas l'utilisateur pour autant.
  }
  return { ok: true };
}
