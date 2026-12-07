'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { mensalidadeEmAtraso } from '@/lib/mensalidadeEmAtraso';
import { formatarEuro } from '@/lib/ajusteMensalidade';
import {
  obterFeriasMes, obterPagamentosFerias, gravarPagamentoFerias, avisoValorMudou, textoDiasExtra,
  type FeriasAluno, type PagamentoFerias,
} from '@/lib/ferias';
import EtiquetaEstado from '../alunos/EtiquetaEstado';

interface Props {
  ano: number;
  mes: number;
  diaLimite: number;
  showError: (m: string) => void;
  showSuccess: (m: string) => void;
  /** Esperado/pago desta secção, para entrarem nas caixas gerais de Pagamentos. */
  onTotais?: (t: { esperado: number; pago: number }) => void;
}

type Linha = FeriasAluno & { nome: string; ativo: boolean | null; apagado_em: string | null };

// Férias do mês (só direção): "N dias" e valor por aluno (ferias_mes_centro —
// nunca recalculado aqui) e marcar/desmarcar pago. Só aparece se houver férias
// cobradas neste mês (centro sem preço por dia não mostra nada).
export default function FeriasDoMes({ ano, mes, diaLimite, showError, showSuccess, onTotais }: Props) {
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [pagamentos, setPagamentos] = useState<Record<string, PagamentoFerias>>({});
  const [aCarregar, setACarregar] = useState(true);
  const [aGravar, setAGravar] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const [ferias, pags] = await Promise.all([obterFeriasMes(ano, mes), obterPagamentosFerias(ano, mes)]);
      const ids = Object.keys(ferias);
      const nomes = new Map<string, { nome: string; ativo: boolean | null; apagado_em: string | null }>();
      if (ids.length > 0) {
        const { data, error } = await supabase.from('alunos').select('id, nome, ativo, apagado_em').in('id', ids);
        if (error) throw error;
        for (const a of data || []) nomes.set(a.id, { nome: a.nome, ativo: a.ativo ?? null, apagado_em: a.apagado_em ?? null });
      }
      setLinhas(
        ids.map((id) => ({ ...ferias[id], nome: nomes.get(id)?.nome ?? 'Desconhecido', ativo: nomes.get(id)?.ativo ?? null, apagado_em: nomes.get(id)?.apagado_em ?? null }))
          .sort((a, b) => a.nome.localeCompare(b.nome))
      );
      setPagamentos(pags);
    } catch (e) {
      showError('Erro ao carregar as férias: ' + ((e as Error)?.message ?? 'desconhecido'));
    }
    setACarregar(false);
    // showError vem de um hook e muda de identidade: fora das dependências.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ano, mes]);

  // carregar é assíncrono: só atualiza o estado depois dos pedidos terminarem.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { carregar(); }, [carregar]);

  const alternarPago = async (l: Linha) => {
    const { data: { user } } = await supabase.auth.getUser();
    const centroId = user?.app_metadata?.centro_id;
    if (!centroId) { showError('Não foi possível identificar o centro. Volta a entrar.'); return; }
    const atual = pagamentos[l.alunoId];
    const novoPago = !(atual?.pago);
    setAGravar(l.alunoId);
    try {
      const gravado = await gravarPagamentoFerias({
        centroId, alunoId: l.alunoId, ano, mes, pago: novoPago, valor: l.valor, hojeISO: getHojeLisboa(),
      });
      setPagamentos((prev) => ({ ...prev, [l.alunoId]: gravado }));
      showSuccess(novoPago ? 'Férias marcadas como pagas.' : 'Férias marcadas como não pagas.');
    } catch (e) {
      showError('Erro ao atualizar o pagamento das férias: ' + ((e as Error)?.message ?? 'desconhecido'));
    }
    setAGravar(null);
  };

  const totalEsperado = linhas.reduce((acc, l) => acc + l.valor, 0);
  const totalPago = linhas.reduce((acc, l) => {
    const p = pagamentos[l.alunoId];
    return acc + (p?.pago ? (p.valorPago ?? l.valor) : 0);
  }, 0);

  // Avisa a página dos totais (zeros enquanto carrega/sem férias) — nunca deixa números de outro mês.
  useEffect(() => {
    onTotais?.(aCarregar ? { esperado: 0, pago: 0 } : { esperado: totalEsperado, pago: totalPago });
    // onTotais é um setState estável do pai.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aCarregar, totalEsperado, totalPago]);

  if (aCarregar || linhas.length === 0) return null;

  return (
    <section data-testid="ferias-secao" className="mt-8 bg-surface border border-border rounded-4xl shadow-2xl overflow-visible">
      <header className="p-6 border-b border-border">
        <h2 className="text-sm font-black uppercase tracking-widest text-primary">Férias</h2>
        <p data-testid="ferias-resumo" className="text-[11px] text-muted mt-1">Esperado {formatarEuro(totalEsperado)} · Pago {formatarEuro(totalPago)}</p>
      </header>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-page/50 border-b border-border text-[10px] uppercase tracking-widest text-muted">
              <th className="p-4 font-black">Aluno</th>
              <th className="p-4 font-black text-center">Dias extra</th>
              <th className="p-4 font-black text-right">Valor</th>
              <th className="p-4 font-black text-center">Estado</th>
              <th className="p-4 font-black text-right">Valor pago</th>
              <th className="p-4 font-black text-center">Data</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {linhas.map((l) => {
              const p = pagamentos[l.alunoId];
              const pago = !!p?.pago;
              const aviso = avisoValorMudou(pago, p?.valorPago ?? null, l.valor);
              const atraso = mensalidadeEmAtraso({ pago, valorEsperado: l.valor, ano, mes, diaLimite, hojeISO: getHojeLisboa() });
              return (
                <tr key={l.alunoId} data-testid="ferias-linha" className="hover:bg-raised/20">
                  <td className="p-4 font-black text-primary whitespace-nowrap">
                    <span className="flex items-center gap-2">{l.nome} <EtiquetaEstado aluno={{ ativo: l.ativo, apagado_em: l.apagado_em }} /></span>
                  </td>
                  <td data-testid="ferias-dias" className="p-4 text-center font-mono text-secondary whitespace-nowrap">{textoDiasExtra(l.dias)}</td>
                  <td className="p-4 text-right font-mono font-bold text-secondary whitespace-nowrap">
                    <span data-testid="ferias-valor">{formatarEuro(l.valor)}</span>
                    {atraso && (
                      <p data-testid="ferias-atraso" className="text-[9px] text-danger font-bold flex items-center gap-1 justify-end mt-1">
                        <AlertTriangle size={11} /> Em atraso
                      </p>
                    )}
                    {aviso && <p data-testid="ferias-valor-mudou" className="text-[9px] text-warning font-bold mt-1 whitespace-normal">{aviso}</p>}
                  </td>
                  <td className="p-4 text-center whitespace-nowrap">
                    <button type="button" data-testid="ferias-estado" disabled={aGravar === l.alunoId} onClick={() => alternarPago(l)}
                      className={`px-3 py-1.5 min-h-8 rounded-full text-[10px] font-black uppercase tracking-widest border transition-all disabled:opacity-50 ${pago ? 'bg-success-bg text-success border-success/30' : 'bg-danger-bg text-danger border-danger/30'}`}>
                      {pago ? 'Pago' : 'Não Pago'}
                    </button>
                  </td>
                  <td data-testid="ferias-valor-pago" className="p-4 text-right font-mono text-secondary">{pago && p?.valorPago != null ? formatarEuro(p.valorPago) : '—'}</td>
                  <td data-testid="ferias-data" className="p-4 text-center font-mono text-secondary text-xs">{pago ? (p?.dataPagamento ?? '—') : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
