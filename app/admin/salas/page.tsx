'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';
import { ArrowLeft, MapPin, Plus, Users, BookOpen, Loader2, Save, Trash2 } from 'lucide-react';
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

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={32} /></div>;

  return (
    <main className="min-h-screen bg-page text-primary p-6 md:p-8 max-w-6xl mx-auto font-sans">
      
      <header className="flex items-center gap-4 mb-10">
        <Link href="/admin" className="p-3 bg-surface border border-border rounded-[10px] hover:bg-raised transition-colors group">
          <ArrowLeft size={20} className="text-secondary group-hover:text-primary" />
        </Link>
        <div>
          <h1 className="flex items-center gap-3 font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">
             <MapPin size={28} className="text-accent" /> Logística e salas
          </h1>
          <p className="text-muted text-[13px] font-normal mt-1">Mapeamento de recursos físicos</p>
        </div>
      </header>

      <div className="grid md:grid-cols-3 gap-8">
        
        {/* COLUNA ESQUERDA: CRIAR E LISTAR SALAS */}
        <div className="md:col-span-1 space-y-8">
          
          {/* FORM NOVA SALA */}
          <section className="bg-surface border border-border rounded-[10px] p-6">
            <h2 className="text-sm font-semibold text-secondary mb-6 flex items-center gap-2">
              <Plus size={16} className="text-accent" /> Adicionar sala
            </h2>
            <form onSubmit={handleCriarSala} className="space-y-4">
              <div className="space-y-2">
                <label className="text-[13px] font-normal text-muted ml-1">Nome da sala</label>
                <input 
                  type="text" required value={novaSalaNome} onChange={(e)=>setNovaSalaNome(e.target.value)}
                  className="w-full bg-surface border border-field-border p-4 rounded-lg focus:border-accent text-sm font-semibold"
                  placeholder="Ex: Sala 1"
                />
              </div>
              <div className="space-y-2">
                <label className="text-[13px] font-normal text-muted ml-1">Lotação (Cadeiras)</label>
                <input 
                  type="number" min="1" required value={novaSalaCapacidade} onChange={(e)=>setNovaSalaCapacidade(e.target.value)}
                  className="w-full bg-surface border border-field-border p-4 rounded-lg focus:border-accent text-sm font-semibold tabular-nums"
                />
              </div>
              {salaError && (
                <p className="text-danger text-xs font-semibold px-1">{salaError}</p>
              )}
              <button type="submit" disabled={savingSala} className="w-full bg-accent hover:bg-accent-hover text-on-accent font-medium py-4 rounded-lg transition-colors duration-150 flex justify-center items-center gap-2 mt-2">
                {savingSala ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />} Gravar sala
              </button>
            </form>
          </section>

          {/* LISTA DE SALAS */}
          <section className="space-y-3">
             <h2 className="text-[13px] font-normal text-muted mb-4 ml-2">Salas ativas</h2>
             {salas.length === 0 ? (
               <div className="text-center p-8 bg-surface/70 border-2 border-dashed border-border rounded-[10px] text-muted text-xs font-semibold">Nenhuma sala registada.</div>
             ) : (
               salas.map(sala => (
                 <div key={sala.id} className="bg-surface border border-border p-5 rounded-[10px] flex items-center justify-between group">
                   <div>
                     <p className="font-semibold text-primary text-lg first-letter:uppercase">{sala.nome}</p>
                     <p className="text-[13px] text-muted font-normal mt-1 flex items-center gap-1">
                       <Users size={12} /> Máx: {sala.capacidade}
                     </p>
                   </div>
                   <div className="flex items-center gap-2">
                     <button 
                       onClick={() => handleEliminarSala(sala.id)}
                       className="p-2.5 bg-danger-bg text-danger border border-danger/20 rounded-lg hover:bg-danger hover:text-on-danger transition-colors duration-150"
                       title="Eliminar sala"
                     >
                       <Trash2 size={18} />
                     </button>
                     <div className="bg-accent-soft text-accent p-2.5 rounded-[10px] border border-accent/20">
                       <MapPin size={18} />
                     </div>
                   </div>
                 </div>
               ))
             )}
          </section>
        </div>

        {/* COLUNA DIREITA: MAPEAR DISCIPLINAS */}
        <div className="md:col-span-2">
          <section className="bg-surface border border-border rounded-[10px] p-6 md:p-8 h-full">
            <div className="flex items-center justify-between mb-8 pb-6 border-b border-border/50">
              <h2 className="text-sm font-semibold text-secondary flex items-center gap-2">
                <BookOpen size={18} className="text-success" /> Roteamento de disciplinas
              </h2>
              <span className="text-xs bg-raised text-secondary px-3 py-1 rounded-full font-medium border border-border">
                {disciplinas.length} Registadas
              </span>
            </div>

            <div className="space-y-3">
              {disciplinas.map(disc => (
                <div key={disc.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-page border border-border rounded-[10px] hover:border-border transition-colors">
                  <div>
                    <p className="font-semibold text-primary text-base">{disc.name}</p>
                    <p className={`text-[13px] font-normal mt-1 ${disc.sala_id ? 'text-success' : 'text-muted'}`}>
                      {disc.sala_id ? 'Alocada à sala' : 'Sem sala definida'}
                    </p>
                  </div>
                  
                  <select 
                    value={disc.sala_id || ""}
                    onChange={(e) => handleMapearDisciplina(disc.id, e.target.value)}
                    className={`p-3 rounded-lg border text-[13px] font-normal cursor-pointer transition-colors w-full sm:w-auto ${
                      disc.sala_id 
                        ? 'bg-success-bg border-success/30 text-success' 
                        : 'bg-surface border-field-border text-secondary'
                    }`}
                  >
                    <option value="">Não atribuir sala</option>
                    {salas.map(s => (
                      <option key={s.id} value={s.id}>{s.nome} (Máx: {s.capacidade})</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            
            {disciplinas.length === 0 && (
              <div className="text-center p-12 bg-surface/70 border-2 border-dashed border-border rounded-[10px] text-muted text-sm font-semibold">
                Ainda não tens disciplinas. Cria-as primeiro na Gestão de Disciplinas.
              </div>
            )}
          </section>
        </div>

      </div>
      {dialogoConfirmar}
      <StatusToast toast={toast} />
    </main>
  );
}