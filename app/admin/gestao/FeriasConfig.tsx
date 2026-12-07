'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Loader2, Pencil, Plus, Save, Trash2, AlertTriangle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  obterPeriodosFerias, validarPeriodo, periodosSobrepostos, diasDoPeriodo, textoDias,
  type PeriodoFerias,
} from '@/lib/ferias';

interface Props {
  showError: (m: string) => void;
  showSuccess: (m: string) => void;
}

type Rascunho = { id: string | null; nome: string; inicio: string; fim: string };
const VAZIO: Rascunho = { id: null, nome: '', inicio: '', fim: '' };

const dataPt = (iso: string) => iso.split('-').reverse().join('/');

// Gestão › Regras do centro › Férias (só direção): preço por dia, máximo por
// semana e períodos de férias (criar, editar, apagar).
export default function FeriasConfig({ showError, showSuccess }: Props) {
  const [precoDia, setPrecoDia] = useState('');
  const [precoSemana, setPrecoSemana] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erroPrecos, setErroPrecos] = useState<string | null>(null);
  const [periodos, setPeriodos] = useState<PeriodoFerias[]>([]);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [erroPeriodo, setErroPeriodo] = useState<string | null>(null);
  const [aGuardar, setAGuardar] = useState(false);
  const [aApagar, setAApagar] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const [res, lista] = await Promise.all([fetch('/api/config-centro'), obterPeriodosFerias()]);
      if (res.ok) {
        const c = await res.json();
        setPrecoDia(c.ferias_preco_dia != null ? String(c.ferias_preco_dia) : '');
        setPrecoSemana(c.ferias_preco_semana != null ? String(c.ferias_preco_semana) : '');
      }
      setPeriodos(lista);
    } catch (e) {
      showError('Erro ao carregar as férias: ' + ((e as Error)?.message ?? 'desconhecido'));
    }
    // showError muda de identidade a cada render do hook.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // carregar é assíncrono: só atualiza o estado depois dos pedidos terminarem.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { carregar(); }, [carregar]);

  const guardarPrecos = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroPrecos(null);
    const num = (t: string) => (t.trim() === '' ? null : t.trim().replace(',', '.'));
    setSalvando(true);
    const res = await fetch('/api/config-centro', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ferias_preco_dia: num(precoDia) === null ? null : Number(num(precoDia)),
        ferias_preco_semana: num(precoSemana) === null ? null : Number(num(precoSemana)),
      }),
    });
    setSalvando(false);
    if (res.ok) {
      showSuccess('Preços das férias guardados.');
    } else {
      const body = await res.json().catch(() => ({}));
      setErroPrecos(body?.fieldErrors?.ferias_preco_dia || body?.fieldErrors?.ferias_preco_semana || body?.error || `Erro ao guardar (${res.status}).`);
    }
  };

  const guardarPeriodo = async () => {
    if (!rascunho) return;
    setErroPeriodo(null);
    const erro = validarPeriodo(rascunho);
    if (erro) { setErroPeriodo(erro); return; }
    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!user || !centro_id) { showError('Não foi possível identificar o centro. Volta a entrar.'); return; }
    setAGuardar(true);
    const campos = { nome: rascunho.nome.trim(), inicio: rascunho.inicio, fim: rascunho.fim };
    const { error } = rascunho.id
      ? await supabase.from('periodos_ferias').update(campos).eq('id', rascunho.id)
      : await supabase.from('periodos_ferias').insert({ ...campos, centro_id, criado_por: user.id });
    setAGuardar(false);
    if (error) { setErroPeriodo('Erro ao guardar o período: ' + error.message); return; }
    showSuccess(rascunho.id ? 'Período de férias atualizado.' : 'Período de férias criado.');
    setRascunho(null);
    carregar();
  };

  const apagar = async (id: string) => {
    const { error } = await supabase.from('periodos_ferias').delete().eq('id', id);
    setAApagar(null);
    if (error) { showError('Erro ao apagar o período: ' + error.message); return; }
    showSuccess('Período de férias apagado.');
    carregar();
  };

  // Aviso (não bloqueio) de sobreposição — inclui o rascunho em edição.
  const comRascunho = rascunho && !validarPeriodo(rascunho)
    ? [...periodos.filter((p) => p.id !== rascunho.id), { id: rascunho.id ?? 'novo', nome: rascunho.nome.trim(), inicio: rascunho.inicio, fim: rascunho.fim }]
    : periodos;
  const sobrepostos = periodosSobrepostos(comRascunho);

  return (
    <section data-testid="ferias-config" className="bg-surface border border-border/60 p-6 md:p-8 rounded-2xl shadow-sm backdrop-blur-sm">
      <div className="flex items-center gap-3 mb-6">
        <div className="p-3 bg-accent-soft rounded-2xl text-accent"><CalendarDays size={24} /></div>
        <h3 className="text-primary font-bold text-base">Férias</h3>
      </div>

      <form onSubmit={guardarPrecos} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label htmlFor="ferias-preco-dia" className="text-[10px] font-black text-muted uppercase ml-1">Férias: preço por dia (€)</label>
            <input id="ferias-preco-dia" type="number" min={0} max={10000} step="0.01" value={precoDia} onChange={(e) => setPrecoDia(e.target.value)}
              placeholder="Sem férias cobradas" className="w-full bg-page/50 border border-border p-3 rounded-2xl font-bold text-sm focus:border-accent outline-none transition-all" />
          </div>
          <div className="space-y-1">
            <label htmlFor="ferias-preco-semana" className="text-[10px] font-black text-muted uppercase ml-1">Férias: máximo por semana (€)</label>
            <input id="ferias-preco-semana" type="number" min={0} max={10000} step="0.01" value={precoSemana} onChange={(e) => setPrecoSemana(e.target.value)}
              placeholder="Sem máximo" className="w-full bg-page/50 border border-border p-3 rounded-2xl font-bold text-sm focus:border-accent outline-none transition-all" />
          </div>
        </div>
        <p className="text-[10px] text-muted">Nas férias, a mensalidade mantém-se e os dias do horário do aluno não custam mais. Cada dia extra, fora do horário, conta o preço por dia, até ao máximo por semana.</p>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={salvando} data-testid="ferias-guardar-precos"
            className="shrink-0 min-h-11 px-5 rounded-xl font-black text-xs flex items-center justify-center gap-2 transition-all active:scale-95 bg-accent text-on-accent">
            {salvando ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />} Guardar
          </button>
          {erroPrecos && <p role="alert" data-testid="ferias-erro-precos" className="text-danger text-[11px] font-bold">{erroPrecos}</p>}
        </div>
      </form>

      <div className="border-t border-border mt-6 pt-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[10px] font-black uppercase tracking-widest text-muted">Períodos de férias</p>
          <button type="button" data-testid="ferias-periodo-novo" onClick={() => { setErroPeriodo(null); setRascunho({ ...VAZIO }); }}
            className="min-h-11 px-4 rounded-xl border border-border text-secondary hover:text-primary font-black uppercase tracking-widest text-[10px] flex items-center gap-1.5">
            <Plus size={12} /> Novo período
          </button>
        </div>

        {periodos.length === 0 && !rascunho && <p className="text-[11px] text-muted italic">Sem períodos de férias.</p>}

        <ul className="space-y-2">
          {periodos.map((p) => (
            <li key={p.id} data-testid="ferias-periodo" className="bg-page/50 border border-border rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-black text-sm text-primary truncate">{p.nome}</p>
                <p className="text-[11px] text-muted font-mono">{dataPt(p.inicio)} – {dataPt(p.fim)} · {textoDias(diasDoPeriodo(p.inicio, p.fim))}</p>
              </div>
              {aApagar === p.id ? (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-danger">Apagar este período?</span>
                  <button type="button" data-testid="ferias-periodo-apagar-confirmar" onClick={() => apagar(p.id)} className="min-h-11 px-4 rounded-xl bg-danger text-on-danger font-black text-xs">Apagar</button>
                  <button type="button" onClick={() => setAApagar(null)} className="min-h-11 px-4 rounded-xl border border-border text-secondary font-bold text-xs">Cancelar</button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button type="button" data-testid="ferias-periodo-editar" aria-label={`Editar ${p.nome}`} onClick={() => { setErroPeriodo(null); setRascunho({ id: p.id, nome: p.nome, inicio: p.inicio, fim: p.fim }); }}
                    className="min-h-11 min-w-11 flex items-center justify-center rounded-xl border border-border text-secondary hover:text-primary"><Pencil size={14} /></button>
                  <button type="button" data-testid="ferias-periodo-apagar" aria-label={`Apagar ${p.nome}`} onClick={() => setAApagar(p.id)}
                    className="min-h-11 min-w-11 flex items-center justify-center rounded-xl border border-border text-secondary hover:text-danger"><Trash2 size={14} /></button>
                </div>
              )}
            </li>
          ))}
        </ul>

        {rascunho && (
          <div data-testid="ferias-periodo-form" className="bg-page/50 border border-border rounded-2xl p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="ferias-nome" className="text-[10px] font-black text-muted uppercase ml-1">Nome</label>
                <input id="ferias-nome" type="text" maxLength={80} value={rascunho.nome} onChange={(e) => setRascunho({ ...rascunho, nome: e.target.value })} placeholder="ex: Natal"
                  className="w-full bg-surface border border-border p-3 rounded-2xl font-bold text-sm focus:border-accent outline-none" />
              </div>
              <div className="space-y-1">
                <label htmlFor="ferias-inicio" className="text-[10px] font-black text-muted uppercase ml-1">Início</label>
                <input id="ferias-inicio" type="date" value={rascunho.inicio} onChange={(e) => setRascunho({ ...rascunho, inicio: e.target.value })}
                  className="w-full bg-surface border border-border p-3 rounded-2xl font-bold text-sm focus:border-accent outline-none" />
              </div>
              <div className="space-y-1">
                <label htmlFor="ferias-fim" className="text-[10px] font-black text-muted uppercase ml-1">Fim</label>
                <input id="ferias-fim" type="date" value={rascunho.fim} onChange={(e) => setRascunho({ ...rascunho, fim: e.target.value })}
                  className="w-full bg-surface border border-border p-3 rounded-2xl font-bold text-sm focus:border-accent outline-none" />
              </div>
            </div>
            {erroPeriodo && <p role="alert" data-testid="ferias-erro-periodo" className="text-danger text-[11px] font-bold">{erroPeriodo}</p>}
            <div className="flex gap-3">
              <button type="button" data-testid="ferias-periodo-guardar" onClick={guardarPeriodo} disabled={aGuardar}
                className="min-h-11 px-5 rounded-xl bg-accent text-on-accent font-black text-xs flex items-center gap-2 disabled:opacity-50">
                {aGuardar ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />} Guardar período
              </button>
              <button type="button" onClick={() => setRascunho(null)} className="min-h-11 px-5 rounded-xl border border-border text-secondary font-bold text-xs">Cancelar</button>
            </div>
          </div>
        )}

        {sobrepostos.length > 0 && (
          <div role="status" data-testid="ferias-sobreposicao" className="flex items-start gap-2 text-[11px] font-bold text-warning bg-warning-bg border border-warning/30 rounded-xl px-3 py-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span>Sobreposição: {sobrepostos.map(([a, b]) => `«${a.nome}» e «${b.nome}»`).join('; ')}. Confirma as datas.</span>
          </div>
        )}
      </div>
    </section>
  );
}
