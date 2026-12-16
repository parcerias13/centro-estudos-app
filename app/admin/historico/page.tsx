'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { Search, Loader2 } from 'lucide-react';
import CampoData from '@/lib/CampoData';

export default function HistoryPage() {
  const { toast, showError } = useStatusToast();
  const [entries, setEntries] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  
  // Filtros
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]); 
  const [search, setSearch] = useState('');

  const fetchHistory = async () => {
    setLoading(true);
    
    let query = supabase
      .from('diario_bordo')
      .select('*, alunos!aluno_id(nome)')
      .order('entrada', { ascending: false });

    // --- LÓGICA DE AUDITORIA (60 DIAS) ---
    // Se houver texto na pesquisa, ignoramos o filtro de um dia único e recuamos 2 meses.
    const isSearching = search.trim().length > 0;

    if (isSearching) {
      const limiteAuditoria = new Date();
      limiteAuditoria.setDate(limiteAuditoria.getDate() - 60); 
      query = query.gte('entrada', limiteAuditoria.toISOString());
    } else if (date) {
      const start = new Date(date);
      start.setHours(0, 0, 0, 0);
      const end = new Date(date);
      end.setHours(23, 59, 59, 999);
      query = query.gte('entrada', start.toISOString()).lte('entrada', end.toISOString());
    }

    const { data, error } = await query;

    if (error) {
       console.error("Erro ao puxar histórico:", error);
       showError('Erro ao carregar o histórico: ' + error.message);
    }

    if (data) {
      // Filtro de Pesquisa (As you type)
      const filtered = data.filter((e: any) => {
        const alunoNome = Array.isArray(e.alunos) ? e.alunos[0]?.nome : e.alunos?.nome;
        return (
          (alunoNome || '').toLowerCase().includes(search.toLowerCase()) ||
          (e.subject_name || '').toLowerCase().includes(search.toLowerCase())
        );
      });
      setEntries(filtered);
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchHistory();
  }, [date, search]);

  const calculateDuration = (start: string, end: string | null) => {
    if (!end) return 'A decorrer';
    const startTime = new Date(start).getTime();
    const endTime = new Date(end).getTime();
    const diffMs = endTime - startTime;
    
    const hours = Math.floor(diffMs / (1000 * 60 * 60));
    const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    
    if (hours === 0 && minutes === 0) return '< 1m';
    return `${hours}h ${minutes}m`;
  };

  const formatTime = (isoString: string | null) => {
    if (!isoString) return '--:--';
    return new Date(isoString).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
  };

  const pesquisa = search.trim().length > 0;
  const nomeDe = (entry: any) => (Array.isArray(entry.alunos) ? entry.alunos[0]?.nome : entry.alunos?.nome) || 'Desconhecido';
  const colunas = 'md:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_80px_80px_90px_130px]';
  const classeCampo = 'min-h-11 bg-surface border border-field-border text-primary px-3 rounded-lg text-[15px] w-full transition-colors duration-150 placeholder:text-secondary';

  return (
    <main className="min-h-screen bg-page text-primary p-5 md:px-12 md:py-10 max-w-7xl mx-auto font-sans">

      <header className="mb-8 flex flex-col lg:flex-row justify-between items-start lg:items-end gap-5">
        <div>
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Histórico</h1>
          <p className="text-secondary text-sm mt-1.5">
            {loading ? 'A carregar o registo de assiduidade' : `${entries.length} ${entries.length === 1 ? 'sessão' : 'sessões'} · ${pesquisa ? 'auditoria dos últimos 60 dias' : 'registo do dia'}`}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 w-full lg:w-auto">
          <div>
            <label htmlFor="historico-data" className="block text-sm font-medium text-secondary mb-1.5">Dia</label>
            <CampoData
              id="historico-data"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              disabled={pesquisa}
              className={`${classeCampo} cursor-pointer ${pesquisa ? 'opacity-40' : ''}`}
            />
          </div>

          <div className="sm:w-72">
            <label htmlFor="historico-pesquisa" className="block text-sm font-medium text-secondary mb-1.5">Pesquisar</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary" size={18} aria-hidden="true" />
              <input
                id="historico-pesquisa"
                type="text"
                placeholder="Aluno ou disciplina (auditoria)"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`${classeCampo} pl-10`}
              />
            </div>
          </div>
        </div>
      </header>

      <div className="bg-surface border border-border rounded-[10px] relative min-h-40">
        {loading && (
          <div className="absolute inset-0 bg-surface/80 flex items-center justify-center z-10 rounded-[10px]">
            <Loader2 className="animate-spin text-accent" size={28} aria-label="A carregar" />
          </div>
        )}

        {!loading && entries.length === 0 ? (
          <p className="py-14 px-6 text-center text-secondary text-sm">
            Nenhum registo para estes filtros. {pesquisa ? 'Experimenta outro nome ou apaga a pesquisa para voltar ao dia.' : 'Escolhe outro dia no calendário ou pesquisa um aluno.'}
          </p>
        ) : (
          <>
            <div className={`hidden md:grid ${colunas} gap-4 px-6 py-3 text-[13px] text-secondary border-b border-divider`}>
              <span>Aluno</span>
              <span>Disciplina</span>
              <span>Entrada</span>
              <span>Saída</span>
              <span>Duração</span>
              <span>Estado</span>
            </div>
            <ul className="divide-y divide-divider">
              {entries.map((entry) => {
                const isAtivo = !entry.saida;
                return (
                  <li key={entry.id} className={`px-4 md:px-6 py-3.5 grid grid-cols-[minmax(0,1fr)_auto] ${colunas} gap-x-4 gap-y-1 items-center`}>
                    <div className="min-w-0">
                      <p className="font-semibold text-[15px] leading-snug break-words">{nomeDe(entry)}</p>
                      {pesquisa && <p className="text-[13px] text-secondary">{new Date(entry.entrada).toLocaleDateString('pt-PT')}</p>}
                    </div>
                    <p className="order-last md:order-none col-span-2 md:col-span-1 text-sm text-secondary break-words">{entry.subject_name || 'Sessão livre'}</p>
                    <p className="hidden md:block text-sm tabular-nums">{formatTime(entry.entrada)}</p>
                    <p className="hidden md:block text-sm tabular-nums text-secondary">{isAtivo ? '—' : formatTime(entry.saida)}</p>
                    <p className="hidden md:block text-sm tabular-nums text-secondary">{calculateDuration(entry.entrada, entry.saida)}</p>
                    <p className="md:hidden text-sm tabular-nums text-secondary text-right">
                      {formatTime(entry.entrada)} → {isAtivo ? 'agora' : formatTime(entry.saida)}
                    </p>
                    <p className="order-last md:order-none col-span-2 md:col-span-1 text-[13px] text-secondary flex items-center gap-2">
                      <span aria-hidden="true" className={`w-[7px] h-[7px] rounded-full ${isAtivo ? 'bg-warning' : 'bg-success'}`} />
                      {isAtivo ? 'Em estudo' : 'Concluída'}
                      <span className="md:hidden text-secondary">· {calculateDuration(entry.entrada, entry.saida)}</span>
                    </p>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      <StatusToast toast={toast} />
    </main>
  );
}
