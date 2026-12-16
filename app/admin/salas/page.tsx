'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';
import { ArrowLeft, Loader2, Save, Trash2 } from 'lucide-react';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { useConfirmar } from '@/lib/ConfirmDialog';

export default function GestaoSalas() {
  const { toast, showError } = useStatusToast();
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [loading, setLoading] = useState(true);
  const [salas, setSalas] = useState<any[]>([]);
  const [disciplinas, setDisciplinas] = useState<any[]>([]);
  
  // Nova Sala
  const [novaSalaNome, setNovaSalaNome] = useState('');
  const [novaSalaCapacidade, setNovaSalaCapacidade] = useState('10');
  const [savingSala, setSavingSala] = useState(false);
  const [salaError, setSalaError] = useState<string | null>(null);

  const fetchDados = async () => {
    setLoading(true);
    // Buscar Salas
    const { data: salasData } = await supabase.from('salas').select('*').order('nome');
    if (salasData) setSalas(salasData);

    // Buscar Disciplinas
    const { data: discData } = await supabase.from('subjects').select('*').order('name');
    if (discData) setDisciplinas(discData);

    setLoading(false);
  };

  useEffect(() => {
    fetchDados();
  }, []);

  const handleCriarSala = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!novaSalaNome) return;
    setSalaError(null);
    setSavingSala(true);

    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) {
      setSalaError('Não foi possível obter o centro. Recarrega a página.');
      setSavingSala(false);
      return;
    }

    // Normaliza na origem: 1ª letra maiúscula ("sala 2" -> "Sala 2").
    // Deixa os dados corretos para consumidores fora do controlo visual
    // (dropdowns nativos, exports) e torna o ORDER BY nome consistente.
    const nomeNormalizado = novaSalaNome.trim().charAt(0).toUpperCase() + novaSalaNome.trim().slice(1);

    const { error } = await supabase.from('salas').insert({
      nome: nomeNormalizado,
      capacidade: parseInt(novaSalaCapacidade),
      centro_id
    });

    if (error) {
      setSalaError("Erro ao criar sala: " + error.message);
    } else {
      setNovaSalaNome('');
      setNovaSalaCapacidade('10');
      fetchDados();
    }
    setSavingSala(false);
  };

  const handleEliminarSala = async (id: string) => {
    if (!await confirmar({ titulo: 'Eliminar sala', mensagem: 'Tem a certeza que deseja eliminar esta sala? Isto pode afetar o roteamento de disciplinas.', confirmarTexto: 'Eliminar sala', perigo: true })) return;
    
    const { error } = await supabase.from('salas').delete().eq('id', id);
    
    if (error) {
      showError("Erro ao eliminar sala: " + error.message);
    } else {
      fetchDados();
    }
  };

  const handleMapearDisciplina = async (disciplinaId: string, salaId: string) => {
    // Se salaId for vazio, definimos como null (sem sala)
    const valorSala = salaId === "" ? null : salaId;
    
    const { error } = await supabase
      .from('subjects')
      .update({ sala_id: valorSala })
      .eq('id', disciplinaId);

    if (error) {
      showError("Erro ao mapear: " + error.message);
    } else {
      fetchDados(); // Atualiza a UI para refletir o roteamento
    }
  };

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin motion-reduce:animate-none text-accent" size={32} aria-label="A carregar" /></div>;

  const classeCampo = 'w-full min-h-11 bg-surface border border-field-border text-primary px-3 rounded-lg text-[15px] transition-colors duration-150';
  const classeRotulo = 'block text-sm font-medium text-primary mb-1.5';
  const nSalas = salas.length;
  const nDisc = disciplinas.length;

  return (
    <main className="min-h-screen bg-page text-primary p-5 md:px-12 md:py-10 max-w-6xl mx-auto font-sans">
      <header className="mb-8">
        <Link href="/admin" className="inline-flex items-center gap-1.5 min-h-11 -ml-1 px-1 text-[14px] text-secondary hover:text-primary transition-colors duration-150 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          <ArrowLeft size={16} aria-hidden="true" /> Voltar ao Dashboard
        </Link>
        <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Salas</h1>
        <p className="text-secondary text-sm mt-1.5">
          {nSalas} {nSalas === 1 ? 'sala' : 'salas'} · {nDisc} {nDisc === 1 ? 'disciplina' : 'disciplinas'}
        </p>
      </header>

      <div className="grid md:grid-cols-3 gap-6 md:gap-8 items-start">
        <div className="md:col-span-1 space-y-6">
          <section className="bg-surface border border-border rounded-[10px] p-5 md:p-6">
            <h2 className="font-serif font-semibold text-[18px] mb-4">Nova sala</h2>
            <form onSubmit={handleCriarSala} className="space-y-4">
              <div>
                <label htmlFor="sala-nome" className={classeRotulo}>Nome da sala</label>
                <input
                  id="sala-nome" type="text" required value={novaSalaNome} onChange={(e) => setNovaSalaNome(e.target.value)}
                  className={classeCampo} placeholder="Ex.: Sala 1"
                />
              </div>
              <div>
                <label htmlFor="sala-capacidade" className={classeRotulo}>Lotação (cadeiras)</label>
                <input
                  id="sala-capacidade" type="number" min="1" required value={novaSalaCapacidade} onChange={(e) => setNovaSalaCapacidade(e.target.value)}
                  className={`${classeCampo} tabular-nums`}
                />
              </div>
              {salaError && <p role="alert" className="text-danger text-[13px]">{salaError}</p>}
              <button type="submit" disabled={savingSala} className="w-full min-h-11 bg-accent hover:bg-accent-hover disabled:opacity-60 text-on-accent text-[15px] font-medium px-4 rounded-lg transition-colors duration-150 flex justify-center items-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                {savingSala ? <Loader2 size={18} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Save size={18} aria-hidden="true" />} Gravar sala
              </button>
            </form>
          </section>

          <section className="bg-surface border border-border rounded-[10px]">
            <h2 className="font-serif font-semibold text-[18px] px-5 md:px-6 pt-5 pb-2">Salas ativas</h2>
            {salas.length === 0 ? (
              <p className="px-5 md:px-6 pb-6 pt-1 text-secondary text-sm">Ainda não há salas. Cria a primeira no formulário acima.</p>
            ) : (
              <ul className="divide-y divide-divider">
                {salas.map((sala) => (
                  <li key={sala.id} className="px-5 md:px-6 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold text-primary first-letter:uppercase break-words">{sala.nome}</p>
                      <p className="text-[13px] text-secondary mt-0.5 tabular-nums">Lotação máxima: {sala.capacidade}</p>
                    </div>
                    <button
                      onClick={() => handleEliminarSala(sala.id)}
                      aria-label={`Eliminar ${sala.nome}`}
                      title="Eliminar sala"
                      className="shrink-0 min-h-11 min-w-11 flex items-center justify-center bg-surface text-danger border border-field-border rounded-lg hover:bg-danger-bg transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <Trash2 size={18} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="md:col-span-2">
          <section className="bg-surface border border-border rounded-[10px]">
            <div className="px-5 md:px-6 pt-5 pb-3">
              <h2 className="font-serif font-semibold text-[21px]">Sala de cada disciplina</h2>
              <p className="text-[13px] text-secondary mt-1">Escolhe em que sala se dá cada disciplina.</p>
            </div>
            {disciplinas.length === 0 ? (
              <p className="px-5 md:px-6 pb-6 pt-1 text-secondary text-sm">
                Ainda não há disciplinas. <Link href="/admin/disciplinas" className="text-accent font-medium underline underline-offset-2">Cria-as em Disciplinas</Link>.
              </p>
            ) : (
              <ul className="divide-y divide-divider border-t border-divider">
                {disciplinas.map((disc) => (
                  <li key={disc.id} className="px-5 md:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <label htmlFor={`disc-sala-${disc.id}`} className="text-[15px] font-semibold text-primary break-words">{disc.name}</label>
                      <p className="text-[13px] mt-0.5 flex items-center gap-1.5 text-secondary">
                        <span aria-hidden="true" className={`inline-block w-[7px] h-[7px] rounded-full ${disc.sala_id ? 'bg-success' : 'bg-muted'}`} />
                        {disc.sala_id ? 'Tem sala' : 'Sem sala definida'}
                      </p>
                    </div>
                    <select
                      id={`disc-sala-${disc.id}`}
                      value={disc.sala_id || ''}
                      onChange={(e) => handleMapearDisciplina(disc.id, e.target.value)}
                      className="min-h-11 w-full sm:w-64 bg-surface border border-field-border text-primary px-3 rounded-lg text-[15px] cursor-pointer transition-colors duration-150"
                    >
                      <option value="">Sem sala</option>
                      {salas.map((s) => (
                        <option key={s.id} value={s.id}>{s.nome} (máx. {s.capacidade})</option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
      {dialogoConfirmar}
      <StatusToast toast={toast} />
    </main>
  );
}
