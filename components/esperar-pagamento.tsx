"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Pedido esperando Pix: a página se atualiza sozinha até o pagamento cair.
 *
 * A pessoa paga no app do banco e volta para cá. Sem isso a tela ficava em
 * "Aguardando pagamento" e a conversão de compra (Google Ads, Analytics, pixel
 * do Meta no navegador) só disparava se ela recarregasse · a maioria das vendas
 * por Pix nunca chegava à campanha, que otimizava às cegas.
 *
 * Confere a cada 5 s com a aba visível, e na hora em que ela volta a ficar
 * visível (saiu do app do banco). Para depois de 30 minutos.
 */
export function EsperarPagamento() {
  const router = useRouter();
  useEffect(() => {
    const fim = Date.now() + 30 * 60_000;
    const conferir = () => {
      if (Date.now() > fim) return clearInterval(t);
      if (document.visibilityState === "visible") router.refresh();
    };
    const t = setInterval(conferir, 5000);
    document.addEventListener("visibilitychange", conferir);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", conferir);
    };
  }, [router]);
  return null;
}
