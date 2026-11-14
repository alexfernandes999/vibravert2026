import { prisma } from "@/lib/prisma";
import { NOME_MODELO, type Modelo } from "@/lib/regras/tipos";
import { prazoSLA } from "./portal";

/**
 * Aviso interno da fila de decisão por WhatsApp, para quem decide (técnico) e,
 * quando o prazo vence, para o dono. O e-mail continua (alertas.ts); o WhatsApp
 * é o que a pessoa vê na hora.
 *
 * Sai pelo Conversas (Edge Function loja-aviso), do mesmo número dos avisos ao
 * cliente, com o template UTILITY assistencia_aviso_equipe. A chave começa com
 * "equipe:" para o Conversas não tratar o número como cliente, e é única por
 * pessoa e evento: repetir não manda de novo.
 *
 * Números (só dígitos, com DDD, separados por vírgula), na Vercel:
 *   ASSISTENCIA_WHATSAPP_TECNICO · recebe chamado novo e o resumo das 9 h e 14 h
 *   ASSISTENCIA_WHATSAPP_DONO    · recebe o resumo só quando há chamado vencido
 * Sem número ou sem conexão com o Conversas, não faz nada.
 */

const SITE = process.env.NEXT_PUBLIC_URL || "https://www.vibravert.com.br";
const LINK_FILA = `${SITE}/admin/assistencia/fila`;

const numeros = (v: string | undefined) =>
  (v ?? "").split(",").map((s) => s.replace(/\D/g, "")).filter((s) => s.length >= 10);

/** Hora e dia da semana em São Paulo (UTC−3, sem horário de verão). */
function emSaoPaulo(agora: Date) {
  const d = new Date(agora.getTime() - 3 * 3600_000);
  return { hora: d.getUTCHours(), dia: d.getUTCDay(), data: d.toISOString().slice(0, 10) };
}

/** Segunda a sexta, 8 h às 18 h; sábado, 8 h ao meio-dia. Fora disso, ninguém é acordado. */
export function horarioComercial(agora: Date) {
  const { hora, dia } = emSaoPaulo(agora);
  if (dia === 0) return false;
  if (dia === 6) return hora >= 8 && hora < 12;
  return hora >= 8 && hora < 18;
}

const plural = (n: number, s: string, p = `${s}s`) => `${n} ${n === 1 ? s : p}`;

/** Texto do aviso (vai no {{1}} do template; sem quebra de linha, a Meta não aceita). */
export function textoNovo(c: { protocolo: string; nome: string; modelo: string | null }) {
  const modelo = c.modelo ? (NOME_MODELO[c.modelo as Modelo] ?? c.modelo) : null;
  const quem = [c.nome.split(" ")[0], modelo].filter(Boolean).join(", ");
  return `chegou o chamado ${c.protocolo}${quem ? ` (${quem})` : ""} e ele espera a sua decisão`;
}

export function textoResumo(criados: Date[], agora: Date) {
  const vencidos = criados.filter((d) => prazoSLA(d) < agora).length;
  const maisAntigo = Math.min(...criados.map((d) => d.getTime()));
  const dias = Math.floor((agora.getTime() - maisAntigo) / 86_400_000);
  const espera = dias >= 1 ? `há ${plural(dias, "dia")}` : "há menos de um dia";
  const fila = `${criados.length === 1 ? "há 1 chamado esperando" : `há ${criados.length} chamados esperando`} decisão`;
  return {
    vencidos,
    texto: vencidos
      ? `${fila}, ${vencidos === 1 ? "1 com o prazo de 24 horas vencido" : `${vencidos} com o prazo de 24 horas vencido`}; o mais antigo espera ${espera}`
      : `${fila}, ${criados.length === 1 ? "dentro do prazo" : "todos dentro do prazo"}`,
  };
}

async function enviar(telefone: string, texto: string, chave: string) {
  const url = process.env.CONVERSAS_AVISO_URL;
  const segredo = process.env.CONVERSAS_AVISO_SEGREDO;
  if (!url || !segredo) return { ok: false, motivo: "sem conexão com o Conversas" };
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-loja-segredo": segredo },
      body: JSON.stringify({
        telefone,
        nome: "Equipe Vibra Vert",
        template: "assistencia_aviso_equipe",
        vars: { body: [texto, LINK_FILA] },
        chave: `equipe:${telefone}:${chave}`,
      }),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    if (!r.ok) {
      const erro = (await r.text()).slice(0, 300);
      console.error("[assistencia] aviso à equipe", chave, r.status, erro);
      return { ok: false, motivo: erro };
    }
    return { ok: true };
  } catch (e) {
    console.error("[assistencia] aviso à equipe", chave, e instanceof Error ? e.message : e);
    return { ok: false, motivo: "Conversas não respondeu" };
  }
}

/** Chamado entrou na fila: o técnico fica sabendo na hora (em horário comercial). */
export async function avisarEquipeNovo(c: { protocolo: string; nome: string; modelo: string | null }, agora = new Date()) {
  if (!horarioComercial(agora)) return;
  for (const tel of numeros(process.env.ASSISTENCIA_WHATSAPP_TECNICO)) await enviar(tel, textoNovo(c), `novo:${c.protocolo}`);
}

/**
 * Resumo das 9 h e das 14 h (agendamento da Vercel): o técnico recebe sempre que
 * há fila; o dono, só quando algum cliente já passou do prazo.
 */
export async function resumoEquipe(agora = new Date()) {
  if (!horarioComercial(agora)) return { enviado: false, motivo: "fora do horário comercial" };
  const fila = await prisma.chamado.findMany({ where: { status: "EM_ANALISE" }, select: { criadoEm: true } });
  if (!fila.length) return { enviado: false, motivo: "fila vazia" };
  const { texto, vencidos } = textoResumo(fila.map((c) => c.criadoEm), agora);
  const { data, hora } = emSaoPaulo(agora);
  const chave = `resumo:${data}:${hora < 12 ? "manha" : "tarde"}`;
  const para = [
    ...numeros(process.env.ASSISTENCIA_WHATSAPP_TECNICO),
    ...(vencidos ? numeros(process.env.ASSISTENCIA_WHATSAPP_DONO) : []),
  ];
  const resultado = [];
  for (const tel of new Set(para)) resultado.push({ tel: `…${tel.slice(-4)}`, ...(await enviar(tel, texto, chave)) });
  return { enviado: true, chamados: fila.length, vencidos, resultado };
}
