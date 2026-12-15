'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import {
  Search, UserPlus, RefreshCw, X, Loader2, CheckCircle2, Clock, Utensils, Apple, AlertTriangle
} from 'lucide-react';
import { AvatarAluno, useAvataresAssinados } from '@/lib/useAvataresAssinados';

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

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>;

  return (
    <main className={`min-h-screen bg-page p-4 md:p-8 text-primary transition-colors duration-150 ${isSubmitting ? 'opacity-60 pointer-events-none' : ''}`}>
      
      <header className="mb-10 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
        <div>
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Extras do dia</h1>
          <p className="text-[13px] text-muted font-normal">Marca o que cada aluno consumiu hoje</p>
        </div>
        
        <div className="flex items-center gap-3">
          <button onClick={() => setIsModalOpen(true)} className="flex items-center gap-2 px-6 py-3 bg-success-bg text-success border border-success/20 rounded-lg hover:bg-success hover:text-on-success transition-colors duration-150 text-xs font-medium">
            <UserPlus size={16} /> Adicionar Aluno
          </button>
          <button onClick={fetchDados} className="p-3 bg-surface rounded-lg border border-field-border hover:text-accent">
            <RefreshCw size={20} />
          </button>
        </div>
      </header>

      <div className="space-y-4 max-w-5xl">
        {erroCarregar && (
          <div role="alert" data-testid="extras-erro" className="flex items-start gap-3 p-4 rounded-[10px] border border-danger/30 bg-danger-bg text-danger text-sm font-semibold">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <span>{erroCarregar}</span>
          </div>
        )}
        {!erroCarregar && listaServicos.length === 0 && (
          <div role="status" data-testid="extras-vazio" className="flex items-start gap-3 p-4 rounded-[10px] border border-warning/30 bg-warning-bg text-warning text-sm font-semibold">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <span>
              Ainda não há extras configurados.{' '}
              {isAdmin ? (
                <Link href="/admin/gestao?aba=precos" className="underline underline-offset-2 inline-flex items-center min-h-11">Gestão › Extras</Link>
              ) : (
                'Pede à direção para os configurar.'
              )}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between px-2 mb-2">
          <h2 className="flex items-center gap-2 text-secondary font-normal text-[13px]">
            <Clock size={14} /> Alunos no Centro
          </h2>
        </div>

        {alunosPresentes.length === 0 ? (
          <div className="bg-surface/70 border-2 border-dashed border-border p-20 rounded-[10px] text-center opacity-50">
            Nenhum aluno com check-in hoje...
          </div>
        ) : (
          alunosPresentes.map((aluno) => {
            return (
              <div key={aluno.aluno_id} className="bg-surface border border-border p-5 rounded-[10px] flex flex-col lg:flex-row items-center justify-between transition-colors duration-150 gap-6 group hover:border-border">
                <div className="flex items-center gap-4 w-full lg:w-1/3">
                  <div className="w-14 h-14 shrink-0 rounded-[10px] flex items-center justify-center text-xl font-semibold border border-border/50 bg-raised overflow-hidden">
                    <AvatarAluno valor={aluno.avatar_url} nome={aluno.aluno_nome} urls={avatares.urls} className="w-full h-full object-cover" />
                  </div>
                  <div>
                    <h3 className="group-hover:text-accent transition-colors font-semibold text-[15px]">{aluno.aluno_nome}</h3>
                    <p className="text-[13px] text-success font-normal flex items-center gap-1">
                      <CheckCircle2 size={10} /> Em Sala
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
                        className={`flex items-center gap-2 px-4 py-3 rounded-lg transition-colors duration-150 border text-xs font-medium ${
                          ativo 
                          ? 'bg-accent border-accent text-on-accent' 
                          : 'bg-surface border-field-border text-muted hover:border-border'
                        }`}
                      >
                        {servico.nome === 'Almoço' ? <Utensils size={14} /> : servico.nome === 'Lanche' ? <Apple size={14} /> : <div className="w-2 h-2 rounded-full bg-current" />}
                        {servico.nome}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* MODAL DE ADIÇÃO MANUAL - Preservado e Reforçado */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-page/90">
          <div className="bg-surface border border-border w-full max-w-xl rounded-[10px] shadow-3xl p-8 animate-in zoom-in duration-150">
            <div className="flex justify-between items-center mb-8">
              <h3 className="text-primary font-serif font-semibold text-lg">Registar Serviço Extra</h3>
              <button onClick={() => setIsModalOpen(false)} className="text-secondary hover:text-primary transition-colors"><X size={24}/></button>
            </div>
            
            <div className="relative mb-6">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" size={20} />
              <input 
                autoFocus 
                placeholder="Qual o aluno?" 
                value={searchQuery} 
                onChange={(e) => setSearchQuery(e.target.value)} 
                className="w-full bg-surface border border-field-border p-5 pl-14 rounded-lg focus:border-success transition-colors duration-150 font-semibold text-primary text-lg" 
              />
            </div>

            <div className="max-h-80 overflow-y-auto space-y-3 pr-2 custom-scrollbar">
              {alunosFiltrados.map(aluno => (
                <div key={aluno.id} className="w-full p-4 bg-page border border-border rounded-[10px] flex flex-col gap-4">
                  <div className="flex items-center gap-3 border-b border-border pb-3">
                    <div className="w-10 h-10 rounded-[10px] bg-raised flex items-center justify-center font-semibold text-muted overflow-hidden">
                      <AvatarAluno valor={aluno.avatar_url} nome={aluno.nome} urls={avatares.urls} className="w-full h-full object-cover" />
                    </div>
                    <p className="font-semibold text-primary">{aluno.nome}</p>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-2">
                    {listaServicos.map(s => (
                      <button 
                        key={s.id}
                        onClick={() => handleConsumo(aluno.id, s)}
                        className="p-3 bg-surface border border-field-border rounded-lg text-xs font-medium hover:bg-success hover:text-on-success transition-colors duration-150"
                      >
                        + {s.nome} ({s.preco}€)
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