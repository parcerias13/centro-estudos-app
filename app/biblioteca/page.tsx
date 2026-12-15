'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { ArrowLeft, Search, FileText, Youtube, Link as LinkIcon, ExternalLink, Library, Loader2, BookOpen } from 'lucide-react';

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

  // Ícone baseada no tipo (Mantido)
  const getIcon = (t: string) => {
    if (t === 'pdf') return <FileText size={28} className="text-danger" />;
    if (t === 'video') return <Youtube size={28} className="text-danger" />;
    return <LinkIcon size={28} className="text-accent" />;
  };

  const getBadgeColor = (t: string) => {
    if (t === 'pdf') return 'bg-danger-bg text-danger border-danger/20';
    if (t === 'video') return 'bg-danger-bg text-danger border-danger/20';
    return 'bg-accent-soft text-accent border-accent/20';
  };

  // Filtragem local (Busca e Disciplina)
  const filteredResources = resources.filter(res => {
    const matchesSearch = res.title.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesSubject = selectedSubject === 'Todos' || res.subjects?.name === selectedSubject;
    return matchesSearch && matchesSubject;
  });

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-warning" size={32} /></div>;

  return (
    <main className="min-h-screen bg-page text-primary p-6 pb-20 font-sans">
      <div className="max-w-4xl mx-auto space-y-8">
        
        {/* CABEÇALHO */}
        <header className="flex items-center justify-between">
            <Link href="/" className="p-3 bg-surface border border-border rounded-[10px] hover:bg-raised transition-colors group">
              <ArrowLeft size={20} className="text-secondary group-hover:text-primary transition-colors" />
            </Link>
            <div className="text-right">
                <h1 className="text-primary font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">BIBLIOTECA</h1>
                <p className="text-[13px] font-normal text-warning">Fichas e Resumos</p>
            </div>
        </header>

        {/* MÓDULO DE PESQUISA E FILTROS */}
        <section className="bg-surface border border-border rounded-[10px] p-6">
            <div className="flex items-center gap-3 mb-6">
                <div className="bg-warning-bg text-warning p-3 rounded-[10px]">
                    <Library size={24} />
                </div>
                <div>
                    <h2 className="text-primary font-serif font-semibold text-[21px]">Acervo de Estudo</h2>
                    <p className="text-[13px] text-muted font-normal">Encontra o teu material</p>
                </div>
            </div>

            <div className="relative mb-6">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" size={20} />
                <input 
                    type="text" 
                    placeholder="Pesquisar por tema, capítulo, vídeo..." 
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full bg-surface border border-field-border text-primary pl-12 pr-4 py-4 rounded-lg focus:border-warning transition-colors duration-150 placeholder:text-muted font-medium"
                />
            </div>

            <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide -mx-2 px-2">
                {subjectsList.map((subject) => (
                    <button
                        key={subject}
                        onClick={() => setSelectedSubject(subject)}
                        className={`px-5 py-2.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors duration-150 border ${
                            selectedSubject === subject 
                            ? 'bg-warning text-primary border-warning' 
                            : 'bg-surface text-secondary border-field-border hover:border-border'
                        }`}
                    >
                        {subject}
                    </button>
                ))}
            </div>
        </section>

        {/* GRID DE RECURSOS */}
        <section className="space-y-4 pt-2">
            <div className="flex items-center justify-between mb-4">
               <h2 className="text-[13px] font-normal text-muted">Documentos & Links</h2>
               <span className="text-xs bg-surface border border-border px-3 py-1 rounded-full font-medium text-secondary">
                 {filteredResources.length} resultados para o teu ano
               </span>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
                {filteredResources.length === 0 ? (
                    <div className="col-span-full text-center py-16 bg-surface/70 rounded-[10px] border border-border border-dashed">
                        <BookOpen size={48} className="mx-auto mb-4 text-muted" />
                        <p className="text-muted font-semibold text-sm">Nenhum material encontrado.</p>
                        <p className="text-muted text-xs mt-1">O teu professor ainda não publicou recursos para o teu ano.</p>
                    </div>
                ) : (
                    filteredResources.map((res) => (
                        <a 
                            key={res.id} 
                            href={res.url} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className="bg-surface border border-border p-6 rounded-[10px] flex flex-col gap-4 hover:border-warning/50 hover:bg-raised/80 transition-colors duration-150 group relative overflow-hidden"
                        >
                            
                            <div className="flex items-start justify-between relative z-10">
                                <div className="bg-page p-4 rounded-[10px] border border-border group-hover:border-warning/30 transition-colors">
                                    {getIcon(res.type)}
                                </div>
                                <span className={`border px-2 py-1 rounded-md text-xs font-medium ${getBadgeColor(res.type)}`}>
                                    {res.type}
                                </span>
                            </div>
                            
                            <div className="relative z-10 mt-2">
                                <p className="text-[13px] text-warning font-normal mb-1">
                                    {res.subjects?.name || 'Geral'}
                                </p>
                                <h3 className="text-primary group-hover:text-warning transition-colors line-clamp-2 font-semibold text-[15px]">
                                    {res.title}
                                </h3>
                                
                                <div className="flex items-center justify-between mt-6 pt-4 border-t border-border/50">
                                    <p className="text-[13px] text-muted font-normal">
                                        Publicado a {new Date(res.created_at).toLocaleDateString('pt-PT')}
                                    </p>
                                    <div className="bg-warning-bg text-warning p-2 rounded-lg group-hover:bg-warning group-hover:text-primary transition-colors">
                                        <ExternalLink size={14} />
                                    </div>
                                </div>
                            </div>
                        </a>
                    ))
                )}
            </div>
        </section>
      </div>
    </main>
  );
}