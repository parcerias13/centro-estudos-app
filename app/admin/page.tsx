'use client';

import { pl } from '@/lib/plural';
import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import SaidaTodosAlunos from './SaidaTodosAlunos';
import { disciplinasComuns } from '@/lib/disciplinas';
import { getHojeLisboa, dataLisboaDe, janelaLarga } from '@/lib/dataLisboa';
import { format } from 'date-fns';
import { pt } from 'date-fns/locale';
import { urlWhatsApp, marcarMensagemEnviada } from '@/lib/whatsapp';
import ListaDoDiaPresencas from './ListaDoDiaPresencas';
import { useListaAberta, BotaoTituloLista } from './ListaRecolhivel';
import TurnoHojeCard from './TurnoHojeCard';
import AtividadesHoje from './AtividadesHoje';
import { obterConfigExtrasCentro } from '@/lib/extrasCentro';
import { Users, AlertTriangle, ShieldAlert, Clock, Loader2, RefreshCw, MessageCircle, LogOut, MapPin, CheckCircle2, XCircle, UserPlus, Search, X, Plus, Calendar, ChevronDown, ChevronUp, Undo2 } from 'lucide-react';
import { AvatarAluno, useAvataresAssinados } from '@/lib/useAvataresAssinados';
import CampoData from '@/lib/CampoData';
import { useConfirmar } from '@/lib/ConfirmDialog';
import { dataPorExtenso } from '@/lib/formatoDatas';


export default function DashboardAdmin() {
  const [resumoLista, setResumoLista] = useState<{ esperadosHoje: number; naSala: number } | null>(null);
  const [listaCentroAberta, alternarListaCentro] = useListaAberta('hoje:lista-no-centro');
  const [listaTestesAberta, alternarListaTestes] = useListaAberta('hoje:lista-proximos-testes');
  const { toast, showError, showSuccess } = useStatusToast();
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [presencas, setPresencas] = useState<any[]>([]);
  const [proximosTestes, setProximosTestes] = useState<any[]>([]);
  const [salas, setSalas] = useState<any[]>([]);
  // Lista do Dia (ver ~/Desktop/plano-presencas.md) — modo escolhido na Gestão
  // (config_centro.modo_presencas), lido via /api/modo-presencas (role de
  // serviço) porque admin, professor e secretaria têm todos de o ver aqui, e
  // a RLS viva de config_centro só deixa o admin ler a linha pelo cliente
  // (ver app/api/modo-presencas/route.ts).
  const [modoPresencas, setModoPresencas] = useState<'individual' | 'lista_dia'>('individual');
  const [diarioHoje, setDiarioHoje] = useState<any[]>([]);
  const [papel, setPapel] = useState<string | null>(null);
  // config_extras_centro() — qualquer staff do centro; 0 desliga a etiqueta "Fora do horário" na Lista do Dia.
  const [valorDiaForaHorario, setValorDiaForaHorario] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // --- SISTEMA DE CONTROLO DE FLUXO (ANTI-DOUBLE CLICK) ---
  const safeAction = async (actionFn: () => Promise<void>) => {
    if (isSubmitting) return; 
    
    setIsSubmitting(true);
    try {
      await actionFn(); 
    } catch (error) {
      console.error("Erro na operação:", error);
    } finally {
      setIsSubmitting(false); 
    }
  };

  // --- ESTADOS PARA CHECK-IN MANUAL ---
  const [alunos, setAlunos] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSubject, setSelectedSubject] = useState<any>(null);
  const [mostrarOutros, setMostrarOutros] = useState(false);
  const [alunosEmCheckin, setAlunosEmCheckin] = useState<Set<string>>(new Set());
  const [toastCheckin, setToastCheckin] = useState<{ nome: string; disciplina: string; registoId: string } | null>(null);
  const toastTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // --- ESTADOS PARA AGENDAMENTO DE TESTES ---
  const [isExamModalOpen, setIsExamModalOpen] = useState(false);
  const [examSearchQuery, setExamSearchQuery] = useState('');
  const [selectedExamStudents, setSelectedExamStudents] = useState<any[]>([]);
  const [examAnoInteiro, setExamAnoInteiro] = useState('');
  // null = ainda não verificado (não filtra, para não esconder tudo por engano
  // se a verificação falhar); depois de carregado, contém só os aluno_ids que
  // têm conta de Auth (só esses podem ser referenciados em exams.aluno_id).
  const [examAlunosComConta, setExamAlunosComConta] = useState<Set<string> | null>(null);
  const [examDate, setExamDate] = useState('');
  const [examSubject, setExamSubject] = useState('');
  const [examTopics, setExamTopics] = useState('');

  // 1. FUNÇÃO DE BUSCA
  const isFetchingRef = useRef(false);
  const fetchPendingRef = useRef(false);

  const fetchDados = useCallback(async () => {
    if (isFetchingRef.current) {
      fetchPendingRef.current = true;
      return;
    }
    isFetchingRef.current = true;
    try {
      const { data: presentes, error: errP } = await supabase
        .from('diario_bordo')
        .select(`
          *, 
          alunos!aluno_id(
            *, 
            pacotes(nome, sessoes_semanais), 
            aluno_horarios(dia_semana)
          )
        `) 
        .is('saida', null)
        .order('entrada', { ascending: false });
      
      if (errP) throw errP;

      const { data: { user } } = await supabase.auth.getUser();
      const centro_id = user?.app_metadata?.centro_id;
      setPapel(user?.app_metadata?.role?.toLowerCase() ?? null);
      obterConfigExtrasCentro().then((c) => setValorDiaForaHorario(c.valorDiaForaHorario)).catch(() => setValorDiaForaHorario(0));

      const hojeStr = new Date().toISOString().split('T')[0];
      const { data: exames } = await supabase
        .from('exams')
        .select('*, alunos(nome)')
        .eq('centro_id', centro_id)
        .gte('date', hojeStr)
        .order('date', { ascending: true });

      const { data: salasData } = await supabase.from('salas').select('*').order('nome');
      
      // ADICIONADO FILTRO PARA NÃO MOSTRAR ALUNOS APAGADOS NO CHECK-IN MANUAL
      const { data: aData } = await supabase
        .from('alunos')
        .select('id, nome, ano_escolar, ativo, avatar_url, telefone_encarregado, pacotes(nome), aluno_horarios(dia_semana)')
        .order('nome');
        
      const { data: subData } = await supabase.from('subjects').select('*').eq('centro_id', centro_id).order('name');

      // Lê via API (role de serviço) em vez de SELECT direto — a RLS viva de
      // config_centro só deixa o admin ler a linha pelo cliente; esta rota
      // (/api/modo-presencas) existe exatamente para professor/secretaria
      // também saberem que lista mostrar, sem tocar na RLS.
      const modoRes = await fetch('/api/modo-presencas');
      const modo: 'individual' | 'lista_dia' = modoRes.ok
        ? ((await modoRes.json()).modo_presencas === 'lista_dia' ? 'lista_dia' : 'individual')
        : 'individual';
      setModoPresencas(modo);

      if (modo === 'lista_dia') {
        const hojeLisboa = getHojeLisboa();
        const { inicio, fim } = janelaLarga(hojeLisboa);
        const { data: diarioHojeData } = await supabase
          .from('diario_bordo')
          .select('*')
          .eq('centro_id', centro_id)
          .gte('entrada', inicio)
          .lte('entrada', fim);
        setDiarioHoje((diarioHojeData || []).filter((d) => dataLisboaDe(d.entrada) === hojeLisboa));
      } else {
        setDiarioHoje([]);
      }

      setPresencas(presentes || []);
      // Só os testes dos próximos 7 dias (hoje incluído), pelo dia de Lisboa.
      const limite = new Date(`${getHojeLisboa()}T00:00:00Z`);
      limite.setUTCDate(limite.getUTCDate() + 7);
      const limiteStr = limite.toISOString().slice(0, 10);
      setProximosTestes((exames || []).filter((ex: any) => String(ex.date) <= limiteStr));
      setSalas(salasData || []);
      setAlunos(aData || []);
      setSubjects(subData || []);
    } catch (err: any) {
      console.error("❌ Erro ao buscar dados:", err.message);
      setErrorMsg("Falha na sincronização: " + err.message);
    } finally {
      setLoading(false);
      isFetchingRef.current = false;
      if (fetchPendingRef.current) {
        fetchPendingRef.current = false;
        fetchDados();
      }
    }
  }, [supabase]);

  // 2. REALTIME
  useEffect(() => {
    fetchDados();
    const channel = supabase
      .channel('dashboard-realtime-master')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'diario_bordo' }, () => fetchDados())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'exams' }, () => fetchDados())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [supabase, fetchDados]);

  // Verifica, ao abrir o modal de Agendar Teste, quais alunos ativos têm conta
  // de Auth associada — só esses podem ser selecionados (exams.aluno_id exige).
  useEffect(() => {
    if (!isExamModalOpen) return;
    (async () => {
      const ids = alunos.filter((a) => a.ativo !== false).map((a) => a.id);
      if (ids.length === 0) {
        setExamAlunosComConta(new Set());
        return;
      }
      try {
        const res = await fetch('/api/admin/verificar-alunos-auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ alunoIds: ids }),
        });
        const body = await res.json();
        if (res.ok) {
          setExamAlunosComConta(new Set(body.comConta));
        } else {
          showError('Não foi possível verificar contas de acesso: ' + (body.error || 'erro desconhecido'));
        }
      } catch (err: any) {
        showError('Erro ao verificar contas de acesso: ' + err.message);
      }
    })();
  }, [isExamModalOpen, alunos]);

  // Rede de segurança: enquanto a verificação acima ainda não respondeu,
  // examAlunosComConta fica a null e a lista/atalho não filtram nada (falha
  // aberta, de propósito, para um erro de rede não esconder tudo). Um clique
  // nessa janela pode ter selecionado alguém sem conta antes do filtro chegar
  // — assim que a resposta real chega, remove da seleção quem não pertencer
  // ao conjunto confirmado, independentemente de como lá entrou.
  useEffect(() => {
    if (examAlunosComConta === null) return;
    setSelectedExamStudents((prev) => prev.filter((a) => examAlunosComConta.has(a.id)));
  }, [examAlunosComConta]);

  // 3. HANDLERS
  const handleValidarEntrada = async (presencaId: string) => {
    const { error } = await supabase.from('diario_bordo').update({ status: 'validado' }).eq('id', presencaId);
    if (!error) fetchDados();
    else showError('Erro ao validar entrada: ' + error.message);
  };

  const handleRejeitarEntrada = async (presencaId: string) => {
    if (!await confirmar({ titulo: 'Rejeitar entrada', mensagem: 'O aluno não está no centro?', confirmarTexto: 'Rejeitar entrada', perigo: true })) return;
    const { error } = await supabase.from('diario_bordo').delete().eq('id', presencaId);
    if (!error) fetchDados();
    else showError('Erro ao rejeitar entrada: ' + error.message);
  };

  const handleWhatsApp = async (presencaId: string, telefone: string, nome: string, tipo: 'entrada' | 'saida') => {
    if (!telefone) { showError(`${nome} não tem telefone do encarregado registado.`); return; }
    window.open(urlWhatsApp(telefone, nome, tipo), '_blank');
    const erro = await marcarMensagemEnviada(supabase, presencaId, tipo);
    if (!erro) fetchDados();
    else showError('Erro ao registar envio de mensagem: ' + erro);
  };

  // Devolve true/false (além de continuar a atualizar o ecrã) para a Lista do
  // Dia poder encadear a abertura do WhatsApp só quando a saída é mesmo
  // confirmada — o modo individual continua a ignorar o valor devolvido.
  const handleDarSaida = async (presencaId: string): Promise<boolean> => {
    if (!await confirmar({ titulo: 'Marcar saída', mensagem: 'Confirmar saída física?', confirmarTexto: 'Marcar saída' })) return false;
    const { error } = await supabase.from('diario_bordo').update({ saida: new Date().toISOString() }).eq('id', presencaId);
    if (!error) { fetchDados(); return true; }
    showError('Erro ao registar saída: ' + error.message);
    return false;
  };

  const handleManualCheckIn = async (aluno: any) => {
    if (!selectedSubject) return showError('Seleciona a disciplina primeiro.');
    if (alunosEmCheckin.has(aluno.id)) return;

    setAlunosEmCheckin(prev => new Set(prev).add(aluno.id));
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const centro_id = user?.app_metadata?.centro_id;
      if (!centro_id) throw new Error('Não foi possível obter o centro.');

      const { data, error } = await supabase.from('diario_bordo').insert({
        aluno_id: aluno.id,
        subject_id: selectedSubject.id,
        subject_name: selectedSubject.name,
        sala_id: selectedSubject.sala_id,
        entrada: new Date().toISOString(),
        status: 'validado',
        centro_id,
      }).select().single();
      if (error) throw error;

      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
      setToastCheckin({ nome: aluno.nome, disciplina: selectedSubject.name, registoId: data.id });
      toastTimeoutRef.current = setTimeout(() => setToastCheckin(null), 3000);

      fetchDados();
    } catch (error: any) {
      showError('Erro ao fazer check-in: ' + error.message);
    } finally {
      setAlunosEmCheckin(prev => {
        const next = new Set(prev);
        next.delete(aluno.id);
        return next;
      });
    }
  };

  const handleUndoCheckin = async (registoId: string) => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToastCheckin(null);
    const { error } = await supabase.from('diario_bordo').delete().eq('id', registoId);
    if (error) showError('Erro ao desfazer: ' + error.message);
    fetchDados();
  };

  const handleCloseCheckinModal = () => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setIsModalOpen(false);
    setSelectedSubject(null);
    setSearchQuery('');
    setMostrarOutros(false);
    setToastCheckin(null);
    fetchDados();
  };

  const toggleExamStudent = (aluno: any) => {
    setSelectedExamStudents((prev) =>
      prev.some((s) => s.id === aluno.id) ? prev.filter((s) => s.id !== aluno.id) : [...prev, aluno]
    );
  };

  const handleAdicionarAnoInteiro = () => {
    // Verificação ainda a decorrer: não deixa adicionar ninguém às cegas
    // (o botão já fica desativado na UI, isto é defesa a mais).
    if (!examAnoInteiro || examAlunosComConta === null) return;
    const anoNum = parseInt(examAnoInteiro);
    const doAno = alunos.filter((a) =>
      a.ano_escolar === anoNum &&
      a.ativo !== false &&
      examAlunosComConta.has(a.id)
    );
    setSelectedExamStudents((prev) => {
      const idsExistentes = new Set(prev.map((s) => s.id));
      const novos = doAno.filter((a) => !idsExistentes.has(a.id));
      return [...prev, ...novos];
    });
  };

  const fecharModalExame = () => {
    setIsExamModalOpen(false);
    setSelectedExamStudents([]);
    setExamSearchQuery('');
    setExamAnoInteiro('');
    setExamSubject('');
    setExamTopics('');
    setExamDate('');
    setExamAlunosComConta(null);
  };

  const handleCreateExam = async () => {
    if (selectedExamStudents.length === 0 || !examSubject || !examDate) {
      showError('Escolhe pelo menos um aluno, a disciplina e a data.');
      return;
    }
    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) {
      showError('Não foi possível identificar o centro. Recarrega a página e tenta novamente.');
      return;
    }
    setIsSubmitting(true);
    try {
      const idsSelecionados = selectedExamStudents.map((a) => a.id);
      const topicsFinal = examTopics.trim() || null;

      // Testes já existentes para os mesmos alunos, disciplina e data: atualiza
      // em vez de duplicar. Matéria conta como valor a substituir, não como
      // parte da chave — só disciplina + dia decidem se é "o mesmo teste".
      const { data: existentes, error: errExistentes } = await supabase
        .from('exams')
        .select('id, aluno_id')
        .eq('centro_id', centro_id)
        .eq('subject_name', examSubject)
        .eq('date', examDate)
        .in('aluno_id', idsSelecionados);

      if (errExistentes) {
        showError('Erro ao verificar testes existentes: ' + errExistentes.message);
        return;
      }

      const existenteIdPorAluno = new Map((existentes || []).map((e) => [e.aluno_id, e.id]));

      // Cada aluno é uma operação independente (insert ou update). Isto é
      // deliberado: um aluno sem conta de Auth (exams.aluno_id exige uma —
      // ver verificar-alunos-auth) nunca deve derrubar o lote inteiro, só a
      // linha dele falha. O picker (Fase 2) já os esconde, mas isto continua
      // a proteger contra qualquer falha individual imprevista.
      const resultados = await Promise.allSettled(
        selectedExamStudents.map(async (aluno) => {
          const existenteId = existenteIdPorAluno.get(aluno.id);
          if (existenteId) {
            const { error } = await supabase
              .from('exams')
              .update({ subject_name: examSubject, topics: topicsFinal, date: examDate })
              .eq('id', existenteId);
            if (error) throw new Error(error.message);
            return 'atualizado' as const;
          }
          const { error } = await supabase.from('exams').insert({
            aluno_id: aluno.id,
            subject_name: examSubject,
            topics: topicsFinal,
            date: examDate,
            centro_id,
          });
          if (error) throw new Error(error.message);
          return 'criado' as const;
        })
      );

      let criados = 0;
      let atualizados = 0;
      const falhas: string[] = [];
      resultados.forEach((resultado, i) => {
        if (resultado.status === 'fulfilled') {
          if (resultado.value === 'criado') criados++;
          else atualizados++;
        } else {
          falhas.push(selectedExamStudents[i].nome);
        }
      });

      const partesSucesso: string[] = [];
      if (criados > 0) partesSucesso.push(`${criados} ${pl(criados, 'novo', 'novos')}`);
      if (atualizados > 0) partesSucesso.push(`${atualizados} ${pl(atualizados, 'atualizado', 'atualizados')}`);

      if (falhas.length === 0) {
        showSuccess(`Teste agendado: ${partesSucesso.join(', ')}.`);
        fecharModalExame();
      } else {
        const prefixo = partesSucesso.length > 0 ? `${partesSucesso.join(', ')}; ` : '';
        showError(`${prefixo}${falhas.length} falharam (${falhas.join(', ')}) — provavelmente sem conta de acesso associada.`);
      }
      fetchDados();
    } finally {
      setIsSubmitting(false);
    }
  };

  const diaSemanaAtual = new Date().getDay();
  const checkinsAtivosIds = new Set(presencas.filter(p => p.status === 'validado').map(p => p.aluno_id));
  // Restrição por ano: se a disciplina escolhida tiver anos definidos, esconde
  // os alunos cujo ano_escolar não está na lista (incluindo alunos sem ano).
  const anoPermitido = (ano?: number | null) => {
    const aa = selectedSubject?.anos_aplicaveis;
    return !aa || aa.length === 0 || (ano != null && aa.includes(ano));
  };
  const alunosFiltrados = alunos.filter(a => a.nome.toLowerCase().includes(searchQuery.toLowerCase()) && anoPermitido(a.ano_escolar));
  const alunosDoDia = alunosFiltrados.filter(a => a.aluno_horarios?.some((h: any) => h.dia_semana === diaSemanaAtual));
  const outrosAlunos = alunosFiltrados.filter(a => !a.aluno_horarios?.some((h: any) => h.dia_semana === diaSemanaAtual));
  const alunosFiltradosExame = alunos.filter(a =>
    a.ativo !== false &&
    a.nome.toLowerCase().includes(examSearchQuery.toLowerCase()) &&
    (examAlunosComConta === null || examAlunosComConta.has(a.id))
  );
  // Disciplinas comuns a todos os anos dos alunos selecionados — sem alunos
  // selecionados ainda, mostra tudo (nada para restringir).
  const disciplinasComunsExame = disciplinasComuns(subjects, selectedExamStudents.map((a) => a.ano_escolar));
  const semDisciplinaComum = selectedExamStudents.length > 0 && disciplinasComunsExame.length === 0;

  // Se a seleção de alunos mudar e a disciplina já escolhida deixar de ser
  // comum a todos, reinicia — nunca deixa confirmar um teste inválido para
  // algum dos alunos selecionados.
  useEffect(() => {
    if (examSubject && !disciplinasComunsExame.some((s: any) => s.name === examSubject)) {
      setExamSubject('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedExamStudents]);

  const renderAlunoCheckinRow = (aluno: any) => {
    const jaPresente = checkinsAtivosIds.has(aluno.id);
    const aProcessar = alunosEmCheckin.has(aluno.id);
    return (
      <div key={aluno.id} className="w-full p-3 bg-page/50 border border-border rounded-[10px] flex items-center gap-3">
        <div className="w-10 h-10 rounded-[10px] bg-raised flex items-center justify-center font-semibold text-success shrink-0">
          <AvatarAluno valor={aluno.avatar_url} nome={aluno.nome} urls={avatares.urls} className="w-full h-full object-cover rounded-[10px]" />
        </div>
        <p className="font-semibold text-sm flex-1 truncate">{aluno.nome}</p>
        <button
          disabled={jaPresente || aProcessar || !selectedSubject}
          onClick={() => handleManualCheckIn(aluno)}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors duration-150 shrink-0 disabled:opacity-40 ${jaPresente ? 'bg-success text-on-success' : 'bg-accent-soft text-accent hover:bg-accent hover:text-on-accent'}`}
        >
          {aProcessar ? <Loader2 className="animate-spin" size={14} /> : jaPresente ? 'Presente' : 'Check-in'}
        </button>
      </div>
    );
  };

  const salasStatus = salas.map(sala => {
    const count = presencas.filter(p => p.sala_id === sala.id).length;
    const percentage = sala.capacidade > 0 ? (count / sala.capacidade) * 100 : 0;
    return { ...sala, count, percentage };
  });
  // Quem está no centro mas não tem sala (a lotação por sala não os conta).
  const semSalaAgora = presencas.filter(p => !salas.some(sala => sala.id === p.sala_id)).length;

  const avatares = useAvataresAssinados(alunos.map((a) => a.avatar_url));

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>;

  const tituloHoje = (() => {
    const txt = format(new Date(`${getHojeLisboa()}T00:00:00`), "EEEE, d 'de' MMMM", { locale: pt });
    return txt.charAt(0).toUpperCase() + txt.slice(1);
  })();

  return (
    <main className={`min-h-screen bg-page p-4 md:p-8 text-primary font-sans relative transition-colors duration-150 ${isSubmitting ? 'pointer-events-none opacity-60' : ''}`}>
      
      {errorMsg && (
        <div className="bg-warning-bg border border-warning/20 p-4 rounded-[10px] mb-6 text-warning text-xs font-semibold flex items-center gap-2">
            <AlertTriangle size={16} /> {errorMsg}
        </div>
      )}

      <header className="mb-10 flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
        <div className="flex items-center gap-3 max-w-full">
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">{tituloHoje}</h1>
        </div>
        
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {modoPresencas === 'individual' && (
            <button onClick={() => setIsModalOpen(true)} className="bg-accent hover:bg-accent-hover text-on-accent px-6 py-3 rounded-lg font-medium whitespace-nowrap flex items-center gap-2 transition-colors duration-150">
              <UserPlus size={20} /> Entrada manual
            </button>
          )}

          <Link href="/admin/salas" className="bg-surface hover:bg-raised text-secondary px-5 py-3 rounded-[10px] font-semibold whitespace-nowrap flex items-center gap-2 border border-border transition-colors duration-150">
            <MapPin size={18} /> Gestão de salas
          </Link>

          <button onClick={fetchDados} className="min-h-11 px-4 bg-surface rounded-lg border border-field-border text-secondary text-[15px] font-medium whitespace-nowrap flex items-center gap-2 hover:text-accent hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <RefreshCw size={18} aria-hidden="true" /> Atualizar
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <TurnoHojeCard showError={showError} showSuccess={showSuccess} />

          <AtividadesHoje papel={papel} showError={showError} showSuccess={showSuccess} />

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 className="font-serif font-semibold text-lg text-primary">
              <BotaoTituloLista aberta={listaCentroAberta} alternar={alternarListaCentro} controla="lista-no-centro">
                No centro agora · {modoPresencas === 'lista_dia' && resumoLista ? resumoLista.naSala : presencas.length}
              </BotaoTituloLista>
            </h2>
            {(papel === 'admin' || papel === 'secretaria') && (
              <SaidaTodosAlunos
                presentes={new Set(presencas.map((p) => p.aluno_id)).size}
                onAtualizar={fetchDados}
                showError={showError}
                showSuccess={showSuccess}
              />
            )}
          </div>

          <div id="lista-no-centro" hidden={!listaCentroAberta} className="space-y-4">
          {modoPresencas === 'lista_dia' ? (
            <ListaDoDiaPresencas
              alunos={alunos}
              presencasAbertas={presencas}
              diarioHoje={diarioHoje}
              isSubmitting={isSubmitting}
              fetchDados={fetchDados}
              showError={showError}
              showSuccess={showSuccess}
              handleWhatsApp={handleWhatsApp}
              handleDarSaida={handleDarSaida}
              handleRejeitarEntrada={handleRejeitarEntrada}
              valorDiaForaHorario={valorDiaForaHorario}
              papel={papel}
              onTotalEsperados={setResumoLista}
            />
          ) : presencas.length === 0 ? (
            <div className="bg-surface border border-border p-20 rounded-[10px] text-center opacity-50">
              Ainda ninguém entrou hoje.
            </div>
          ) : (
            presencas.map((p) => {
              const aluno = Array.isArray(p.alunos) ? p.alunos[0] : p.alunos;
              const diaAtual = new Date().getDay(); 
              const diaContratado = aluno?.aluno_horarios?.some((h: any) => h.dia_semana === diaAtual);
              const estaValidado = p.status === 'validado';
              const nomeSala = salas.find(s => s.id === p.sala_id)?.nome || 'Sem sala';
              const corBase = !diaContratado ? 'bg-danger' : (estaValidado ? 'bg-success' : 'bg-accent');

              return (
                <div key={p.id} className={`bg-surface border ${!diaContratado ? 'border-danger' : (estaValidado ? 'border-success/40' : 'border-border')} p-5 rounded-[10px] flex flex-col md:flex-row items-center justify-between transition-colors duration-150 gap-4`}>
                  <div className="flex items-center gap-4 w-full md:w-auto">
                  <div className={`w-14 h-14 shrink-0 rounded-[10px] flex items-center justify-center text-xl font-semibold border border-border/50 ${corBase} ${!diaContratado ? 'text-on-danger' : (estaValidado ? 'text-on-success' : 'text-on-accent')}`}>
                    <AvatarAluno valor={aluno?.avatar_url} nome={aluno?.nome} urls={avatares.urls} className="w-full h-full object-cover rounded-[10px]" />
                  </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-semibold text-[15px]">{aluno?.nome}</h3>
                        {!diaContratado && <span className="bg-danger text-on-danger text-xs px-2 py-0.5 rounded-full font-medium">Fora de horário</span>}
                      </div>
                      <p className="text-xs text-secondary font-medium">
                        {p.subject_name || 'Sessão livre'} • <span className="inline-block first-letter:uppercase">{nomeSala}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 sm:gap-4 w-full md:w-auto justify-between sm:justify-start">
                    <div className="text-right mr-2">
                      <p className="text-accent tabular-nums font-semibold text-lg">
                        {new Date(p.entrada).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 bg-page p-1.5 rounded-[10px] border border-border">
                        <button disabled={isSubmitting} onClick={() => safeAction(() => handleValidarEntrada(p.id))} className={`${estaValidado ? 'bg-success text-on-success' : 'bg-success-bg text-success'} p-2.5 rounded-lg transition-colors duration-150 min-w-14 disabled:opacity-50`}>
                          {isSubmitting && !estaValidado ? <Loader2 className="animate-spin mx-auto" size={16} /> : <CheckCircle2 size={16} className="mx-auto" />}
                          <span className="text-[13px] font-normal block mt-1">{estaValidado ? 'Aceite' : 'Aceitar'}</span>
                        </button>
                        <button disabled={isSubmitting} onClick={() => safeAction(() => handleWhatsApp(p.id, aluno?.telefone_encarregado, aluno?.nome, 'entrada'))} className={`${p.msg_in_enviada ? 'bg-accent text-on-accent' : 'bg-accent-soft text-accent'} p-2.5 rounded-lg transition-colors duration-150 min-w-14 relative disabled:opacity-50`}>
                          <MessageCircle size={16} className="mx-auto" />
                          <span className="text-[13px] font-normal block mt-1">{p.msg_in_enviada ? 'Enviada' : 'Avisar entrada'}</span>
                          {p.msg_in_enviada && <CheckCircle2 size={10} className="absolute top-1 right-1" />}
                        </button>
                        <button disabled={isSubmitting} onClick={() => safeAction(() => handleWhatsApp(p.id, aluno?.telefone_encarregado, aluno?.nome, 'saida'))} className={`${p.msg_out_enviada ? 'bg-accent text-on-accent' : 'bg-info-bg text-info'} p-2.5 rounded-lg transition-colors duration-150 min-w-14 relative disabled:opacity-50`}>
                          <MessageCircle size={16} className="mx-auto" />
                          <span className="text-[13px] font-normal block mt-1">{p.msg_out_enviada ? 'Enviada' : 'Avisar saída'}</span>
                          {p.msg_out_enviada && <CheckCircle2 size={10} className="absolute top-1 right-1" />}
                        </button>
                        <button disabled={isSubmitting} onClick={() => safeAction(() => handleRejeitarEntrada(p.id))} aria-label="Rejeitar entrada" title="Rejeitar entrada" className="bg-surface text-secondary hover:bg-danger hover:text-on-danger min-h-11 min-w-11 flex items-center justify-center rounded-lg transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                          {isSubmitting ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <LogOut size={16} aria-hidden="true" />}
                        </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
          </div>
        </div>

        <aside className="space-y-8" aria-label="Resumo do dia">
          <section>
            <p className="text-sm text-secondary">Na sala agora</p>
            <p className="font-serif font-semibold text-[56px] leading-none text-accent tabular-nums mt-1" data-testid="na-sala-agora">{modoPresencas === 'lista_dia' && resumoLista ? resumoLista.naSala : presencas.length}</p>
            {modoPresencas === 'lista_dia' && resumoLista && (
              <p className="text-sm text-secondary mt-2">de {resumoLista.esperadosHoje} esperados</p>
            )}
          </section>

          <section className="bg-surface border border-border rounded-[10px]">
            <h2 className="font-serif font-semibold text-lg px-5 pt-5 pb-3">Lotação das salas</h2>
            {salasStatus.length === 0 ? (
              <p className="px-5 pb-5 text-sm text-secondary">
                Ainda não há salas. Cria-as em{' '}
                <Link href="/admin/salas" className="text-accent font-medium underline underline-offset-2">Gestão de salas</Link>
                {' '}para veres a lotação aqui.
              </p>
            ) : (
              <ul className="divide-y divide-divider border-t border-divider">
                {salasStatus.map(sala => (
                  <li key={sala.id} className="px-5 py-3.5 space-y-2">
                    <div className="flex justify-between items-baseline gap-3 text-sm">
                      <span className="font-medium inline-block first-letter:uppercase">{sala.nome}</span>
                      <span className="text-secondary tabular-nums shrink-0">{sala.count} / {sala.capacidade}</span>
                    </div>
                    <div className="w-full bg-raised rounded-full h-1.5 overflow-hidden">
                      <div className="h-full bg-accent" style={{ width: `${sala.percentage}%` }}></div>
                    </div>
                  </li>
                ))}
                {semSalaAgora > 0 && (
                  <li data-testid="lotacao-sem-sala" className="px-5 py-3.5 flex justify-between items-baseline gap-3 text-sm">
                    <span className="font-medium">Sem sala</span>
                    <span className="text-secondary tabular-nums shrink-0">{semSalaAgora}</span>
                  </li>
                )}
              </ul>
            )}
          </section>

          <section className="bg-surface border border-border rounded-[10px]">
            <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
              {proximosTestes.length > 0 ? (
                <h2 className="font-serif font-semibold text-lg">
                  <BotaoTituloLista aberta={listaTestesAberta} alternar={alternarListaTestes} controla="lista-proximos-testes">
                    Próximos testes · {proximosTestes.length}
                  </BotaoTituloLista>
                </h2>
              ) : (
                <h2 className="font-serif font-semibold text-lg">Próximos testes</h2>
              )}
              {proximosTestes.length > 0 && (
                <button onClick={() => setIsExamModalOpen(true)} aria-label="Marcar teste" className="min-h-11 min-w-11 -my-2 -mr-2 flex items-center justify-center text-secondary hover:text-accent rounded-lg transition-colors duration-150">
                  <Plus size={18} aria-hidden="true" />
                </button>
              )}
            </div>
            {proximosTestes.length === 0 ? (
              <p className="px-5 pb-5 text-sm text-secondary">
                Sem testes nos próximos 7 dias.{' '}
                <button onClick={() => setIsExamModalOpen(true)} className="text-accent font-medium underline underline-offset-2">Marcar teste</button>
              </p>
            ) : (
              <ul id="lista-proximos-testes" hidden={!listaTestesAberta} className="divide-y divide-divider border-t border-divider">
                {proximosTestes.map(ex => (
                  <li key={ex.id} className="px-5 py-3.5">
                    <p className="text-[15px] font-semibold leading-snug break-words">{ex.alunos?.nome}</p>
                    <p className="text-[13px] text-secondary mt-0.5">Teste de {ex.subject_name} · {dataPorExtenso(ex.date)}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      {/* --- MODAIS --- */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-page/80">
          <div className="bg-surface border border-border w-full max-w-lg rounded-[10px] shadow-[0_8px_24px_rgba(36,31,24,0.12)] p-6 transition-opacity duration-150 motion-reduce:transition-none max-h-[85vh] flex flex-col">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-serif font-semibold text-lg">Check-in manual</h3>
              <button onClick={handleCloseCheckinModal}><X size={20}/></button>
            </div>

            <select
              value={selectedSubject?.id || ''}
              onChange={(e) => setSelectedSubject(subjects.find(s => String(s.id) === e.target.value) || null)}
              className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] font-semibold text-primary mb-3"
            >
              <option value="">Disciplina...</option>
              {subjects.map(sub => (<option key={sub.id} value={sub.id}>{sub.name}</option>))}
            </select>

            <div className="relative mb-4">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-secondary" size={20} />
              <input autoFocus placeholder="Procurar aluno..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full bg-surface border border-field-border p-4 pl-12 rounded-lg focus:border-success transition-colors duration-150 font-semibold" />
            </div>

            <div className="overflow-y-auto space-y-5 flex-1">
              <div className="space-y-2">
                <p className="text-[13px] font-normal text-secondary px-1">Alunos do dia</p>
                {alunosDoDia.length === 0 ? (
                  <p className="text-xs text-secondary px-1">Nenhum aluno com aulas hoje.</p>
                ) : alunosDoDia.map(renderAlunoCheckinRow)}
              </div>

              <div className="space-y-2">
                <button onClick={() => setMostrarOutros(v => !v)} className="w-full flex items-center justify-between px-1 py-2 text-sm font-medium text-secondary">
                  <span>Outros alunos ({outrosAlunos.length})</span>
                  {mostrarOutros ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {mostrarOutros && outrosAlunos.map(renderAlunoCheckinRow)}
              </div>
            </div>
          </div>

          {toastCheckin && (
            <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] bg-surface border border-success/40 rounded-[10px] shadow-[0_8px_24px_rgba(36,31,24,0.12)] px-5 py-4 flex items-center gap-4 animate-in slide-in-from-bottom duration-150">
              <p className="text-sm font-semibold text-success flex items-center gap-1.5"><CheckCircle2 size={16} className="shrink-0" /> {toastCheckin.nome} — {toastCheckin.disciplina}</p>
              <button onClick={() => handleUndoCheckin(toastCheckin.registoId)} className="flex items-center gap-1 text-sm font-medium text-secondary hover:text-primary transition-colors duration-150 shrink-0">
                <Undo2 size={14} /> Desfazer
              </button>
            </div>
          )}
        </div>
      )}

      {isExamModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-page/80">
          <div className="bg-surface border border-border w-full max-w-lg rounded-[10px] shadow-[0_8px_24px_rgba(36,31,24,0.12)] p-6 transition-opacity duration-150 motion-reduce:transition-none max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6"><h3 className="font-serif font-semibold text-lg">Agendar teste</h3><button onClick={fecharModalExame}><X size={20}/></button></div>

            <div className="space-y-4">
              {/* ATALHO: ADICIONAR ANO ESCOLAR INTEIRO */}
              <div className="flex items-center gap-2">
                <select value={examAnoInteiro} onChange={(e) => setExamAnoInteiro(e.target.value)} className="flex-1 bg-surface border border-field-border p-3 rounded-lg text-sm font-semibold text-primary">
                  <option value="">Ano escolar...</option>
                  {[...Array(12)].map((_, i) => <option key={i + 1} value={i + 1}>{i + 1}.º ano</option>)}
                </select>
                <button type="button" onClick={handleAdicionarAnoInteiro} disabled={!examAnoInteiro || examAlunosComConta === null} className="px-4 py-3 bg-warning-bg text-warning font-medium text-xs rounded-lg disabled:opacity-40 whitespace-nowrap">
                  Adicionar ano inteiro
                </button>
              </div>

              {/* PESQUISA + CHECKLIST DE ALUNOS */}
              <div className="relative">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-secondary" size={20} />
                <input autoFocus placeholder="Pesquisar aluno..." value={examSearchQuery} onChange={(e) => setExamSearchQuery(e.target.value)} className="w-full bg-surface border border-field-border p-4 pl-12 rounded-lg focus:border-warning font-semibold" />
              </div>
              <div className="max-h-48 overflow-y-auto space-y-2 border border-border rounded-[10px] p-2">
                {examAlunosComConta === null ? (
                  <p className="text-xs text-secondary text-center py-4">A verificar contas de acesso...</p>
                ) : alunosFiltradosExame.length === 0 ? (
                  <p className="text-xs text-secondary text-center py-4">Nenhum aluno encontrado.</p>
                ) : (
                  alunosFiltradosExame.map((aluno) => {
                    const selecionado = selectedExamStudents.some((s) => s.id === aluno.id);
                    return (
                      <button
                        key={aluno.id}
                        type="button"
                        onClick={() => toggleExamStudent(aluno)}
                        className={`w-full p-3 rounded-lg flex items-center gap-3 transition-colors duration-150 ${selecionado ? 'bg-warning-bg border border-warning/40' : 'bg-page/50 border border-transparent hover:border-warning/30'}`}
                      >
                        <div className="w-9 h-9 rounded-[10px] bg-raised flex items-center justify-center font-semibold text-warning text-sm shrink-0">
                          <AvatarAluno valor={aluno.avatar_url} nome={aluno.nome} urls={avatares.urls} className="w-full h-full object-cover rounded-[10px]" />
                        </div>
                        <p className="font-semibold text-sm text-left flex-1">{aluno.nome}</p>
                        <span className="text-xs font-semibold text-secondary shrink-0">{aluno.ano_escolar}º</span>
                        {selecionado && <CheckCircle2 size={16} className="text-warning shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>
              {selectedExamStudents.length > 0 && (
                <p className="text-[13px] font-normal text-warning">{selectedExamStudents.length} {pl(selectedExamStudents.length, 'aluno selecionado', 'alunos selecionados')}</p>
              )}

              <select value={examSubject} onChange={(e) => setExamSubject(e.target.value)} disabled={semDisciplinaComum} className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] font-semibold text-primary disabled:opacity-50">
                <option value="">Disciplina...</option>
                {disciplinasComunsExame.map(sub => (<option key={sub.id} value={sub.name}>{sub.name}</option>))}
              </select>
              {semDisciplinaComum && (
                <p className="text-danger text-xs font-medium bg-danger-bg border border-danger/20 px-4 py-3 rounded-md">
                  Os alunos selecionados não têm disciplinas em comum — escolhe alunos do mesmo ano.
                </p>
              )}

              <textarea
                value={examTopics}
                onChange={(e) => setExamTopics(e.target.value)}
                placeholder="Matéria (opcional)"
                rows={2}
                className="w-full bg-surface border border-field-border p-4 rounded-lg font-semibold text-primary resize-none"
              />

              <div className="relative">
                <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 text-secondary" size={18} />
                <CampoData
                  value={examDate}
                  onChange={(e) => setExamDate(e.target.value)}
                  className="w-full bg-surface border border-field-border p-4 pl-12 rounded-lg font-semibold text-primary"
                />
              </div>
            </div>

            <button
              onClick={handleCreateExam}
              disabled={isSubmitting || selectedExamStudents.length === 0 || !examDate || !examSubject || semDisciplinaComum}
              className="w-full mt-6 bg-accent hover:bg-accent-hover text-on-accent p-5 rounded-lg font-medium disabled:opacity-50"
            >
              Confirmar agendamento{selectedExamStudents.length > 1 ? ` (${selectedExamStudents.length} alunos)` : ''}
            </button>
          </div>
        </div>
      )}

      {dialogoConfirmar}
      <StatusToast toast={toast} offset />
    </main>
      );
}