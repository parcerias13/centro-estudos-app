'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { User, Loader2, Mail, Clock, ShieldCheck } from 'lucide-react';
import CabecalhoAluno from '@/lib/CabecalhoAluno';
import { useRouter } from 'next/navigation';
import { ehEmailFachada, usernameSemSufixo } from '@/lib/username';

export default function StudentProfile() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<any>(null);
  const [studentData, setStudentData] = useState<any>(null);
  const [stats, setStats] = useState({ totalHours: 0, totalVisits: 0, weekVisits: 0 });

  const router = useRouter();
  

  useEffect(() => {
    fetchProfile();
  }, [supabase]);

  const fetchProfile = async () => {
    // 1. Buscar utilizador logado
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      router.push('/login');
      return;
    }
    setUser(user);

    // 2. CORREÇÃO: Buscar dados da tabela 'alunos' (unificada)
    const { data: student } = await supabase
      .from('alunos')
      .select('id, nome, ano_escolar')
      .eq('id', user.id)
      .single();
    
    if (student) setStudentData(student);

    // 3. NOVO: Buscar estatísticas pessoais do aluno
    const { data: sessions } = await supabase
      .from('diario_bordo')
      .select('*')
      .eq('aluno_id', user.id)
      .not('saida', 'is', null);

    if (sessions) {
      let totalMs = 0;
      let visitsThisWeek = 0;
      
      const hoje = new Date();
      const diaDaSemana = hoje.getDay() === 0 ? 6 : hoje.getDay() - 1;
      const inicioSemana = new Date(hoje);
      inicioSemana.setDate(hoje.getDate() - diaDaSemana);
      inicioSemana.setHours(0, 0, 0, 0);

      sessions.forEach(s => {
        const start = new Date(s.entrada).getTime();
        const end = new Date(s.saida).getTime();
        totalMs += (end - start);

        if (new Date(s.entrada) >= inicioSemana) {
           visitsThisWeek++;
        }
      });

      setStats({
        totalHours: Math.round(totalMs / (1000 * 60 * 60)),
        totalVisits: sessions.length,
        weekVisits: visitsThisWeek
      });
    }

    setLoading(false);
  };

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={32} /></div>;

  return (
    <main className="min-h-screen bg-page text-primary px-[18px] py-5 md:px-6 md:py-10 pb-20 font-sans">
      <div className="max-w-xl mx-auto space-y-6">
        <CabecalhoAluno titulo="O meu perfil" linha="A tua conta e o teu tempo de estudo" icone={<User className="text-accent shrink-0" size={26} aria-hidden="true" />} />

        <section className="bg-surface border border-border rounded-[10px] p-5 md:p-6 flex items-center gap-4">
          <div className="w-14 h-14 bg-raised text-accent rounded-full flex items-center justify-center text-2xl font-serif font-semibold shrink-0" aria-hidden="true">
            {studentData?.nome?.charAt(0) || '?'}
          </div>
          <div className="min-w-0">
            <h2 className="text-primary font-serif font-semibold text-[21px] leading-tight break-words">{studentData?.nome || 'Aluno'}</h2>
            <p className="text-secondary text-[13px] mt-1 flex items-start gap-1.5 break-all">
              <Mail size={14} className="text-secondary shrink-0 mt-0.5" aria-hidden="true" />
              {ehEmailFachada(user?.email) ? `Utilizador: ${usernameSemSufixo(user?.email)}` : user?.email}
            </p>
            <div className="flex flex-wrap gap-2 mt-3">
              <span className="bg-raised text-secondary text-xs px-2 py-0.5 rounded-md font-medium">
                {studentData?.ano_escolar || '?'}.º ano
              </span>
              <span className="bg-success-bg text-success text-xs px-2 py-0.5 rounded-md font-medium flex items-center gap-1">
                <ShieldCheck size={12} aria-hidden="true" /> Aluno ativo
              </span>
            </div>
          </div>
        </section>

        <section className="bg-surface border border-border rounded-[10px] p-5 md:p-6">
          <div className="flex items-center gap-2 text-[13px] text-secondary"><Clock size={16} aria-hidden="true" /> Tempo de estudo</div>
          <p className="font-serif font-semibold text-[44px] leading-none tracking-[-0.015em] text-accent tabular-nums mt-2">
            {stats.totalHours}<span className="text-[18px] font-medium text-secondary ml-1.5">{stats.totalHours === 1 ? 'hora' : 'horas'}</span>
          </p>
          <p className="text-[13px] text-secondary mt-2">Soma das tuas sessões no centro.</p>
        </section>
      </div>
    </main>
  );
}
