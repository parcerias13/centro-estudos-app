import { useMemo, useRef } from 'react';

/**
 * Contador de pedidos para ecrãs que navegam por mês: cada pedido de dados
 * chama novo() ao arrancar e, depois de cada await, só escreve no estado se
 * eAtual(id) ainda for verdade. Qualquer pedido posterior invalida os
 * anteriores, por isso uma resposta lenta de outro mês nunca sobrepõe o mês
 * atualmente escolhido.
 */
export function useGuardaPedidos() {
  const ref = useRef(0);
  return useMemo(() => ({
    novo: () => ++ref.current,
    eAtual: (id: number) => id === ref.current,
  }), []);
}
