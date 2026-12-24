'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { ArrowLeft, User, Mail, Shield, Lock, KeyRound, Eye, EyeOff, Loader2, Save, ChevronRight } from 'lucide-react';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { somarMeses, mesParaData } from '@/lib/custos';
import { janelaMesLisboa, somaMinutosFechados, formatarDuracao } from '@/lib/registosHoras';
import { buscarAlunosFixosAtivos } from '@/lib/osMeusAlunos';

// Iniciais para a bolinha do cabeçalho: 1.ª letra da 1.ª e da última palavra
// do nome (só a 1.ª se houver uma palavra só; "?" se vazio).
function iniciais(nome: string): string {
  const palavras = nome.trim().split(/\s+/).filter(Boolean);
  if (palavras.length === 0) return '?';
  if (palavras.length === 1) return palavras[0][0].toUpperCase();
  return (palavras[0][0] + palavras[palavras.length - 1][0]).toUpperCase();
}

// "42 h 15 min", exceto exatamente 0 -> "0 h" — os minutos nunca são
// recalculados aqui, só formatados (ver formatarDuracao em lib/registosHoras).
function formatarHorasMes(minutos: number): string {
  return minutos === 0 ? '0 h' : formatarDuracao(minutos);
}

// Dica em direto por baixo do formulário de palavra-passe, por prioridade:
// comprimento mínimo primeiro, depois coincidência, depois igual à atual.
function calcularDicaPassword(atual: string, nova: string, repetirNova: string): string | null {
  if (nova.length > 0 && nova.length < 6) return `Faltam ${6 - nova.length} caracteres.`;
  if (repetirNova.length > 0 && nova !== repetirNova) return 'As palavras-passe não coincidem.';
  if (nova.length > 0 && atual.length > 0 && nova === atual) return 'A nova palavra-passe tem de ser diferente da atual.';
  return null;
}

const ATALHOS_PROFESSOR = [
  { titulo: 'Horas de trabalho', descricao: 'Registo e total do mês', href: '/admin/horas' },
  { titulo: 'Os meus alunos', descricao: 'Fixos, notas e material', href: '/admin/os-meus-alunos' },
  { titulo: 'As minhas fixas', descricao: 'Explicações semanais', href: '/admin/explicacoes/minhas-fixas' },
];

function CartaoNumero({ label, value, loading }: { label: string; value: string; loading: boolean }) {
  return (
    <div className="p-3 md:p-4 text-center min-w-0">
      <p className="text-[13px] text-secondary mb-1.5 leading-tight">{label}</p>
      {loading ? (
        <Loader2 className="animate-spin text-accent mx-auto" size={16} aria-label="A carregar" />
      ) : (
        <p className="font-semibold text-primary text-[17px] leading-tight tabular-nums">{value}</p>
      )}
    </div>
  );
}

export default function PerfilStaffPage() {
  const router = useRouter();
  const { toast, showError, showSuccess } = useStatusToast();

  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [cargo, setCargo] = useState('');

  const [mostrarSeguranca, setMostrarSeguranca] = useState(false);
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [repetirNova, setRepetirNova] = useState('');
  const [mostrarAtual, setMostrarAtual] = useState(false);
  const [mostrarNova, setMostrarNova] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const [statsLoading, setStatsLoading] = useState(true);
  const [horasMinutos, setHorasMinutos] = useState<number | null>(null);
  const [sessoesDadas, setSessoesDadas] = useState<number | null>(null);
  const [alunosFixosCount, setAlunosFixosCount] = useState<number | null>(null);

  const [tambemProfessor, setTambemProfessor] = useState(false);
  const isProfessor = cargo.toLowerCase() === 'professor' || (cargo.toLowerCase() === 'admin' && tambemProfessor);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace('/login'); return; }
      setUserId(user.id);

      const { data: staff, error } = await supabase
        .from('staff')
        .select('name, email, role, tambem_professor')
        .eq('id', user.id)
        .maybeSingle();

      if (error) {
        showError('Não foi possível carregar o perfil: ' + error.message);
      } else if (staff) {
        setNome(staff.name || '');
        setEmail(staff.email || user.email || '');
        setCargo(staff.role || '');
        setTambemProfessor(staff.tambem_professor === true);
      }
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isProfessor || !userId) return;
    let cancelado = false;

    (async () => {
      setStatsLoading(true);
      const hojeISO = getHojeLisboa();
      const mesAtual = hojeISO.slice(0, 7);
      const inicioMes = mesParaData(mesAtual);
      const inicioProximoMes = mesParaData(somarMeses(mesAtual, 1));

      const [horasResultado, sessoesResultado, fixosResultado] = await Promise.allSettled([
        (async () => {
          const { inicio, fim } = janelaMesLisboa(mesAtual);
          const { data, error } = await supabase
            .from('registos_horas_professor')
            .select('minutos')
            .eq('professor_id', userId)
            .gte('entrada', inicio)
            .lt('entrada', fim);
          if (error) throw error;
          return somaMinutosFechados((data || []).map((r: any) => ({ minutos: r.minutos == null ? null : Number(r.minutos) })));
        })(),
        (async () => {
          const { count, error } = await supabase
            .from('explicacoes')
            .select('id', { count: 'exact', head: true })
            .eq('professor_id', userId)
            .eq('dado', true)
            .gte('data', inicioMes)
            .lt('data', inicioProximoMes);
          if (error) throw error;
          return count ?? 0;
        })(),
        (async () => {
          const fixos = await buscarAlunosFixosAtivos(supabase, userId, hojeISO);
          return fixos.length;
        })(),
      ]);

      if (cancelado) return;

      if (horasResultado.status === 'fulfilled') {
        setHorasMinutos(horasResultado.value);
      } else {
        setHorasMinutos(null);
        showError('Não foi possível carregar as horas deste mês: ' + (horasResultado.reason?.message || 'erro desconhecido'));
      }

      if (sessoesResultado.status === 'fulfilled') {
        setSessoesDadas(sessoesResultado.value);
      } else {
        setSessoesDadas(null);
        showError('Não foi possível carregar as sessões dadas: ' + (sessoesResultado.reason?.message || 'erro desconhecido'));
      }

      if (fixosResultado.status === 'fulfilled') {
        setAlunosFixosCount(fixosResultado.value);
      } else {
        setAlunosFixosCount(null);
        showError('Não foi possível carregar os alunos fixos: ' + (fixosResultado.reason?.message || 'erro desconhecido'));
      }

      setStatsLoading(false);
    })();

    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isProfessor, userId]);

  const mensagemSucesso = isProfessor
    ? 'Palavra-passe alterada. A tua sessão continua aberta.'
    : 'Palavra-passe alterada com sucesso.';

  const dicaPassword = calcularDicaPassword(atual, nova, repetirNova);
  const podeGuardarPassword = !!atual && !!nova && !!repetirNova && nova.length >= 6 && nova === repetirNova && nova !== atual;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErro(null);

    if (!atual || !nova) {
      setErro('Preenche a palavra-passe atual e a nova.');
      return;
    }
    if (nova.length < 6) {
      setErro('A nova palavra-passe tem de ter pelo menos 6 caracteres.');
      return;
    }
    if (nova !== repetirNova) {
      setErro('As duas palavras-passe novas não coincidem.');
      return;
    }
    if (nova === atual) {
      setErro('A nova palavra-passe tem de ser diferente da atual.');
      return;
    }

    setEnviando(true);
    try {
      const res = await fetch('/api/conta/alterar-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ atual, nova }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErro(body?.error || `Erro (${res.status}). Tenta novamente.`);
        return;
      }
      showSuccess(mensagemSucesso);
      setAtual('');
      setNova('');
      setRepetirNova('');
      if (isProfessor) setMostrarSeguranca(false);
    } catch (err: any) {
      setErro(err?.message || 'Erro de rede. Tenta novamente.');
    } finally {
      setEnviando(false);
    }
  };

  if (loading) {
    return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={32} aria-label="A carregar" /></div>;
  }

  const destinoVoltar = cargo.toLowerCase() === 'admin' ? '/admin/equipa' : '/admin';

  if (isProfessor) {
    return (
      <main className="min-h-screen bg-page text-primary p-5 md:px-12 md:py-10 max-w-xl mx-auto">
        <header className="mb-8">
          <Link href={destinoVoltar} className="inline-flex items-center gap-1.5 min-h-11 text-sm text-secondary hover:text-primary transition-colors duration-150">
            <ArrowLeft size={16} aria-hidden="true" /> Voltar
          </Link>
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">O meu perfil</h1>
          <p className="text-secondary text-sm mt-1.5">Dados da conta e palavra-passe</p>
        </header>

        <div className="bg-surface border border-border rounded-[10px] p-6 flex items-center gap-4 mb-6">
          <div className="w-14 h-14 rounded-full bg-raised text-secondary flex items-center justify-center font-semibold text-lg shrink-0">
            {iniciais(nome)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-xl text-primary break-words">{nome || '—'}</p>
            <p className="text-sm text-secondary break-all">{email || '—'}</p>
            <span className="inline-block mt-1.5 text-xs font-medium bg-accent-soft text-accent rounded-md px-2 py-0.5">
              Professor
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 divide-x divide-divider bg-surface border border-border rounded-[10px] mb-6">
          <CartaoNumero
            label="Horas este mês"
            value={horasMinutos === null ? '—' : formatarHorasMes(horasMinutos)}
            loading={statsLoading}
          />
          <CartaoNumero
            label="Sessões dadas"
            value={sessoesDadas === null ? '—' : String(sessoesDadas)}
            loading={statsLoading}
          />
          <CartaoNumero
            label="Alunos fixos"
            value={alunosFixosCount === null ? '—' : String(alunosFixosCount)}
            loading={statsLoading}
          />
        </div>

        <div className="bg-surface border border-border rounded-[10px] divide-y divide-divider overflow-hidden mb-6">
          {ATALHOS_PROFESSOR.map((a) => (
            <Link
              key={a.href}
              href={a.href}
              className="flex items-center justify-between gap-3 px-4 md:px-6 py-3 min-h-[56px] hover:bg-raised transition-colors duration-150"
            >
              <div className="min-w-0">
                <p className="font-semibold text-primary text-[15px]">{a.titulo}</p>
                <p className="text-[13px] text-secondary mt-0.5">{a.descricao}</p>
              </div>
              <ChevronRight size={18} className="text-secondary shrink-0" aria-hidden="true" />
            </Link>
          ))}
        </div>

        <div className="bg-surface border border-border rounded-[10px] p-5 md:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-serif font-semibold text-[18px] text-primary">Segurança</h2>
              <p className="text-sm text-secondary">Palavra-passe da tua conta</p>
            </div>
            <button
              type="button"
              onClick={() => { setMostrarSeguranca((v) => !v); setErro(null); }}
              className="shrink-0 min-h-11 text-sm font-medium text-primary px-4 rounded-lg border border-field-border hover:bg-raised transition-colors duration-150"
            >
              {mostrarSeguranca ? 'Fechar' : 'Alterar'}
            </button>
          </div>

          {mostrarSeguranca && (
            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="perfil-atual" className="block text-sm font-medium text-secondary mb-1.5">Palavra-passe atual</label>
                <div className="relative">
                  <input
                    id="perfil-atual"
                    type={mostrarAtual ? 'text' : 'password'}
                    value={atual}
                    onChange={(e) => setAtual(e.target.value)}
                    autoComplete="current-password"
                    placeholder="A tua palavra-passe atual"
                    className="w-full bg-surface border border-field-border text-primary min-h-11 pl-3 pr-12 rounded-lg text-[15px] transition-colors duration-150 placeholder:text-secondary"
                  />
                  <button
                    type="button"
                    aria-label={mostrarAtual ? 'Ocultar palavra-passe atual' : 'Mostrar palavra-passe atual'}
                    onClick={() => setMostrarAtual((v) => !v)}
                    className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-secondary hover:text-primary transition-colors duration-150"
                  >
                    {mostrarAtual ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="perfil-nova" className="block text-sm font-medium text-secondary mb-1.5">Nova palavra-passe</label>
                <div className="relative">
                  <input
                    id="perfil-nova"
                    type={mostrarNova ? 'text' : 'password'}
                    value={nova}
                    onChange={(e) => setNova(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Mínimo 6 caracteres"
                    className="w-full bg-surface border border-field-border text-primary min-h-11 pl-3 pr-12 rounded-lg text-[15px] transition-colors duration-150 placeholder:text-secondary"
                  />
                  <button
                    type="button"
                    aria-label={mostrarNova ? 'Ocultar nova palavra-passe' : 'Mostrar nova palavra-passe'}
                    onClick={() => setMostrarNova((v) => !v)}
                    className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-secondary hover:text-primary transition-colors duration-150"
                  >
                    {mostrarNova ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="perfil-repetir" className="block text-sm font-medium text-secondary mb-1.5">Repetir a nova</label>
                <input
                  id="perfil-repetir"
                  type="password"
                  value={repetirNova}
                  onChange={(e) => setRepetirNova(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Repetir a nova palavra-passe"
                  className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150 placeholder:text-secondary"
                />
              </div>

              {dicaPassword && (
                <p className="text-[13px] text-warning">{dicaPassword}</p>
              )}

              {erro && (
                <div role="alert" className="p-3 rounded-lg text-sm text-center bg-danger-bg text-danger">
                  {erro}
                </div>
              )}

              <button
                type="submit"
                disabled={!podeGuardarPassword || enviando}
                className={`w-full min-h-11 rounded-lg font-medium transition-colors duration-150 flex items-center justify-center gap-2 ${
                  podeGuardarPassword && !enviando
                    ? 'bg-accent hover:bg-accent-hover text-on-accent'
                    : 'bg-surface border border-field-border text-secondary cursor-not-allowed'
                }`}
              >
                {enviando ? <Loader2 className="animate-spin" size={18} aria-hidden="true" /> : <Save size={18} aria-hidden="true" />}
                {enviando ? 'A guardar...' : 'Guardar palavra-passe'}
              </button>
            </form>
          )}
        </div>

        <StatusToast toast={toast} />
      </main>
    );
  }

  const classeCampo = 'w-full min-h-11 bg-surface border border-field-border text-primary pl-11 pr-12 rounded-lg text-[15px] transition-colors duration-150 placeholder:text-secondary';
  const classeRotulo = 'block text-sm font-medium text-secondary mb-1.5';
  const botaoOlho = 'absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-secondary hover:text-primary transition-colors duration-150';

  return (
    <main className="min-h-screen bg-page text-primary p-5 md:px-12 md:py-10 max-w-xl mx-auto">
      <header className="mb-8">
        <Link href={destinoVoltar} className="inline-flex items-center gap-1.5 min-h-11 text-sm text-secondary hover:text-primary transition-colors duration-150">
          <ArrowLeft size={16} aria-hidden="true" /> Voltar
        </Link>
        <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">O meu perfil</h1>
        <p className="text-secondary text-sm mt-1.5">Dados da conta e palavra-passe</p>
      </header>

      <dl className="bg-surface border border-border rounded-[10px] divide-y divide-divider mb-8">
        <div className="px-5 md:px-6 py-4">
          <dt className="text-[13px] text-secondary">Nome</dt>
          <dd className="font-semibold text-primary break-words">{nome || '—'}</dd>
        </div>
        <div className="px-5 md:px-6 py-4">
          <dt className="text-[13px] text-secondary">Email</dt>
          <dd className="font-semibold text-primary break-all">{email || '—'}</dd>
        </div>
        <div className="px-5 md:px-6 py-4">
          <dt className="text-[13px] text-secondary">Cargo</dt>
          <dd className="font-semibold text-primary">{cargo || '—'}</dd>
        </div>
      </dl>

      <section className="bg-surface border border-border p-5 md:p-6 rounded-[10px]">
        <h2 className="font-serif font-semibold text-[21px] mb-5">Alterar palavra-passe</h2>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label htmlFor="perfil-admin-atual" className={classeRotulo}>Palavra-passe atual</label>
            <div className="relative">
              <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 text-secondary" size={18} aria-hidden="true" />
              <input
                id="perfil-admin-atual"
                type={mostrarAtual ? 'text' : 'password'}
                value={atual}
                onChange={(e) => setAtual(e.target.value)}
                placeholder="A tua palavra-passe atual"
                className={classeCampo}
              />
              <button
                type="button"
                aria-label={mostrarAtual ? 'Ocultar palavra-passe atual' : 'Mostrar palavra-passe atual'}
                onClick={() => setMostrarAtual((v) => !v)}
                className={botaoOlho}
              >
                {mostrarAtual ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="perfil-admin-nova" className={classeRotulo}>Nova palavra-passe</label>
            <div className="relative">
              <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 text-secondary" size={18} aria-hidden="true" />
              <input
                id="perfil-admin-nova"
                type={mostrarNova ? 'text' : 'password'}
                value={nova}
                onChange={(e) => setNova(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className={classeCampo}
              />
              <button
                type="button"
                aria-label={mostrarNova ? 'Ocultar nova palavra-passe' : 'Mostrar nova palavra-passe'}
                onClick={() => setMostrarNova((v) => !v)}
                className={botaoOlho}
              >
                {mostrarNova ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="perfil-admin-repetir" className={classeRotulo}>Repetir nova palavra-passe</label>
            <div className="relative">
              <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 text-secondary" size={18} aria-hidden="true" />
              <input
                id="perfil-admin-repetir"
                type={mostrarNova ? 'text' : 'password'}
                value={repetirNova}
                onChange={(e) => setRepetirNova(e.target.value)}
                placeholder="Repetir a nova palavra-passe"
                className={classeCampo}
              />
            </div>
          </div>

          {erro && (
            <div role="alert" className="p-3 rounded-lg text-sm text-center bg-danger-bg text-danger">
              {erro}
            </div>
          )}

          <button
            type="submit"
            disabled={enviando || !atual || !nova || !repetirNova}
            className="w-full min-h-11 bg-accent hover:bg-accent-hover disabled:opacity-50 disabled:cursor-not-allowed text-on-accent font-medium rounded-lg transition-colors duration-150 flex items-center justify-center gap-2"
          >
            {enviando ? <Loader2 className="animate-spin" size={18} aria-hidden="true" /> : <Save size={18} aria-hidden="true" />}
            {enviando ? 'A atualizar...' : 'Gravar nova palavra-passe'}
          </button>
        </form>
      </section>

      <StatusToast toast={toast} />
    </main>
  );
}
