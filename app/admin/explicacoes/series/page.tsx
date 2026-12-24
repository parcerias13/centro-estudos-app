'use client';

import { FILTRO_STAFF_AULAS } from '@/lib/staffAulas';
import { pl } from '@/lib/plural';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { getHojeLisboa } from '@/lib/dataLisboa';
import {
  ArrowLeft, X, Plus, Loader2, ShieldAlert, Pause, CalendarX2, Trash2,
  CheckCheck, XCircle, ChevronDown, ChevronUp,
} from 'lucide-react';
import {
  DIA_SEMANA_LABEL, formatarDataCurta, formatarDataHoraCurta, nomesEAlunosDaSerie,
  FormularioSerie,
} from '../_shared/fixasShared';
import CampoData from '@/lib/CampoData';
import { useConfirmar } from '@/lib/ConfirmDialog';

export default function SeriesExplicacoesPage() {
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const { toast, showError, showSuccess } = useStatusToast();

  const [loadingPagina, setLoadingPagina] = useState(true);
  const [role, setRole] = useState<string | null>(null);
  const [centroId, setCentroId] = useState<string | null>(null);

  const [professores, setProfessores] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [alunosAtivos, setAlunosAtivos] = useState<any[]>([]);

  const [series, setSeries] = useState<any[]>([]);
  const [loadingSeries, setLoadingSeries] = useState(true);

  const [mostrarNovaSerie, setMostrarNovaSerie] = useState(false);
  const [recusadasAbertas, setRecusadasAbertas] = useState(false);
  const [processandoValidacaoId, setProcessandoValidacaoId] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setRole(user?.app_metadata?.role?.toLowerCase() ?? null);
      setCentroId(user?.app_metadata?.centro_id ?? null);
      setLoadingPagina(false);
    });
  }, []);

  const carregarSeries = useCallback(async (centro_id: string) => {
    setLoadingSeries(true);
    try {
      const { data, error } = await supabase
        .from('series_explicacoes')
        .select('*, staff!professor_id(name), subjects(name), series_explicacoes_alunos(aluno_id, alunos(nome, ano_escolar)), series_explicacoes_pausas(id, de, ate)')
        .eq('centro_id', centro_id)
        .order('dia_semana', { ascending: true })
        .order('hora_inicio', { ascending: true });
      if (error) {
        showError('Não foi possível carregar as explicações fixas: ' + error.message);
        return;
      }
      setSeries(data || []);
    } finally {
      setLoadingSeries(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showError]);

  useEffect(() => {
    if (!centroId || role !== 'admin') return;
    (async () => {
      const [{ data: profData }, { data: subData }, { data: alunosData }] = await Promise.all([
        supabase.from('staff').select('id, name').or(FILTRO_STAFF_AULAS).order('name'),
        supabase.from('subjects').select('id, name, centro_id, anos_aplicaveis').eq('centro_id', centroId).order('name'),
        supabase.from('alunos').select('id, nome, ano_escolar, sala_estudo, faz_explicacoes').eq('ativo', true).order('nome'),
      ]);
      setProfessores(profData || []);
      setSubjects(subData || []);
      setAlunosAtivos(alunosData || []);
      carregarSeries(centroId);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centroId, role]);

  const nomeProfessor = (professorId: string) => professores.find((p) => p.id === professorId)?.name
    || series.find((s) => s.professor_id === professorId)?.staff?.name
    || '—';

  // A mesma lista `series` (carregarSeries, sem filtro de estado) dividida
  // em três — nunca três pedidos separados, para as contagens nunca
  // divergirem entre si.
  const porValidar = series.filter((s) => s.estado_validacao === 'por_validar');
  const validadas = series.filter((s) => s.estado_validacao !== 'por_validar' && s.estado_validacao !== 'recusada');
  const recusadas = series.filter((s) => s.estado_validacao === 'recusada');

  const handleValidar = async (serieId: string) => {
    setProcessandoValidacaoId(serieId);
    try {
      const { error } = await supabase.rpc('validar_serie', { p_serie: serieId });
      if (error) { showError(error.message); return; }
      showSuccess('Explicação fixa validada.');
      if (centroId) carregarSeries(centroId);
    } finally {
      setProcessandoValidacaoId(null);
    }
  };

  const handleRecusar = async (serieId: string) => {
    if (!await confirmar({ titulo: 'Recusar explicação fixa', mensagem: 'Recusar remove as sessões futuras ainda não dadas desta explicação fixa.', confirmarTexto: 'Recusar', perigo: true })) return;
    setProcessandoValidacaoId(serieId);
    try {
      const { data, error } = await supabase.rpc('recusar_serie', { p_serie: serieId });
      if (error) { showError(error.message); return; }
      showSuccess(`Explicação fixa recusada.${typeof data === 'number' ? ` ${data} ${pl(data, 'sessão futura removida', 'sessões futuras removidas')}.` : ''}`);
      if (centroId) carregarSeries(centroId);
    } finally {
      setProcessandoValidacaoId(null);
    }
  };

  if (loadingPagina) {
    return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>;
  }

  if (role !== 'admin') {
    return (
      <div className="min-h-screen bg-page flex flex-col items-center justify-center p-8 text-center">
        <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Acesso restrito</h1>
        <p className="text-secondary text-sm mt-2">Esta área é só para a direção. <Link href="/admin/explicacoes" className="text-accent font-medium underline underline-offset-2">Voltar às explicações</Link></p>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-page text-primary p-5 md:px-12 md:py-10 max-w-5xl mx-auto font-sans">
      <header className="mb-8">
        <Link href="/admin/explicacoes" className="inline-flex items-center gap-1.5 min-h-11 text-sm text-secondary hover:text-primary transition-colors duration-150">
          <ArrowLeft size={16} aria-hidden="true" /> Explicações
        </Link>
        <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Fixas</h1>
        <p className="text-secondary text-sm mt-1.5">
          {loadingSeries ? 'A carregar as explicações fixas' : `${validadas.length} ${validadas.length === 1 ? 'ativa' : 'ativas'} · ${porValidar.length} por validar`}
        </p>
      </header>

      {!loadingSeries && porValidar.length > 0 && (
        <section className="bg-warning-bg border border-warning/20 rounded-[10px] mb-8">
          <h2 className="text-warning font-serif font-semibold text-[18px] px-4 md:px-6 pt-4 pb-2 flex items-center gap-2">
            <ShieldAlert size={18} aria-hidden="true" /> Por validar · {porValidar.length}
          </h2>
          <ul className="divide-y divide-warning/15">
            {porValidar.map((serie) => {
              const { nAlunos, nomesAlunos } = nomesEAlunosDaSerie(serie);
              const processando = processandoValidacaoId === serie.id;
              return (
                <li key={serie.id} data-serie-porvalidar={serie.id} className="px-4 md:px-6 py-4 flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <ResumoSerie serie={serie} nomeProfessor={nomeProfessor(serie.professor_id)} nAlunos={nAlunos} nomesAlunos={nomesAlunos} />
                    <p className="text-[13px] text-secondary mt-1">Criada {formatarDataHoraCurta(serie.created_at)}</p>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleValidar(serie.id)}
                      disabled={processando}
                      className="min-h-11 flex items-center gap-2 bg-accent hover:bg-accent-hover text-on-accent px-4 rounded-lg text-sm font-medium transition-colors duration-150 disabled:opacity-50"
                    >
                      {processando ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <CheckCheck size={16} aria-hidden="true" />} Validar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRecusar(serie.id)}
                      disabled={processando}
                      className="min-h-11 flex items-center gap-2 bg-surface border border-field-border text-danger px-4 rounded-lg text-sm font-medium transition-colors duration-150 disabled:opacity-50"
                    >
                      {processando ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <XCircle size={16} aria-hidden="true" />} Recusar
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="bg-surface border border-border rounded-[10px] p-5 md:p-6 mb-8">
        <div className="flex items-center justify-between gap-3 mb-2">
          <h2 className="font-serif font-semibold text-[18px]">Nova explicação fixa</h2>
          <button
            type="button"
            aria-label="Nova explicação fixa"
            aria-expanded={mostrarNovaSerie}
            onClick={() => setMostrarNovaSerie((v) => !v)}
            className={`min-h-11 min-w-11 px-3 flex items-center justify-center gap-2 rounded-lg border text-sm font-medium transition-colors duration-150 ${mostrarNovaSerie ? 'bg-raised text-primary border-field-border' : 'bg-accent text-on-accent border-accent hover:bg-accent-hover'}`}
          >
            {mostrarNovaSerie ? <X size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
          </button>
        </div>

        {mostrarNovaSerie && (
          <FormularioSerie
            modo="admin"
            professores={professores}
            subjects={subjects}
            alunosAtivos={alunosAtivos}
            showError={showError}
            onCreated={() => {
              setMostrarNovaSerie(false);
              showSuccess('Explicação fixa criada.');
              if (centroId) carregarSeries(centroId);
            }}
            onCancel={() => setMostrarNovaSerie(false)}
          />
        )}
      </section>

      {loadingSeries ? (
        <div className="flex justify-center py-16"><Loader2 className="animate-spin text-accent" size={28} aria-label="A carregar" /></div>
      ) : validadas.length === 0 ? (
        <div className="text-center py-14 px-6 bg-surface border border-border rounded-[10px]">
          <p className="text-secondary text-sm">Ainda não há explicações fixas. Cria a primeira em «Nova explicação fixa», acima.</p>
        </div>
      ) : (
        <section>
          <h2 className="font-serif font-semibold text-[21px] mb-3">Explicações fixas ativas</h2>
          <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
          {validadas.map((serie) => (
            <CartaoSerie
              key={serie.id}
              serie={serie}
              nomeProfessor={nomeProfessor(serie.professor_id)}
              showError={showError}
              showSuccess={showSuccess}
              onAtualizado={() => { if (centroId) carregarSeries(centroId); }}
            />
          ))}
          </ul>
        </section>
      )}

      {!loadingSeries && recusadas.length > 0 && (
        <section className="mt-8 bg-surface border border-border rounded-[10px] overflow-hidden">
          <button
            type="button"
            aria-expanded={recusadasAbertas}
            onClick={() => setRecusadasAbertas((v) => !v)}
            className="w-full min-h-11 flex items-center justify-between gap-2 px-4 md:px-6 py-3 text-secondary"
          >
            <span className="font-medium text-sm">Recusadas · {recusadas.length}</span>
            {recusadasAbertas ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}
          </button>
          {recusadasAbertas && (
            <ul className="divide-y divide-divider border-t border-divider">
              {recusadas.map((serie) => {
                const { nAlunos, nomesAlunos } = nomesEAlunosDaSerie(serie);
                return (
                  <li key={serie.id} className="px-4 md:px-6 py-4">
                    <ResumoSerie serie={serie} nomeProfessor={nomeProfessor(serie.professor_id)} nAlunos={nAlunos} nomesAlunos={nomesAlunos} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      {dialogoConfirmar}

      <StatusToast toast={toast} />
    </main>
  );
}

function ResumoSerie({ serie, nomeProfessor, nAlunos, nomesAlunos }: { serie: any; nomeProfessor: string; nAlunos: number; nomesAlunos: string }) {
  return (
    <>
      <p className="font-semibold text-[15px] text-primary break-words">{nomeProfessor}</p>
      <p className="text-sm text-secondary mt-0.5 break-words">
        {serie.subjects?.name || 'Sem disciplina'} · {DIA_SEMANA_LABEL[serie.dia_semana] || '—'} · {serie.hora_inicio?.slice(0, 5)} · {Number(serie.duracao_horas)} h
      </p>
      <p className="text-sm text-secondary mt-0.5 break-words">{nomesAlunos || `${nAlunos} ${pl(nAlunos, 'aluno', 'alunos')}`}</p>
      <p className="text-[13px] text-secondary mt-1 tabular-nums">
        {formatarDataCurta(serie.data_inicio)} → {serie.data_fim ? formatarDataCurta(serie.data_fim) : 'sem fim'}
      </p>
    </>
  );
}

function CartaoSerie({ serie, nomeProfessor, showError, showSuccess, onAtualizado }: any) {
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [modoAberto, setModoAberto] = useState<'pausar' | 'terminar' | null>(null);
  const [pausarDe, setPausarDe] = useState('');
  const [pausarAte, setPausarAte] = useState('');
  const [contagemPausa, setContagemPausa] = useState<number | null>(null);
  const [calculandoContagem, setCalculandoContagem] = useState(false);
  const [terminarData, setTerminarData] = useState(() => getHojeLisboa());
  const [processando, setProcessando] = useState(false);

  const { nAlunos, nomesAlunos } = nomesEAlunosDaSerie(serie);

  // N (sessões ativas e não dadas da série no intervalo) recalcula sempre
  // que o intervalo muda — nunca mostra o aviso de pausa com um número de
  // uma seleção anterior.
  useEffect(() => {
    if (modoAberto !== 'pausar' || !pausarDe || !pausarAte) {
      setContagemPausa(null);
      return;
    }
    let ativo = true;
    setCalculandoContagem(true);
    (async () => {
      const { count, error } = await supabase
        .from('explicacoes')
        .select('id', { count: 'exact', head: true })
        .eq('serie_id', serie.id)
        .eq('estado', 'ativa')
        .eq('dado', false)
        .gte('data', pausarDe)
        .lte('data', pausarAte);
      if (!ativo) return;
      if (error) { showError('Erro ao calcular as sessões afetadas: ' + error.message); }
      else setContagemPausa(count ?? 0);
      setCalculandoContagem(false);
    })();
    return () => { ativo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modoAberto, pausarDe, pausarAte, serie.id]);

  const abrirModo = (modo: 'pausar' | 'terminar') => {
    setPausarDe('');
    setPausarAte('');
    setContagemPausa(null);
    setTerminarData(getHojeLisboa());
    setModoAberto(modo);
  };

  const handlePausar = async () => {
    if (!pausarDe || !pausarAte) return showError('Escolhe o intervalo da pausa.');
    if (!await confirmar({ titulo: 'Pausar explicação fixa', mensagem: `Isto vai cancelar ${contagemPausa ?? 0} ${pl(contagemPausa ?? 0, 'sessão', 'sessões')} e avisar ${nAlunos} ${pl(nAlunos, 'família', 'famílias')}, com uma só mensagem por aluno. Continuar?`, confirmarTexto: 'Pausar', perigo: true })) return;
    setProcessando(true);
    try {
      const { error } = await supabase.rpc('pausar_serie', { p_serie: serie.id, p_de: pausarDe, p_ate: pausarAte });
      if (error) { showError(error.message); return; }
      showSuccess('Explicação fixa pausada.');
      setModoAberto(null);
      onAtualizado();
    } finally {
      setProcessando(false);
    }
  };

  const handleTerminar = async () => {
    if (!terminarData) return showError('Escolhe a data.');
    if (!await confirmar({ titulo: 'Terminar explicação fixa', mensagem: 'Apaga as sessões futuras ainda não dadas a partir dessa data. Continuar?', confirmarTexto: 'Terminar', perigo: true })) return;
    setProcessando(true);
    try {
      const { error } = await supabase.rpc('terminar_serie_a_partir_de', { p_serie: serie.id, p_data: terminarData });
      if (error) { showError(error.message); return; }
      showSuccess('Explicação fixa terminada a partir dessa data.');
      setModoAberto(null);
      onAtualizado();
    } finally {
      setProcessando(false);
    }
  };

  return (
    <li data-serie-cartao={serie.id} className="px-4 md:px-6 py-4 space-y-3">
      {dialogoConfirmar}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <ResumoSerie serie={serie} nomeProfessor={nomeProfessor} nAlunos={nAlunos} nomesAlunos={nomesAlunos} />
        </div>
        {modoAberto === null && (
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              onClick={() => abrirModo('pausar')}
              className="min-h-11 flex items-center gap-2 bg-surface border border-field-border text-primary px-4 rounded-lg text-sm font-medium hover:bg-raised transition-colors duration-150"
            >
              <Pause size={16} aria-hidden="true" /> Pausar…
            </button>
            <button
              type="button"
              onClick={() => abrirModo('terminar')}
              className="min-h-11 flex items-center gap-2 bg-surface border border-field-border text-danger px-4 rounded-lg text-sm font-medium hover:bg-raised transition-colors duration-150"
            >
              <CalendarX2 size={16} aria-hidden="true" /> Terminar a partir de…
            </button>
          </div>
        )}
      </div>

      {serie.series_explicacoes_pausas?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {serie.series_explicacoes_pausas.map((p: any) => (
            <span key={p.id} className="text-xs font-medium text-secondary bg-raised rounded-md px-2.5 py-1">
              Pausa: {formatarDataCurta(p.de)} a {formatarDataCurta(p.ate)}
            </span>
          ))}
        </div>
      )}

      {modoAberto === 'pausar' && (
        <div className="border-t border-divider pt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-secondary mb-1.5">De</label>
              <CampoData
                aria-label="Pausar de"
                value={pausarDe}
                onChange={(e) => setPausarDe(e.target.value)}
                className="w-full min-h-11 bg-surface border border-field-border text-primary px-3 rounded-lg text-[15px] transition-colors duration-150"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-secondary mb-1.5">Até</label>
              <CampoData
                aria-label="Pausar até"
                value={pausarAte}
                onChange={(e) => setPausarAte(e.target.value)}
                className="w-full min-h-11 bg-surface border border-field-border text-primary px-3 rounded-lg text-[15px] transition-colors duration-150"
              />
            </div>
          </div>
          {pausarDe && pausarAte && (
            <p className="text-[13px] text-warning">
              {calculandoContagem ? 'A calcular…' : `Isto vai cancelar ${contagemPausa ?? 0} ${pl(contagemPausa ?? 0, 'sessão', 'sessões')} e avisar ${nAlunos} ${pl(nAlunos, 'família', 'famílias')}, com uma só mensagem por aluno.`}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={() => setModoAberto(null)} disabled={processando} className="min-h-11 px-4 bg-surface border border-field-border hover:bg-raised rounded-lg font-medium text-sm transition-colors duration-150 disabled:opacity-50">
              Cancelar
            </button>
            <button
              type="button"
              onClick={handlePausar}
              disabled={processando || calculandoContagem}
              className="flex-1 min-h-11 bg-warning hover:bg-warning-hover text-on-warning rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
            >
              {processando ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />} Confirmar pausa
            </button>
          </div>
        </div>
      )}

      {modoAberto === 'terminar' && (
        <div className="border-t border-divider pt-4 space-y-3">
          <div>
            <label className="block text-sm font-medium text-secondary mb-1.5">Terminar a partir de</label>
            <CampoData
              aria-label="Terminar a partir de"
              value={terminarData}
              onChange={(e) => setTerminarData(e.target.value)}
              className="w-full min-h-11 bg-surface border border-field-border text-primary px-3 rounded-lg text-[15px] transition-colors duration-150"
            />
          </div>
          <p className="text-[13px] text-danger">Apaga as sessões futuras ainda não dadas a partir dessa data.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setModoAberto(null)} disabled={processando} className="min-h-11 px-4 bg-surface border border-field-border hover:bg-raised rounded-lg font-medium text-sm transition-colors duration-150 disabled:opacity-50">
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleTerminar}
              disabled={processando}
              className="flex-1 min-h-11 bg-danger hover:bg-danger-hover text-on-danger rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
            >
              {processando ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Trash2 size={16} aria-hidden="true" />} Confirmar
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
