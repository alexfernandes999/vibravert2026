import { NextResponse, type NextRequest } from "next/server";
import { resumoEquipe } from "@/lib/assistencia/aviso-equipe";

export const dynamic = "force-dynamic";

/**
 * Resumo da fila de decisão por WhatsApp para a equipe, às 9 h e às 14 h de
 * São Paulo, de segunda a sábado (agendamento da Vercel, em UTC: 12 h e 17 h).
 * Repetir não manda de novo: a chave é por pessoa, dia e turno.
 */
export async function GET(req: NextRequest) {
  const segredo = process.env.CRON_SECRET;
  const autorizado = segredo
    ? req.headers.get("authorization") === `Bearer ${segredo}`
    : (req.headers.get("user-agent") ?? "").startsWith("vercel-cron");
  if (!autorizado) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json(await resumoEquipe());
}
