'use client';

import { useSouProfessor } from '@/lib/useSouProfessor';
import { pl } from '@/lib/plural';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { getHojeLisboa } from '@/lib/dataLisboa';
import {
  ArrowLeft, X, Plus, Loader2, ShieldAlert, CalendarX2, XCircle, Trash2,
} from 'lucide-react';
import {
  DIA_SEMANA_LABEL, formatarDataCurta, nomesEAlunosDaSerie,
  FormularioSerie, SeloEstadoSerie,
} from '../_shared/fixasShared';
import CampoData from '@/lib/CampoData';
import { useConfirmar } from '@/lib/ConfirmDialog';

export default function MinhasFixasPage() {
  const { toast, showError, showSuccess } = useStatusToast();

  const [loadingPagina, setLoadingPagina] = useState(true);
  const { carregado: estadoCarregado, souProfessor } = useSouProfessor();
  const [role, setRole] = useState<string | null>(null);
  const [centroId, setCentroId] = useState<string | null>(null);
  const [professorId, setProfessorId] = useState<string | null>(null);

  const [subjects, setSubjects] = useState<any[]>([]);
  const [alunosAtivos, setAlunosAtivos] = useState<any[]>([]);

  const [series, setSeries] = useState<any[]>([]);
  const [loadingSeries, setLoadingSeries] = useState(true);

  const [mostrarNovaSerie, setMostrarNovaSerie] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setRole(user?.app_metadata?.role?.toLowerCase() ?? null);
      setCentroId(user?.app_metadata?.centro_id ?? null);
      setProfessorId(user?.id ?? null);
      setLoadingPagina(false);
    });
  }, []);

  const carregarSeries = useCallback(async (professor_id: string) => {
    setLoadingSeries(true);
    try {
      const { data, error } = await supabase
        .from('series_explicacoes')
        .select('*, subjects(name), series_explicacoes_alunos(aluno_id, alunos(nome, ano_escolar)), series_explicacoes_pausas(id, de, ate)')
        .eq('professor_id', professor_id)
        .order('dia_semana', { ascending: true })
        .order('hora_inicio', { ascending: true });
      if (error) {
        showError('Não foi possível carregar as tuas explicações fixas: ' + error.message);
        return;
      }
      setSeries(data || []);
    } finally {
      setLoadingSeries(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showError]);

  useEffect(() => {
    if (!centroId || !professorId || !souProfessor) return;
    (async () => {
      const [{ data: subData }, { data: alunosData }] = await Promise.all([
        supabase.from('subjects').select('id, name, centro_id, anos_aplicaveis').eq('centro_id', centroId).order('name'),
        supabase.from('alunos').select('id, nome, ano_escolar, sala_estudo, faz_explicacoes').eq('ativo', true).order('nome'),
      ]);
      setSubjects(subData || []);
      setAlunosAtivos(alunosData || []);
      carregarSeries(professorId);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centroId, professorId, souProfessor]);

  if (loadingPagina || !estadoCarregado) {
    return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>;
  }

  if (!souProfessor) {
    return (
      <div className="min-h-screen bg-page flex flex-col items-center justify-center p-8 text-center">
        <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Acesso restrito</h1>
        <p className="text-secondary text-sm mt-2">Esta área é só para professores. <Link href="/admin/explicacoes" className="text-accent font-medium underline underline-offset-2">Voltar às explicações</Link></p>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-page text-primary p-5 md:px-12 md:py-10 max-w-5xl mx-auto font-sans">
      <header className="mb-8">
        <Link href="/admin/explicacoes" className="inline-flex items-center gap-1.5 min-h-11 text-sm text-secondary hover:text-primary transition-colors duration-150">
          <ArrowLeft size={16} aria-hidden="true" /> Explicações
        </Link>
        <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">As minhas fixas</h1>
        <p className="text-secondary text-sm mt-1.5">
          {loadingSeries ? 'A carregar as tuas explicações fixas' : `${series.length} ${series.length === 1 ? 'explicação fixa' : 'explicações fixas'} · ${series.filter((x) => (x.estado_validacao ?? 'validada') === 'por_validar').length} por validar`}
        </p>
      </header>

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

        {mostrarNovaSerie && professorId && (
          <FormularioSerie
            modo="professor"
            professorFixo={professorId}
            subjects={subjects}
            alunosAtivos={alunosAtivos}
            showError={showError}
            onCreated={() => {
              setMostrarNovaSerie(false);
              showSuccess(role === 'admin' ? 'Criada e validada. As sessões já estão na tua agenda.' : 'Criada. Fica por validar pela direção; as sessões já estão na tua agenda.');
              carregarSeries(professorId);
            }}
            onCancel={() => setMostrarNovaSerie(false)}
          />
        )}
      </section>

      {loadingSeries ? (
        <div className="flex justify-center py-16"><Loader2 className="animate-spin text-accent" size={28} aria-label="A carregar" /></div>
      ) : series.length === 0 ? (
        <div className="text-center py-14 px-6 bg-surface border border-border rounded-[10px]">
          <p className="text-secondary text-sm">Ainda não tens explicações fixas. Cria a primeira em «Nova explicação fixa», acima.</p>
        </div>
      ) : (
        <section>
          <h2 className="font-serif font-semibold text-[21px] mb-3">As minhas explicações fixas</h2>
          <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
          {series.map((serie) => (
            <CartaoFixaProfessor
              key={serie.id}
              serie={serie}
              showError={showError}
              showSuccess={showSuccess}
              onAtualizado={() => { if (professorId) carregarSeries(professorId); }}
            />
          ))}
          </ul>
        </section>
      )}

      <StatusToast toast={toast} />
    </main>
  );
}

function CartaoFixaProfessor({ serie, showError, showSuccess, onAtualizado }: any) {
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [modoAberto, setModoAberto] = useState<'terminar' | null>(null);
  const [terminarData, setTerminarData] = useState(() => getHojeLisboa());
  const [processando, setProcessando] = useState(false);

  const { nAlunos, nomesAlunos } = nomesEAlunosDaSerie(serie);
  const estado = serie.estado_validacao ?? 'validada';
  const porValidar = estado === 'por_validar';

  const abrirTerminar = () => {
    setTerminarData(getHojeLisboa());
    setModoAberto('terminar');
  };

  const handleRetirar = async () => {
    if (!await confirmar({ titulo: 'Retirar explicação fixa', mensagem: 'Retirar remove as sessões futuras ainda não dadas.', confirmarTexto: 'Retirar', perigo: true })) return;
    setProcessando(true);
    try {
      const { data, error } = await supabase.rpc('recusar_serie', { p_serie: serie.id });
      if (error) { showError(error.message); return; }
      showSuccess(`Explicação fixa retirada.${typeof data === 'number' ? ` ${data} ${pl(data, 'sessão futura removida', 'sessões futuras removidas')}.` : ''}`);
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
    <li data-serie-fixa-professor={serie.id} className="px-4 md:px-6 py-4 space-y-3">
      {dialogoConfirmar}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-primary break-words">
            {serie.subjects?.name || 'Sem disciplina'} · {DIA_SEMANA_LABEL[serie.dia_semana] || '—'} · {serie.hora_inicio?.slice(0, 5)} · {Number(serie.duracao_horas)} h
          </p>
          <p className="text-sm text-secondary mt-0.5 break-words">{nomesAlunos || `${nAlunos} ${pl(nAlunos, 'aluno', 'alunos')}`}</p>
          <p className="text-[13px] text-secondary mt-1 tabular-nums">
            {formatarDataCurta(serie.data_inicio)} → {serie.data_fim ? formatarDataCurta(serie.data_fim) : 'sem fim'}
          </p>
        </div>
        <SeloEstadoSerie estado={estado} />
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

      {estado === 'validada' && (
        <p className="text-[13px] text-secondary">Já tratada pela direção. Para alterar, fala com a direção.</p>
      )}

      {porValidar && modoAberto === null && (
        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={handleRetirar}
            disabled={processando}
            className="min-h-11 flex items-center gap-2 bg-surface border border-field-border text-danger px-4 rounded-lg text-sm font-medium hover:bg-raised transition-colors duration-150 disabled:opacity-50"
          >
            {processando ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <XCircle size={16} aria-hidden="true" />} Retirar
          </button>
          <button
            type="button"
            onClick={abrirTerminar}
            disabled={processando}
            className="min-h-11 flex items-center gap-2 bg-surface border border-field-border text-primary px-4 rounded-lg text-sm font-medium hover:bg-raised transition-colors duration-150 disabled:opacity-50"
          >
            <CalendarX2 size={16} aria-hidden="true" /> Terminar a partir de…
          </button>
        </div>
      )}

      {porValidar && modoAberto === 'terminar' && (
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
