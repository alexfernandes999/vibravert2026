import { prisma } from "@/lib/prisma";
import { assuntoVibrinha, fichaCliente, lerVibrinha, paramsPessoa, telefoneE164, type Assunto } from "@/lib/clientes";

/**
 * Atendimento · a caixa de entrada de quem falou com a Vibra Vert, separada
 * dos compradores (Clientes). Cada item é um contato, não uma pessoa:
 *
 *   Chat do site   · conversa com a Vibrinha
 *   Formulário     · chamado aberto na assistência técnica (fotos, protocolo)
 *   WhatsApp       · conversa no Conversas que nasceu do site: avisos da assistência
 *                    e quem saiu da Vibrinha para o WhatsApp (11 5033-2829, número da Meta)
 *
 * Assunto: Vendas ou SAC. O chamado é sempre SAC; a Vibrinha é classificada
 * pelo que a pessoa escreveu; o WhatsApp, pelo que o originou.
 *
 * Estado: aberto ou encerrado. Encerrar é organização da caixa de entrada, não
 * mexe no chamado nem no Conversas. Fica na trilha de auditoria (Registro: quem
 * e quando, nunca apagado); reabrir é outro registro. Mensagem nova depois do
 * encerramento reabre sozinho. Chamado finalizado já nasce encerrado.
 */

export const CANAIS_ATENDIMENTO = ["Chat do site", "Formulário", "WhatsApp"] as const;
export type CanalAtendimento = (typeof CANAIS_ATENDIMENTO)[number];
export const ESTADOS_ATENDIMENTO = ["Abertos", "Encerrados"] as const;
export type EstadoAtendimento = (typeof ESTADOS_ATENDIMENTO)[number];

const ENCERROU = "encerrou o atendimento";
const REABRIU = "reabriu o atendimento";

export type Encerramento = { em: Date; por: string };

export type ItemAtendimento = {
  chave: string; // v:<conversa> · c:<protocolo> · w:<conversa do Conversas>
  canal: CanalAtendimento;
  assunto: Assunto;
  nome: string;
  previa: string;
  quando: Date;
  status: string | null;
  aguardando: boolean;
  telefone: string | null;
  email: string | null;
  documento: string | null;
  /** Encerrado: quando e por quem. Null = aberto. */
  encerrado: Encerramento | null;
};

type ConversaWhats = {
  id: string;
  telefone: string;
  nome: string | null;
  origem: string | null;
  /** Mensagem pronta que a pessoa mandou ao sair da Vibrinha (quando veio por ela). */
  vibrinha?: string | null;
  numero: string;
  estado: string;
  quando: string;
  ultima: { direcao: string; texto: string } | null;
  aguardando: boolean;
  link: string;
};

const CHAMADO_FECHADO = ["CONCLUIDO", "ENCERRADO", "NEGADO", "RECUSADO", "ORIENTADO_MARKETPLACE"];

/** Conversas de WhatsApp nascidas do site, pelo Conversas. Sem conexão, lista vazia. */
async function whatsappDoSite(): Promise<{ conversas: ConversaWhats[]; erro?: string }> {
  const url = process.env.CONVERSAS_AVISO_URL;
  const segredo = process.env.CONVERSAS_AVISO_SEGREDO;
  if (!url || !segredo) return { conversas: [], erro: "WhatsApp não conectado ao painel" };
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-loja-segredo": segredo },
      body: JSON.stringify({ acao: "conversas_loja" }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    const d = await r.json();
    if (!r.ok || !Array.isArray(d.conversas)) return { conversas: [], erro: d?.erro ?? `Conversas respondeu ${r.status}` };
    return { conversas: d.conversas };
  } catch (e) {
    return { conversas: [], erro: e instanceof Error ? e.message : "Conversas não respondeu" };
  }
}

/** O último encerrar/reabrir de cada atendimento, pela trilha de auditoria. */
async function encerramentos() {
  const r = await prisma.registro.findMany({
    where: { acao: { in: [ENCERROU, REABRIU] }, alvo: { not: null } },
    orderBy: { criadoEm: "desc" },
    take: 5000,
    select: { acao: true, alvo: true, criadoEm: true, usuario: { select: { nome: true } } },
  });
  const ultimo = new Map<string, { encerrou: boolean; em: Date; por: string }>();
  for (const x of r) if (!ultimo.has(x.alvo!)) ultimo.set(x.alvo!, { encerrou: x.acao === ENCERROU, em: x.criadoEm, por: x.usuario.nome });
  return ultimo;
}

function estadoDe(i: Omit<ItemAtendimento, "encerrado">, u: { encerrou: boolean; em: Date; por: string } | undefined): Encerramento | null {
  // Quem mexeu por último manda, a não ser que tenha chegado coisa nova depois.
  if (u) return u.encerrou && u.em >= i.quando ? { em: u.em, por: u.por } : null;
  if (i.canal === "Formulário" && i.status && CHAMADO_FECHADO.includes(i.status)) return { em: i.quando, por: "chamado finalizado" };
  return null;
}

/** Encerrar ou reabrir: um registro novo na trilha, com quem fez. */
export async function marcarAtendimento(chave: string, encerrar: boolean, usuarioId: string) {
  if (!/^[vcw]:.+/.test(chave)) throw new Error("atendimento inválido");
  await prisma.registro.create({ data: { usuarioId, acao: encerrar ? ENCERROU : REABRIU, alvo: chave } });
}

export type FiltroAtendimento = { canal?: string | null; assunto?: string | null; q?: string | null; estado?: string | null };

export async function listarAtendimento(f: FiltroAtendimento = {}) {
  const canal = (CANAIS_ATENDIMENTO as readonly string[]).includes(f.canal ?? "") ? (f.canal as CanalAtendimento) : null;
  const assunto = f.assunto === "Vendas" || f.assunto === "SAC" ? (f.assunto as Assunto) : null;
  const q = f.q?.trim() || null;
  const qd = q ? q.replace(/\D/g, "") : "";

  const estado: EstadoAtendimento = f.estado === "Encerrados" ? "Encerrados" : "Abertos";

  // As três fontes sempre: os números das abas precisam bater com o que cada uma mostra.
  const [chats, chamados, whats, ultimo] = await Promise.all([
    prisma.conversa.findMany({
      where: q
        ? { OR: [{ nome: { contains: q, mode: "insensitive" } }, { dialogo: { contains: q, mode: "insensitive" } }] }
        : { dialogo: { not: "" } },
      orderBy: { criadoEm: "desc" },
      take: 150,
    }),
    prisma.chamado.findMany({
      where: q
        ? {
            OR: [
              { nome: { contains: q, mode: "insensitive" } },
              { protocolo: { contains: q.toUpperCase() } },
              { email: { contains: q, mode: "insensitive" } },
              ...(qd.length >= 5 ? [{ documento: { startsWith: qd } }, { telefone: { endsWith: qd.slice(-8) } }] : []),
            ],
          }
        : undefined,
      orderBy: { criadoEm: "desc" },
      take: 150,
      select: { protocolo: true, nome: true, status: true, modelo: true, ocorrido: true, criadoEm: true, telefone: true, email: true, documento: true },
    }),
    whatsappDoSite(),
    encerramentos(),
  ]);

  const itens: Omit<ItemAtendimento, "encerrado">[] = [];
  for (const c of chats) {
    const v = lerVibrinha(c.dialogo);
    const ultimaDoCliente = [...v.mensagens].reverse().find((m) => m.de === "cliente")?.texto;
    itens.push({
      chave: `v:${c.id}`,
      canal: "Chat do site",
      assunto: assuntoVibrinha(`${c.apurado ?? ""} ${c.dialogo}`),
      nome: v.nome ?? c.nome ?? "Visitante do site",
      previa: c.apurado || ultimaDoCliente || "Abriu o chat",
      quando: c.criadoEm,
      status: c.origem ? `saiu pelo ${c.origem}` : null,
      aguardando: false,
      telefone: v.telefone,
      email: v.email,
      documento: null,
    });
  }
  for (const c of chamados) {
    itens.push({
      chave: `c:${c.protocolo}`,
      canal: "Formulário",
      assunto: "SAC",
      nome: c.nome,
      previa: `${c.protocolo}${c.modelo ? ` · ${c.modelo}` : ""} · ${c.ocorrido}`.slice(0, 160),
      quando: c.criadoEm,
      status: c.status,
      aguardando: !CHAMADO_FECHADO.includes(c.status),
      telefone: telefoneE164(c.telefone),
      email: c.email,
      documento: c.documento,
    });
  }
  for (const w of whats.conversas) {
    if (q && !`${w.nome ?? ""} ${w.telefone}`.toLowerCase().includes(q.toLowerCase()) && !(qd.length >= 5 && w.telefone.includes(qd))) continue;
    itens.push({
      chave: `w:${w.id}`,
      canal: "WhatsApp",
      // Aviso da assistência é SAC; quem veio da Vibrinha, pelo que conversou com ela.
      assunto: w.origem?.startsWith("site:assistencia") ? "SAC" : w.vibrinha ? assuntoVibrinha(w.vibrinha) : "Vendas",
      nome: w.nome ?? `+${w.telefone}`,
      previa: w.ultima ? `${w.ultima.direcao === "entrada" ? "" : "Nós: "}${w.ultima.texto}` : "Sem mensagens",
      quando: new Date(w.quando),
      status: w.origem === "vibrinha" ? `veio da Vibrinha · ${w.numero}` : w.numero,
      aguardando: w.aguardando,
      telefone: w.telefone,
      email: null,
      documento: null,
    });
  }

  const todos: ItemAtendimento[] = itens
    .map((i) => ({ ...i, encerrado: estadoDe(i, ultimo.get(i.chave)) }))
    .filter((i) => !assunto || i.assunto === assunto)
    .sort((a, b) => b.quando.getTime() - a.quando.getTime());
  const noEstado = (i: ItemAtendimento, e: EstadoAtendimento) => (e === "Encerrados") === Boolean(i.encerrado);

  // Cada número conta o que aparece ao clicar nele, com os outros filtros mantidos.
  const contagem = Object.fromEntries(
    CANAIS_ATENDIMENTO.map((c) => [c, todos.filter((i) => i.canal === c && noEstado(i, estado)).length]),
  ) as Record<CanalAtendimento, number>;
  const porEstado = Object.fromEntries(
    ESTADOS_ATENDIMENTO.map((e) => [e, todos.filter((i) => (!canal || i.canal === canal) && noEstado(i, e)).length]),
  ) as Record<EstadoAtendimento, number>;
  const lista = todos.filter((i) => (!canal || i.canal === canal) && noEstado(i, estado)).slice(0, 200);
  return { itens: lista, todos, estado, contagem, porEstado, erroWhatsapp: whats.erro, whatsapp: whats.conversas };
}

/**
 * O atendimento aberto: o contato em si (chat, chamado ou WhatsApp) e, ao lado,
 * o histórico completo da pessoa (a mesma ficha de Clientes), quando dá para
 * saber quem ela é.
 */
export async function abrirAtendimento(chave: string) {
  const [tipo, id] = [chave.slice(0, 1), chave.slice(2)];
  if (!id) return null;

  if (tipo === "v") {
    const c = await prisma.conversa.findUnique({ where: { id } });
    if (!c) return null;
    const v = lerVibrinha(c.dialogo);
    const ficha = await fichaCliente({ v: c.id, e: v.email ?? undefined, t: v.telefone ?? undefined });
    return { tipo: "chat" as const, ficha, chat: { ...c, ...v, assunto: assuntoVibrinha(`${c.apurado ?? ""} ${c.dialogo}`) } };
  }
  if (tipo === "c") {
    const c = await prisma.chamado.findUnique({
      where: { protocolo: id },
      select: { protocolo: true, nome: true, status: true, faixa: true, modelo: true, tensao: true, ocorrido: true, criadoEm: true, telefone: true, email: true, documento: true, canal: true },
    });
    if (!c) return null;
    const ficha = await fichaCliente({ d: c.documento, e: c.email, t: telefoneE164(c.telefone) ?? undefined });
    return { tipo: "chamado" as const, ficha, chamado: c };
  }
  if (tipo === "w") {
    const { conversas } = await whatsappDoSite();
    const w = conversas.find((x) => x.id === id);
    if (!w) return null;
    const ficha = await fichaCliente({ t: w.telefone });
    return { tipo: "whatsapp" as const, ficha, whatsapp: w };
  }
  return null;
}

/** Link para a ficha da pessoa em Clientes. */
export const linkCliente = (i: { documento?: string | null; email?: string | null; telefone?: string | null }) =>
  `/admin/clientes?${paramsPessoa(i)}`;
