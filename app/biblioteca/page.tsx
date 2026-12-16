'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { Search, FileText, Youtube, Link as LinkIcon, ExternalLink, Library, Loader2 } from 'lucide-react';
import CabecalhoAluno from '@/lib/CabecalhoAluno';
import { isoParaTexto } from '@/lib/CampoData';
import { dataLisboaDe } from '@/lib/dataLisboa';

export default function StudentLibrary() {
  const router = useRouter();
  const [resources, setResources] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSubject, setSelectedSubject] = useState('Todos');
  const [subjectsList, setSubjectsList] = useState<string[]>([]);

  useEffect(() => {
    const fetchResources = async () => {
      setLoading(true);

      // 1. OBTER O UTILIZADOR ATUAL
      const { data: { user } } = await supabase.auth.getUser();

      if (!user) {
        router.replace('/login');
        return;
      }

      // Centro do próprio aluno — nunca de outro sítio, para o filtro de
      // centro_id abaixo não poder ser contornado nem vir vazio por engano.
      const centro_id = user.app_metadata?.centro_id;
      if (!centro_id) {
        setLoading(false);
        return;
      }

      // 2. OBTER O ANO ESCOLAR DO ALUNO (Segregação de Dados)
      const { data: profile } = await supabase
        .from('alunos')
        .select('ano_escolar')
        .eq('id', user.id)
        .single();

      if (profile) {
        // 3. FILTRAR NA QUERY: só recursos do ano E do centro deste aluno —
        // defesa em profundidade, para nunca depender só da RLS mostrar
        // recursos de outro centro com o mesmo ano escolar.
        const { data } = await supabase
          .from('resources')
          .select('*, subjects(name)')
          .eq('ano_escolar', profile.ano_escolar) // O filtro "Bulletproof"
          .eq('centro_id', centro_id)
          .order('created_at', { ascending: false });

        if (data) {
          setResources(data);
          // Extrair lista única de disciplinas para os filtros
          const subs = Array.from(new Set(data.map((r: any) => r.subjects?.name).filter(Boolean)));
          setSubjectsList(['Todos', ...subs] as string[]);
        }
      }

      setLoading(false);
    };

    fetchResources();
  }, [supabase, router]);

  // Ícone baseado no tipo de recurso
  const getIcon = (t: string) => {
    if (t === 'pdf') return <FileText size={18} className="text-danger" aria-hidden="true" />;
    if (t === 'video') return <Youtube size={18} className="text-danger" aria-hidden="true" />;
    return <LinkIcon size={18} className="text-accent" aria-hidden="true" />;
  };

  const getBadgeColor = (t: string) => {
    if (t === 'pdf' || t === 'video') return 'bg-danger-bg text-danger';
    return 'bg-accent-soft text-accent';
  };

  // Filtragem local (Busca e Disciplina)
  const filteredResources = resources.filter(res => {
    const matchesSearch = res.title.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesSubject = selectedSubject === 'Todos' || res.subjects?.name === selectedSubject;
    return matchesSearch && matchesSubject;
  });

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={32} /></div>;

  return (
    <main className="min-h-screen bg-page text-primary px-[18px] py-5 md:px-6 md:py-10 pb-20 font-sans">
      <div className="max-w-xl mx-auto space-y-6">
        <CabecalhoAluno
          titulo="Biblioteca"
          icone={<Library className="text-accent shrink-0" size={26} aria-hidden="true" />}
          linha={`${resources.length} ${resources.length === 1 ? 'documento' : 'documentos'} para o teu ano`}
        />

        <section className="space-y-3">
          <div className="relative">
            <label htmlFor="biblioteca-pesquisa" className="sr-only">Pesquisar na biblioteca</label>
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-secondary" size={18} aria-hidden="true" />
            <input
              id="biblioteca-pesquisa"
              type="text"
              placeholder="Pesquisar por tema, capítulo, vídeo…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full min-h-[46px] bg-surface border border-field-border text-primary pl-11 pr-4 rounded-lg text-[15px] placeholder:text-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
          </div>

          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por disciplina">
            {subjectsList.map((subject) => (
              <button
                key={subject}
                onClick={() => setSelectedSubject(subject)}
                aria-pressed={selectedSubject === subject}
                className={`min-h-11 px-4 rounded-lg text-[14px] font-medium transition-colors duration-150 border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  selectedSubject === subject
                    ? 'bg-accent text-on-accent border-accent'
                    : 'bg-surface text-primary border-field-border hover:bg-raised'
                }`}
              >
                {subject}
              </button>
            ))}
          </div>
        </section>

        {filteredResources.length === 0 ? (
          <p className="bg-surface border border-border rounded-[10px] px-5 py-8 text-center text-[15px] text-secondary">
            {resources.length === 0
              ? 'O teu professor ainda não publicou recursos para o teu ano.'
              : 'Nenhum material encontrado. Experimenta outra pesquisa ou outra disciplina.'}
          </p>
        ) : (
          <>
            <p className="text-[13px] text-secondary" aria-live="polite">
              {filteredResources.length} {filteredResources.length === 1 ? 'resultado' : 'resultados'}
            </p>
            <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider -mt-3">
              {filteredResources.map((res) => (
                <li key={res.id}>
                  <a
                    href={res.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-14 px-[14px] md:px-6 py-3.5 flex items-center gap-3 hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent first:rounded-t-[10px] last:rounded-b-[10px]"
                  >
                    <div className="bg-raised w-9 h-9 rounded-full flex items-center justify-center shrink-0">{getIcon(res.type)}</div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold text-primary break-words">{res.title}</p>
                      <p className="text-[13px] text-secondary mt-0.5">
                        {res.subjects?.name || 'Geral'} · {isoParaTexto(dataLisboaDe(res.created_at))}
                      </p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-md text-xs font-medium shrink-0 ${getBadgeColor(res.type)}`}>{res.type}</span>
                    <ExternalLink size={16} className="text-secondary shrink-0" aria-label="Abre noutro separador" />
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </main>
  );
}
