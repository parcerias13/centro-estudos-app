'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { dataLisboaDe } from '@/lib/dataLisboa';
import { listarMaterialAluno, obterUrlAssinadaMaterial, marcarMaterialVisto, rotuloCategoriaMaterial, formatarTamanhoFicheiro, type MaterialAluno } from '@/lib/materialAluno';
import { format } from 'date-fns';
import { pt } from 'date-fns/locale';
import { formatAbrev } from '@/lib/mesAbrev';
import { FolderOpen, Loader2, ExternalLink, FileText } from 'lucide-react';
import CabecalhoAluno from '@/lib/CabecalhoAluno';

function formatarDataCurta(dataISO: string): string {
  return formatAbrev(new Date(`${dataISO}T00:00:00`), "d 'de' MMM");
}

export default function MaterialAlunoPage() {
  const { toast, showError } = useStatusToast();
  const [loading, setLoading] = useState(true);
  const [materiais, setMateriais] = useState<MaterialAluno[]>([]);
  const [abrindoId, setAbrindoId] = useState<string | null>(null);

  const carregar = useCallback(async (alunoId: string) => {
    setLoading(true);
    try {
      const lista = await listarMaterialAluno(supabase, alunoId);
      setMateriais(lista);
    } catch (e: any) {
      showError('Erro ao carregar o teu material: ' + e.message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) { window.location.href = '/login'; return; }
      carregar(user.id);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAbrir = (material: MaterialAluno) => {
    if (abrindoId) return;
    // Separador aberto de forma SÍNCRONA dentro do clique, antes de qualquer
    // await — Safari bloqueia window.open() depois de um await, mesmo dentro
    // de um handler de clique. Se o browser bloquear mesmo assim (devolve
    // null), navega no mesmo separador em vez de mostrar erro.
    const novaJanela = window.open('', '_blank');
    if (novaJanela) { try { novaJanela.opener = null; } catch {} }
    setAbrindoId(material.id);
    (async () => {
      try {
        const { url, erro } = await obterUrlAssinadaMaterial(supabase, material.caminho);
        if (!url) {
          novaJanela?.close();
          showError('Não foi possível abrir o ficheiro: ' + erro);
          return;
        }
        if (novaJanela) {
          novaJanela.location.href = url;
        } else {
          window.location.href = url;
        }

        if (!material.visto_em) {
          try {
            await marcarMaterialVisto(supabase, material.id);
            setMateriais((atual) => atual.map((m) => (m.id === material.id ? { ...m, visto_em: m.visto_em ?? new Date().toISOString() } : m)));
          } catch {
            // Falha a marcar como visto não deve impedir o ficheiro de abrir.
          }
        }
      } catch (e: any) {
        novaJanela?.close();
        showError('Não foi possível abrir o ficheiro: ' + (e?.message || 'erro inesperado'));
      } finally {
        setAbrindoId(null);
      }
    })();
  };

  if (loading) {
    return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>;
  }

  return (
    <main className="min-h-screen bg-page text-primary px-[18px] py-5 md:px-6 md:py-10 pb-20 font-sans">
      <div className="max-w-xl mx-auto space-y-6">
        <CabecalhoAluno
          titulo="O meu material"
          icone={<FolderOpen className="text-accent shrink-0" size={26} aria-hidden="true" />}
          linha={materiais.length > 0
            ? `${materiais.length} ${materiais.length === 1 ? 'ficheiro' : 'ficheiros'}${materiais.some((m) => !m.visto_em) ? ` · ${materiais.filter((m) => !m.visto_em).length} por ver` : ''}`
            : 'Fichas, resumos e apontamentos'}
        />

        {materiais.length === 0 ? (
          <p className="bg-surface border border-border rounded-[10px] px-5 py-8 text-center text-[15px] text-secondary">
            Ainda não tens material. Quando um professor te enviar uma ficha ou um resumo, aparece aqui.
          </p>
        ) : (
          <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
            {materiais.map((m) => (
              <li key={m.id} data-material-aluno={m.id} className="px-[14px] py-3.5 md:px-6 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="bg-accent-soft text-accent w-9 h-9 rounded-full flex items-center justify-center shrink-0"><FileText size={18} aria-hidden="true" /></div>
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold text-primary break-words">{m.titulo}</p>
                      <p className="text-[13px] text-secondary font-normal mt-0.5">
                        {rotuloCategoriaMaterial(m.categoria)} · {formatarDataCurta(dataLisboaDe(m.criado_em))} · {formatarTamanhoFicheiro(m.tamanho)}
                      </p>
                    </div>
                  </div>
                  {!m.visto_em && (
                    <span className="shrink-0 bg-accent text-on-accent text-xs font-medium px-2 py-0.5 rounded-md">Novo</span>
                  )}
                </div>

                {m.nota && <p className="text-[14px] text-secondary break-words">{m.nota}</p>}

                <button
                  onClick={() => handleAbrir(m)}
                  disabled={abrindoId === m.id}
                  className="w-full min-h-11 flex items-center justify-center gap-2 bg-accent hover:bg-accent-hover text-on-accent px-4 rounded-lg font-medium text-[15px] transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {abrindoId === m.id ? <Loader2 className="animate-spin" size={16} /> : <ExternalLink size={16} />} Abrir
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <StatusToast toast={toast} />
    </main>
  );
}
