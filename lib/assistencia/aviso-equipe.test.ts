import { describe, expect, it } from "vitest";
import { horarioComercial, textoNovo, textoResumo } from "./aviso-equipe";

// Horas em UTC; São Paulo é UTC−3.
const sp = (iso: string) => new Date(`${iso}-03:00`);

describe("aviso à equipe · horário comercial", () => {
  it("dia útil das 8 h às 18 h", () => {
    expect(horarioComercial(sp("2026-11-13T07:59:00"))).toBe(false); // sexta
    expect(horarioComercial(sp("2026-11-13T08:00:00"))).toBe(true);
    expect(horarioComercial(sp("2026-11-13T17:59:00"))).toBe(true);
    expect(horarioComercial(sp("2026-11-13T18:00:00"))).toBe(false);
  });
  it("sábado só de manhã, domingo nunca", () => {
    expect(horarioComercial(sp("2026-11-14T09:00:00"))).toBe(true);
    expect(horarioComercial(sp("2026-11-14T12:00:00"))).toBe(false);
    expect(horarioComercial(sp("2026-11-15T10:00:00"))).toBe(false);
  });
  it("madrugada de São Paulo que já é dia em UTC não conta", () => {
    expect(horarioComercial(new Date("2026-11-13T09:00:00Z"))).toBe(false); // 6 h em SP
  });
});

describe("aviso à equipe · textos", () => {
  it("chamado novo com nome e modelo, sem quebra de linha", () => {
    const t = textoNovo({ protocolo: "AT-2026-000006", nome: "Bruna Souza", modelo: "vv900" });
    expect(t).toMatch(/^chegou o chamado AT-2026-000006 \(Bruna, .+\) e ele espera a sua decisão$/);
    expect(t).not.toMatch(/\n/);
  });
  it("resumo conta os vencidos pelo prazo de 1 dia útil", () => {
    const agora = sp("2026-11-13T09:00:00");
    const r = textoResumo([sp("2026-10-20T15:00:00"), sp("2026-11-12T20:00:00")], agora);
    expect(r.vencidos).toBe(1);
    expect(r.texto).toBe("há 2 chamados esperando decisão, 1 com o prazo de 24 horas vencido; o mais antigo espera há 23 dias");
  });
  it("resumo sem vencido", () => {
    const r = textoResumo([sp("2026-11-13T08:00:00")], sp("2026-11-13T09:00:00"));
    expect(r).toEqual({ vencidos: 0, texto: "há 1 chamado esperando decisão, dentro do prazo" });
  });
});
