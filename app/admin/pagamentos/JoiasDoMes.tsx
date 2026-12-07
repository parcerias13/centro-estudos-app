'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Plus, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getHojeLisboa, dataLisboaDe, horaLisboaDe } from '@/lib/dataLisboa';
import { mensalidadeEmAtraso } from '@/lib/mensalidadeEmAtraso';
import { normalizarJoia, SELECT_JOIA, textoValorJoia, type Joia, type AjusteJoia } from '@/lib/joias';
import { formatarEuro } from '@/lib/ajusteMensalidade';
import EtiquetaEstado from '../alunos/EtiquetaEstado';
import AjustarMensalidadeModal from './AjustarMensalidadeModal';

interface Props {
  ano: number;
  mes: number;
  diaLimite: number;
  showError: (m: string) => void;
  showSuccess: (m: string) => void;
  /** Esperado/pago desta secção, para entrarem nas caixas gerais de Pagamentos. */
  onTotais?: (t: { esperado: number; pago: number }) => void;
}

type LinhaJoia = Joia & { nome: string; ativo: boolean | null; apagado_em: string | null };

// Jóias do mês (só direção): marcar/desmarcar pago, ajustar (ou isentar, 0 €) e
// cobrar à mão. A secção só aparece se houver jóias neste mês ou se o centro
// permitir cobrar uma (a direção pode sempre cobrar).
export default function JoiasDoMes({ ano, mes, diaLimite, showError, showSuccess, onTotais }: Props) {
  const [linhas, setLinhas] = useState<LinhaJoia[]>([]);
  const [ajustes, setAjustes] = useState<Record<string, AjusteJoia[]>>({});
  const [valorCentro, setValorCentro] = useState<number | null>(null);
  const [aCarregar, setACarregar] = useState(true);
  const [ajustar, setAjustar] = useState<LinhaJoia | null>(null);
  const [historicoAberto, setHistoricoAberto] = useState<string | null>(null);
  const [cobrando, setCobrando] = useState(false);

  const carregar = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) return;
    const [{ data: joias, error }, { data: ajustesData }, { data: staffData }, { data: cfg }] = await Promise.all([
      supabase.from('joias').select(`${SELECT_JOIA}, alunos(nome, ativo, apagado_em)`).eq('centro_id', centro_id).eq('ano', ano).eq('mes', mes),
      supabase.from('joias_ajustes').select('id, joia_id, valor_antes, valor_depois, motivo, ajustado_por, ajustado_em').eq('centro_id', centro_id).order('ajustado_em', { ascending: false }),
      supabase.from('staff').select('id, name').eq('centro_id', centro_id),
      supabase.from('config_centro').select('valor_joia').eq('id', centro_id).maybeSingle(),
    ]);
    if (error) {
      showError('Erro ao carregar as jóias: ' + error.message);
      setACarregar(false);
      return;
    }
    const aluno = (a: unknown) => (Array.isArray(a) ? a[0] : a) as { nome?: string; ativo?: boolean | null; apagado_em?: string | null } | null;
    const novas = (joias || []).map((j) => ({
      ...normalizarJoia(j as Record<string, unknown>),
      nome: aluno((j as { alunos?: unknown }).alunos)?.nome ?? 'Desconhecido',
      ativo: aluno((j as { alunos?: unknown }).alunos)?.ativo ?? null,
      apagado_em: aluno((j as { alunos?: unknown }).alunos)?.apagado_em ?? null,
    })).sort((a, b) => a.nome.localeCompare(b.nome));
    const ids = new Set(novas.map((j) => j.id));
    const nomes = new Map((staffData || []).map((s) => [s.id as string, s.name as string]));
    const porJoia: Record<string, AjusteJoia[]> = {};
    for (const a of ajustesData || []) {
      if (!ids.has(a.joia_id)) continue;
      (porJoia[a.joia_id] ??= []).push({ ...a, valor_antes: Number(a.valor_antes), valor_depois: Number(a.valor_depois), nome_autor: a.ajustado_por ? nomes.get(a.ajustado_por) ?? null : null });
    }
    setLinhas(novas);
    setAjustes(porJoia);
    setValorCentro(cfg?.valor_joia != null ? Number(cfg.valor_joia) : null);
    setACarregar(false);
    // showError vem de um hook e muda de identidade: fora das dependências.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ano, mes]);

  // carregar é assíncrono: só atualiza o estado depois dos pedidos terminarem.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { carregar(); }, [carregar]);

  const alternarPago = async (j: LinhaJoia) => {
    // Marcar: valor pago = valor da jóia (já ajustado) e hoje em Lisboa.
    // Desmarcar: limpa o valor pago e a data.
    const campos = j.pago
      ? { pago: false, valor_pago: null, data_pagamento: null }
      : { pago: true, valor_pago: j.valor, data_pagamento: getHojeLisboa() };
    const { error } = await supabase.from('joias').update(campos).eq('id', j.id);
    if (error) {
      showError('Erro ao atualizar o pagamento da jóia: ' + error.message);
      return;
    }
    setLinhas((prev) => prev.map((x) => (x.id === j.id ? { ...x, ...campos } : x)));
    showSuccess(j.pago ? 'Jóia marcada como não paga.' : 'Jóia marcada como paga.');
  };

  const totalEsperado = linhas.reduce((acc, j) => acc + j.valor, 0);
  const totalPago = linhas.reduce((acc, j) => acc + (j.pago ? (j.valor_pago ?? j.valor) : 0), 0);

  // Avisa a página dos totais (zeros enquanto carrega/sem jóias) — nunca deixa números de outro mês.
  useEffect(() => {
    onTotais?.(aCarregar ? { esperado: 0, pago: 0 } : { esperado: totalEsperado, pago: totalPago });
    // onTotais é um setState estável do pai.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aCarregar, totalEsperado, totalPago]);

  if (aCarregar) return null;

  return (
    <section data-testid="joias-secao" className="mt-8 bg-surface border border-border rounded-4xl shadow-2xl overflow-visible">
      <header className="flex flex-wrap items-center justify-between gap-3 p-6 border-b border-border">
        <div>
          <h2 className="text-sm font-black uppercase tracking-widest text-primary">Jóia de inscrição</h2>
          <p className="text-[11px] text-muted mt-1">
            {linhas.length > 0 ? `Esperado ${formatarEuro(totalEsperado)} · Pago ${formatarEuro(totalPago)}` : 'Nenhuma jóia neste mês.'}
          </p>
        </div>
        <button type="button" data-testid="joia-cobrar-abrir" onClick={() => setCobrando(true)}
          className="flex items-center gap-1.5 px-3 min-h-11 rounded-xl border border-border text-secondary hover:text-primary font-black uppercase tracking-widest text-[10px]">
          <Plus size={12} /> Cobrar jóia
        </button>
      </header>

      {linhas.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-page/50 border-b border-border text-[10px] uppercase tracking-widest text-muted">
                <th className="p-4 font-black">Aluno</th>
                <th className="p-4 font-black text-right">Valor</th>
                <th className="p-4 font-black text-center">Estado</th>
                <th className="p-4 font-black text-right">Valor pago</th>
                <th className="p-4 font-black text-center">Data</th>
                <th className="p-4 font-black text-center">Ajuste</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {linhas.map((j) => {
                const hist = ajustes[j.id] ?? [];
                const atraso = mensalidadeEmAtraso({ pago: j.pago, valorEsperado: j.valor, ano, mes, diaLimite, hojeISO: getHojeLisboa() });
                return (
                  <tr key={j.id} data-testid="joia-linha" className="hover:bg-raised/20">
                    <td className="p-4 font-black text-primary whitespace-nowrap">
                      <span className="flex items-center gap-2">{j.nome} <EtiquetaEstado aluno={{ ativo: j.ativo, apagado_em: j.apagado_em }} />
                        {j.origem === 'manual' && <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-md bg-raised text-muted border border-border">à mão</span>}
                      </span>
                    </td>
                    <td className="p-4 text-right font-mono font-bold text-secondary whitespace-nowrap">
                      <span data-testid="joia-valor">{textoValorJoia(j.valor)}</span>
                      {hist.length > 0 && (
                        <div className="relative mt-1 flex justify-end">
                          <button type="button" data-testid="joia-ajustada" onClick={() => setHistoricoAberto(historicoAberto === j.id ? null : j.id)}
                            title={`${hist[0].motivo} — ${hist[0].nome_autor ?? 'direção'}, ${dataLisboaDe(hist[0].ajustado_em)} ${horaLisboaDe(hist[0].ajustado_em)}`}
                            className="text-[9px] font-black uppercase px-2 py-0.5 rounded-md bg-raised text-muted border border-border min-h-6">ajustada</button>
                          {historicoAberto === j.id && (
                            <div data-testid="joia-ajuste-historico" className="absolute right-0 top-full mt-1 z-20 w-72 text-left bg-surface border border-border rounded-xl shadow-2xl p-3 space-y-2 font-sans whitespace-normal">
                              {hist.map((a) => (
                                <div key={a.id} className="text-[11px] text-secondary">
                                  <p className="font-bold text-primary">{textoValorJoia(a.valor_antes)} → {textoValorJoia(a.valor_depois)}</p>
                                  <p>{a.motivo}</p>
                                  <p className="text-muted">{a.nome_autor ?? 'Direção'} · {dataLisboaDe(a.ajustado_em)} {horaLisboaDe(a.ajustado_em)}</p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      {atraso && (
                        <p data-testid="joia-atraso" className="text-[9px] text-danger font-bold flex items-center gap-1 justify-end mt-1">
                          <AlertTriangle size={11} /> Em atraso
                        </p>
                      )}
                    </td>
                    <td className="p-4 text-center whitespace-nowrap">
                      {!j.pago && j.valor === 0 ? (
                        <span data-testid="joia-isenta" className="px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border border-border bg-raised text-muted">Isenta</span>
                      ) : (
                        <button type="button" data-testid="joia-estado" onClick={() => alternarPago(j)}
                          className={`px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border transition-all ${j.pago ? 'bg-success-bg text-success border-success/30' : 'bg-danger-bg text-danger border-danger/30'}`}>
                          {j.pago ? 'Pago' : 'Não Pago'}
                        </button>
                      )}
                    </td>
                    <td data-testid="joia-valor-pago" className="p-4 text-right font-mono text-secondary">{j.pago && j.valor_pago !== null ? formatarEuro(j.valor_pago) : '—'}</td>
                    <td data-testid="joia-data" className="p-4 text-center font-mono text-secondary text-xs">{j.data_pagamento ?? '—'}</td>
                    <td className="p-4 text-center whitespace-nowrap">
                      <button type="button" data-testid="joia-ajustar" disabled={j.pago} onClick={() => setAjustar(j)}
                        className="text-[10px] font-black uppercase px-2 py-1 min-h-8 rounded-md border border-border text-secondary hover:text-primary disabled:opacity-40 disabled:cursor-not-allowed">Ajustar</button>
                      {j.pago && <p data-testid="joia-ajustar-aviso" className="text-[9px] text-muted mt-0.5">Desmarca o pagamento para ajustar</p>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {ajustar && (
        <AjustarMensalidadeModal
          mensalidadeId={ajustar.id}
          funcao="ajustar_joia"
          nome={ajustar.nome}
          valorAtual={ajustar.valor}
          valorFicha={valorCentro}
          onClose={() => setAjustar(null)}
          onConcluido={(res) => {
            setAjustar(null);
            showSuccess(`Jóia ajustada: ${textoValorJoia(res.valor_antes)} → ${textoValorJoia(res.valor_depois)}.`);
            carregar();
          }}
        />
      )}

      {cobrando && (
        <CobrarJoiaModal
          valorCentro={valorCentro}
          onClose={() => setCobrando(false)}
          onConcluido={() => { setCobrando(false); showSuccess('Jóia criada.'); carregar(); }}
        />
      )}
    </section>
  );
}

function CobrarJoiaModal({ valorCentro, onClose, onConcluido }: { valorCentro: number | null; onClose: () => void; onConcluido: () => void }) {
  const [alunos, setAlunos] = useState<{ id: string; nome: string }[]>([]);
  const [alunoId, setAlunoId] = useState('');
  const [valor, setValor] = useState('');
  const [aEnviar, setAEnviar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let ativo = true;
    supabase.from('alunos').select('id, nome').is('apagado_em', null).order('nome').then(({ data }) => {
      if (ativo) setAlunos((data || []) as { id: string; nome: string }[]);
    });
    return () => { ativo = false; };
  }, []);

  const confirmar = async () => {
    setErro(null);
    if (!alunoId) { setErro('Escolhe o aluno.'); return; }
    const bruto = valor.trim().replace(',', '.');
    const numero = bruto === '' ? null : Number(bruto);
    if (numero !== null && Number.isNaN(numero)) { setErro('Indica um valor válido ou deixa vazio para usar o do centro.'); return; }
    if (numero === null && valorCentro === null) { setErro('O centro não tem jóia definida: indica um valor.'); return; }
    setAEnviar(true);
    const { error } = await supabase.rpc('cobrar_joia', { p_aluno: alunoId, p_valor: numero });
    setAEnviar(false);
    if (error) { setErro(error.message); return; }
    onConcluido();
  };

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[100] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Cobrar jóia">
      <div className="bg-surface border border-border rounded-3xl p-6 w-full max-w-md space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-black">Cobrar jóia de inscrição</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="p-2 -m-2 text-muted hover:text-primary min-h-11 min-w-11 flex items-center justify-center"><X size={18} /></button>
        </div>
        <p className="text-sm text-secondary">Cria uma jóia no mês corrente (por exemplo, para um aluno reativado). Sem valor, usa o do centro{valorCentro !== null ? ` (${textoValorJoia(valorCentro)})` : ''}.</p>
        <div className="space-y-2">
          <label htmlFor="joia-aluno" className="text-[10px] font-black uppercase tracking-widest text-muted">Aluno</label>
          <select id="joia-aluno" value={alunoId} onChange={(e) => setAlunoId(e.target.value)} className="w-full bg-page border border-border p-3 rounded-xl outline-none focus:border-accent">
            <option value="">Escolhe o aluno</option>
            {alunos.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <label htmlFor="joia-valor-cobrar" className="text-[10px] font-black uppercase tracking-widest text-muted">Valor (€, opcional)</label>
          <input id="joia-valor-cobrar" type="number" step="0.01" min={0} value={valor} onChange={(e) => setValor(e.target.value)} placeholder={valorCentro !== null ? String(valorCentro) : '0.00'}
            className="w-full bg-page border border-border p-3 rounded-xl outline-none focus:border-accent font-mono" />
        </div>
        {erro && <p role="alert" data-testid="joia-cobrar-erro" className="text-sm font-bold text-danger bg-danger-bg border border-danger/30 rounded-xl px-3 py-2">{erro}</p>}
        <div className="flex gap-3 justify-end">
          <button type="button" onClick={onClose} className="px-5 py-3 min-h-11 rounded-xl border border-border text-secondary font-bold text-sm">Cancelar</button>
          <button type="button" data-testid="joia-cobrar-confirmar" onClick={confirmar} disabled={aEnviar} className="px-5 py-3 min-h-11 rounded-xl bg-accent text-on-accent font-black text-sm flex items-center gap-2 disabled:opacity-50">
            {aEnviar && <Loader2 size={16} className="animate-spin" />}
            Cobrar jóia
          </button>
        </div>
      </div>
    </div>
  );
}
