'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { formatarMoeda } from '@/lib/moeda';
import {
  Search, UserPlus, RefreshCw, X, Loader2, Utensils, Apple, AlertTriangle
} from 'lucide-react';
import { AvatarAluno, useAvataresAssinados } from '@/lib/useAvataresAssinados';
import SeparadoresExtras from './SeparadoresExtras';

// Interfaces robustas
interface AlunoRefeitorio {
  aluno_id: string;
  aluno_nome: string;
  avatar_url?: string | null;
}

interface Servico {
  id: string;
  nome: string;
  preco: number;
}

interface Consumo {
  aluno_id: string;
  servico_id: string;
}

export default function RefeitorioPage() {
  const [alunosPresentes, setAlunosPresentes] = useState<AlunoRefeitorio[]>([]);
  const [todosAlunos, setTodosAlunos] = useState<any[]>([]);
  const [listaServicos, setListaServicos] = useState<Servico[]>([]);
  const [consumosHoje, setConsumosHoje] = useState<Consumo[]>([]);
  
  const [loading, setLoading] = useState(true);
  const [erroCarregar, setErroCarregar] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const { toast, showError } = useStatusToast();

  const avatares = useAvataresAssinados([
    ...alunosPresentes.map((a) => a.avatar_url),
    ...todosAlunos.map((a) => a.avatar_url),
  ]);

  const fetchDados = useCallback(async () => {
    try {
      const hoje = new Date().toISOString().split('T')[0];

      const [servs, presencas, todos, consumos] = await Promise.all([
        supabase.from('servicos').select('id, nome, preco').order('nome'),
        supabase.from('diario_bordo')
          .select('aluno_id, alunos!aluno_id(nome, avatar_url)')
          .is('saida', null)
          .gte('entrada', hoje),
        // Só alunos ativos (inativos e apagados não consomem refeitório).
        supabase.from('alunos').select('id, nome, avatar_url').eq('ativo', true).order('nome'),
        supabase.from('consumos_diarios').select('aluno_id, servico_id').eq('data_consumo', hoje)
      ]);

      const { data: { user } } = await supabase.auth.getUser();
      setIsAdmin(user?.app_metadata?.role?.toLowerCase() === 'admin');

      const falhas: string[] = [];
      if (servs.error) falhas.push('os extras');
      if (presencas.error) falhas.push('as presenças');
      if (todos.error) falhas.push('a lista de alunos');
      if (consumos.error) falhas.push('os consumos de hoje');
      if (falhas.length > 0) {
        const msg = `Não foi possível carregar ${falhas.join(', ')}. Tenta atualizar a página.`;
        setErroCarregar(msg);
        showError(msg);
      } else {
        setErroCarregar(null);
      }

      setListaServicos(servs.data || []);
      setAlunosPresentes((presencas.data || []).map((p: any) => ({
        aluno_id: p.aluno_id,
        aluno_nome: p.alunos?.nome || '',
        avatar_url: p.alunos?.avatar_url || null,
      })));
      setTodosAlunos(todos.data || []);
      setConsumosHoje(consumos.data || []);
    } catch (err) {
      const msg = 'Não foi possível carregar os extras e as presenças. Verifica a ligação e tenta atualizar.';
      setErroCarregar(msg);
      showError(msg);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => { fetchDados(); }, [fetchDados]);

  const handleConsumo = async (alunoId: string, servico: Servico) => {
    if (isSubmitting) return;
    setIsSubmitting(true);

    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) {
      showError('Não foi possível identificar o centro. Recarrega a página e tenta novamente.');
      setIsSubmitting(false);
      return;
    }

    const jaConsumiu = consumosHoje.some(c => c.aluno_id === alunoId && c.servico_id === servico.id);
    const hoje = new Date().toISOString().split('T')[0];

    try {
      if (jaConsumiu) {
        // Remover consumo (Lógica original preservada)
        const { error } = await supabase.from('consumos_diarios').delete()
          .eq('aluno_id', alunoId)
          .eq('servico_id', servico.id)
          .eq('data_consumo', hoje);
        if (error) {
          showError('Erro ao remover consumo: ' + error.message);
          return;
        }
      } else {
        // 1. Garantir entrada física (Auto Check-in se o aluno não passou o QR)
        const { data: entrada } = await supabase.from('diario_bordo')
          .select('id').eq('aluno_id', alunoId).is('saida', null).gte('entrada', hoje).maybeSingle();

        if (!entrada) {
          const { error: erroCheckin } = await supabase.from('diario_bordo').insert({
            aluno_id: alunoId, entrada: new Date().toISOString(),
            status: 'validado', subject_name: `Serviço: ${servico.nome}`,
            centro_id,
          });
          if (erroCheckin) {
            showError('Erro ao registar entrada: ' + erroCheckin.message);
            return;
          }
        }

        // 2. Registar consumo com SNAPSHOT DE PREÇO (Automação Financeira)
        const { error: erroConsumo } = await supabase.from('consumos_diarios').insert({
          aluno_id: alunoId,
          servico_id: servico.id,
          data_consumo: hoje,
          preco_aplicado: servico.preco, // Protege o passado de mudanças de preço
          centro_id,
        });
        if (erroConsumo) {
          showError('Erro ao registar consumo: ' + erroConsumo.message);
          return;
        }
      }
      await fetchDados();
    } finally {
      setIsSubmitting(false);
      setIsModalOpen(false);
    }
  };

  const alunosFiltrados = todosAlunos.filter(a => 
    !alunosPresentes.some(p => p.aluno_id === a.id) && 
    a.nome.toLowerCase().includes(searchQuery.toLowerCase())
  );

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>;

  return (
    <main className={`min-h-screen bg-page p-5 md:px-12 md:py-10 text-primary transition-colors duration-150 ${isSubmitting ? 'opacity-60 pointer-events-none' : ''}`}>
      
      <header className="mb-6 flex flex-col sm:flex-row sm:justify-between sm:items-end gap-4">
        <div>
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Extras do dia</h1>
          <p className="text-secondary text-sm mt-1.5">Marca o que cada aluno consumiu hoje · {alunosPresentes.length} {alunosPresentes.length === 1 ? 'aluno no centro' : 'alunos no centro'}</p>
        </div>
        
        <div className="flex items-center gap-3">
          <button onClick={() => setIsModalOpen(true)} className="min-h-11 flex items-center gap-2 px-5 bg-accent text-on-accent rounded-lg hover:bg-accent-hover transition-colors duration-150 text-sm font-medium">
            <UserPlus size={16} aria-hidden="true" /> Adicionar aluno
          </button>
          <button onClick={fetchDados} aria-label="Atualizar" className="min-h-11 min-w-11 flex items-center justify-center bg-surface rounded-lg border border-field-border hover:bg-raised transition-colors duration-150">
            <RefreshCw size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      <SeparadoresExtras ativo="extras" />

      <div className="space-y-4 max-w-5xl">
        {erroCarregar && (
          <div role="alert" data-testid="extras-erro" className="flex items-start gap-3 p-4 rounded-[10px] bg-danger-bg text-danger text-sm">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <span>{erroCarregar}</span>
          </div>
        )}
        {!erroCarregar && listaServicos.length === 0 && (
          <div role="status" data-testid="extras-vazio" className="flex items-start gap-3 p-4 rounded-[10px] bg-warning-bg text-warning text-sm">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <span>
              Ainda não há extras configurados.{' '}
              {isAdmin ? (
                <Link href="/admin/gestao?aba=precos" className="underline underline-offset-2 inline-flex items-center min-h-11">Gestão › extras</Link>
              ) : (
                'Pede à direção para os configurar.'
              )}
            </span>
          </div>
        )}
        <h2 className="font-serif font-semibold text-[21px]">Alunos no centro</h2>

        {alunosPresentes.length === 0 ? (
          <p className="bg-surface border border-border rounded-[10px] py-12 px-6 text-center text-secondary text-sm">
            Nenhum aluno com check-in hoje. Os alunos aparecem aqui quando fazem check-in; também podes usar «Adicionar aluno».
          </p>
        ) : (
          <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
          {alunosPresentes.map((aluno) => {
            return (
              <li key={aluno.aluno_id} className="px-4 md:px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-center gap-4 w-full lg:w-1/3">
                  <div className="w-12 h-12 shrink-0 rounded-full flex items-center justify-center text-lg font-semibold bg-raised overflow-hidden">
                    <AvatarAluno valor={aluno.avatar_url} nome={aluno.aluno_nome} urls={avatares.urls} className="w-full h-full object-cover" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-[15px] break-words">{aluno.aluno_nome}</h3>
                    <p className="text-[13px] text-secondary flex items-center gap-1.5">
                      <span className="w-[7px] h-[7px] rounded-full bg-success" aria-hidden="true" /> Em sala
                    </p>
                  </div>
                </div>

                {/* BOTÕES DINÂMICOS - Mapeia todos os serviços da Gestão */}
                <div className="flex flex-wrap items-center gap-2 w-full lg:w-2/3 lg:justify-end">
                  {listaServicos.map(servico => {
                    const ativo = consumosHoje.some(c => c.aluno_id === aluno.aluno_id && c.servico_id === servico.id);
                    return (
                      <button 
                        key={servico.id}
                        onClick={() => handleConsumo(aluno.aluno_id, servico)}
                        aria-pressed={ativo}
                        className={`min-h-11 flex items-center gap-2 px-4 rounded-lg transition-colors duration-150 border text-sm font-medium ${
                          ativo 
                          ? 'bg-accent border-accent text-on-accent' 
                          : 'bg-surface border-field-border text-secondary hover:bg-raised'
                        }`}
                      >
                        {servico.nome === 'Almoço' ? <Utensils size={14} aria-hidden="true" /> : servico.nome === 'Lanche' ? <Apple size={14} aria-hidden="true" /> : <div className="w-2 h-2 rounded-full bg-current" aria-hidden="true" />}
                        {servico.nome}
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
          </ul>
        )}
      </div>

      {/* MODAL DE ADIÇÃO MANUAL - Preservado e Reforçado */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-primary/40">
          <div className="bg-surface border border-border w-full max-w-xl rounded-[10px] p-5 md:p-8 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-primary font-serif font-semibold text-[21px]">Registar serviço extra</h2>
              <button onClick={() => setIsModalOpen(false)} aria-label="Fechar" className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-primary transition-colors duration-150"><X size={22} aria-hidden="true"/></button>
            </div>
            
            <div className="relative mb-6">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-secondary" size={18} aria-hidden="true" />
              <input 
                autoFocus 
                placeholder="Qual o aluno?" aria-label="Pesquisar aluno" 
                value={searchQuery} 
                onChange={(e) => setSearchQuery(e.target.value)} 
                className="w-full min-h-11 bg-surface border border-field-border pl-11 pr-3 rounded-lg transition-colors duration-150 text-primary text-[15px]" 
              />
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-divider border-y border-divider custom-scrollbar">
              {alunosFiltrados.map(aluno => (
                <div key={aluno.id} className="w-full py-4 flex flex-col gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-raised flex items-center justify-center font-semibold text-secondary overflow-hidden">
                      <AvatarAluno valor={aluno.avatar_url} nome={aluno.nome} urls={avatares.urls} className="w-full h-full object-cover" />
                    </div>
                    <p className="font-semibold text-primary break-words">{aluno.nome}</p>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-2">
                    {listaServicos.map(s => (
                      <button 
                        key={s.id}
                        onClick={() => handleConsumo(aluno.id, s)}
                        className="min-h-11 px-3 bg-surface border border-field-border rounded-lg text-sm font-medium hover:bg-raised transition-colors duration-150"
                      >
                        + {s.nome} ({formatarMoeda(Number(s.preco))})
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <StatusToast toast={toast} />
    </main>
  );
}