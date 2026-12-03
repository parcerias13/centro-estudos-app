'use client';

import { useState, useEffect, Suspense } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import EstadoAlunoModal from '../EstadoAlunoModal';
import EtiquetaEstado from '../EtiquetaEstado';
import { estadoDoAluno, type RespostaEstado } from '@/lib/estadoAluno';
import { ehEmailFachada, usernameSemSufixo } from '@/lib/username';
import { BUCKET_AVATARES, TIPOS_IMAGEM_PERMITIDOS, ACCEPT_AVATAR, construirCaminhoAvatar, caminhoDoAvatar } from '@/lib/avataresAlunos';
import { useAvataresAssinados } from '@/lib/useAvataresAssinados';
import { ArrowLeft, Save, Loader2, UserCheck, ShieldAlert, ToggleLeft, ToggleRight, Calendar, Camera, BrainCircuit, Baby, Smartphone, Phone, GraduationCap, Mail, DollarSign, KeyRound, Eye, EyeOff, RefreshCw, FileText, MapPin, School, Users2, Trash2, Copy } from 'lucide-react';

function EditarAlunoContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const studentId = searchParams.get('id');
  const { toast, showError, showSuccess } = useStatusToast();

  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [erro, setErro] = useState('');

  // Reset password inline
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [novaPassword, setNovaPassword] = useState('');
  const [showNovaPassword, setShowNovaPassword] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState(false);

  // Gerar código dos encarregados inline — independente da password
  const [showGerarCodigo, setShowGerarCodigo] = useState(false);
  const [codigoGerado, setCodigoGerado] = useState<string | null>(null);
  const [gerandoCodigo, setGerandoCodigo] = useState(false);
  const [codigoError, setCodigoError] = useState<string | null>(null);

  // 1. DADOS PESSOAIS
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [telefone, setTelefone] = useState(''); 
  const [emailEncarregado, setEmailEncarregado] = useState('');
  const [nifEncarregado, setNifEncarregado] = useState('');
  const [moradaEncarregado, setMoradaEncarregado] = useState('');
  const [telemovelAluno, setTelemovelAluno] = useState('');
  const [dataNascimento, setDataNascimento] = useState('');
  const [anoEscolar, setAnoEscolar] = useState('');
  const [escola, setEscola] = useState('');
  const [turma, setTurma] = useState('');
  const [mensalidadeBase, setMensalidadeBase] = useState(''); // NOVO: Valor fixo
  // Modalidade: Sala de Estudo por defeito — traduzida em sala_estudo/
  // faz_explicacoes só no envio (nunca as duas false, a API também valida isto).
  const [modalidade, setModalidade] = useState<'sala_estudo' | 'so_explicacoes' | 'ambos'>('sala_estudo');
  const [saidaAutorizada, setSaidaAutorizada] = useState(false);
  // Estado (ativo/inativo/apagado): só se muda pela rota /api/admin/estado-aluno.
  const [estadoAluno, setEstadoAluno] = useState<{ ativo: boolean; inativo_desde: string | null; apagado_em: string | null }>({ ativo: true, inativo_desde: null, apagado_em: null });
  const [role, setRole] = useState<string | null>(null);
  const [acaoEstado, setAcaoEstado] = useState<'desativar' | 'reativar' | 'apagar' | null>(null);
  const eProfessor = role === 'professor';
  const [consentimentoIa, setConsentimentoIa] = useState(false);
  const [usaApp, setUsaApp] = useState(true);
  // Guarda só o CAMINHO no bucket "avatares" (nunca um URL). Um valor antigo
  // (URL público completo) que não se consiga normalizar fica tal e qual,
  // em vez de se perder — não há preview nem assinatura possível, mas o
  // "Guardar" não apaga o que já lá estava sem o utilizador tocar na foto.
  const [avatarCaminho, setAvatarCaminho] = useState<string | null>(null);
  const [avatarComErro, setAvatarComErro] = useState(false);

  const [diasSelecionados, setDiasSelecionados] = useState<number[]>([]);

  const avataresPreview = useAvataresAssinados(avatarCaminho ? [avatarCaminho] : []);
  const avatarPreviewUrl = avatarCaminho ? avataresPreview.urls.get(avatarCaminho) : undefined;

  const diasSemana = [
    { id: 1, label: 'Segunda' }, { id: 2, label: 'Terça' }, { id: 3, label: 'Quarta' },
    { id: 4, label: 'Quinta' }, { id: 5, label: 'Sexta' }, { id: 6, label: 'Sábado' }
  ];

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

  useEffect(() => {
    if (studentId) carregarDados();
  }, [studentId]);

  const eMaiorDe13 = () => {
    if (!dataNascimento) return false;
    const hoje = new Date();
    const nascimento = new Date(dataNascimento);
    let idade = hoje.getFullYear() - nascimento.getFullYear();
    const m = hoje.getMonth() - nascimento.getMonth();
    if (m < 0 || (m === 0 && hoje.getDate() < nascimento.getDate())) idade--;
    return idade >= 13;
  };

  const carregarDados = async () => {
    const { data: aluno, error: errAluno } = await supabase
      .from('alunos')
      .select('nome, email, telefone_encarregado, email_encarregado, telemovel_aluno, data_nascimento, ano_escolar, escola, turma, sala_estudo, faz_explicacoes, saida_autorizada, ativo, inativo_desde, apagado_em, consentimento_ia, usa_app, avatar_url')
      .eq('id', studentId)
      .single();

    // Mensalidade, NIF e morada vivem em alunos_faturacao — um aluno sem
    // linha ali (nunca editado ainda) entra no formulário como mensalidade 0
    // e NIF/morada vazios, nunca um erro.
    // O professor não lê nem escreve faturação (RLS de alunos_faturacao).
    const { data: { user: sessao } } = await supabase.auth.getUser();
    const papelAtual = sessao?.app_metadata?.role?.toLowerCase() ?? null;
    setRole(papelAtual);
    const { data: faturacao } = papelAtual === 'professor'
      ? { data: null }
      : await supabase
        .from('alunos_faturacao')
        .select('mensalidade_base, nif_encarregado, morada_encarregado')
        .eq('aluno_id', studentId)
        .maybeSingle();

    if (errAluno) {
      setErro('Não foi possível carregar os dados.');
    } else if (aluno) {
      setNome(aluno.nome || '');
      setEmail(aluno.email || '');
      setTelefone(aluno.telefone_encarregado || '');
      setEmailEncarregado(aluno.email_encarregado || '');
      setNifEncarregado(faturacao?.nif_encarregado || '');
      setMoradaEncarregado(faturacao?.morada_encarregado || '');
      setTelemovelAluno(aluno.telemovel_aluno || '');
      setDataNascimento(aluno.data_nascimento || '');
      // Sem fallback para um ano por defeito: se por algum motivo vier nulo,
      // o campo fica vazio e o botão de gravar bloqueado até o admin escolher.
      setAnoEscolar(aluno.ano_escolar != null ? aluno.ano_escolar.toString() : '');
      setEscola(aluno.escola || '');
      setTurma(aluno.turma || '');
      setMensalidadeBase(faturacao?.mensalidade_base != null ? faturacao.mensalidade_base.toString() : '0');
      const salaEstudoCarregada = aluno.sala_estudo ?? true;
      const explicacoesCarregadas = aluno.faz_explicacoes ?? false;
      setModalidade(salaEstudoCarregada && explicacoesCarregadas ? 'ambos' : explicacoesCarregadas ? 'so_explicacoes' : 'sala_estudo');
      setSaidaAutorizada(aluno.saida_autorizada || false);
      setEstadoAluno({ ativo: aluno.ativo ?? true, inativo_desde: aluno.inativo_desde ?? null, apagado_em: aluno.apagado_em ?? null });
      setConsentimentoIa(aluno.consentimento_ia || false);
      setUsaApp(aluno.usa_app ?? true);
      setAvatarCaminho(caminhoDoAvatar(aluno.avatar_url) ?? aluno.avatar_url ?? null);
    }

    const { data: horarios } = await supabase
      .from('aluno_horarios')
      .select('dia_semana')
      .eq('aluno_id', studentId);

    if (horarios) setDiasSelecionados(horarios.map(h => h.dia_semana));
    setLoading(false);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    try {
      setUploading(true);
      if (!e.target.files || e.target.files.length === 0) return;
      const file = e.target.files[0];
      const extensao = TIPOS_IMAGEM_PERMITIDOS[file.type];
      if (!extensao) {
        setErro('Tipo de imagem não permitido. Usa JPEG, PNG, WEBP ou AVIF.');
        return;
      }
      const { data: { user } } = await supabase.auth.getUser();
      const centro_id = user?.app_metadata?.centro_id;
      if (!centro_id) throw new Error('Não foi possível identificar o centro.');
      const caminho = construirCaminhoAvatar(centro_id, studentId, extensao);
      const { error: uploadError } = await supabase.storage
        .from(BUCKET_AVATARES)
        .upload(caminho, file, { upsert: true, contentType: file.type });
      if (uploadError) throw uploadError;
      setAvatarComErro(false);
      setAvatarCaminho(caminho);
    } catch (error: any) {
      setErro('Erro no upload: ' + error.message);
    } finally { setUploading(false); }
  };

  // Gera no servidor (crypto, nunca Math.random) e já aplica a nova password
  // de imediato — ao contrário do botão "Guardar", que é para quem escreve
  // uma password à mão.
  const handleGerarPassword = async () => {
    if (!confirm('A password atual deixa de funcionar e os pais ficam sem acesso até receberem a nova. Continuar?')) return;
    setResetError(null);
    setResetSuccess(false);
    setResetLoading(true);
    try {
      const res = await fetch('/api/admin/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alunoId: studentId }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setNovaPassword(body.password);
        setShowNovaPassword(true);
        setResetSuccess(true);
      } else {
        setResetError(body?.error || `Erro (${res.status}). Tenta novamente.`);
      }
    } catch (err: any) {
      setResetError(err?.message || 'Erro de rede. Tenta novamente.');
    } finally {
      setResetLoading(false);
    }
  };

  const handleResetPassword = async () => {
    setResetError(null);
    setResetSuccess(false);
    if (!novaPassword || novaPassword.length < 6) {
      setResetError('A password deve ter no mínimo 6 caracteres.');
      return;
    }
    setResetLoading(true);
    const res = await fetch('/api/admin/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alunoId: studentId, novaPassword }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      setResetSuccess(true);
      setTimeout(() => { setResetSuccess(false); setShowResetPassword(false); setNovaPassword(''); setShowNovaPassword(false); }, 3000);
    } else {
      setResetError(body?.error || `Erro (${res.status}). Tenta novamente.`);
    }
    setResetLoading(false);
  };

  const handleGerarCodigo = async (forcar = false) => {
    if (!forcar && !confirm('Vais gerar um novo código de 4 dígitos para os encarregados. Continuar?')) return;
    setCodigoError(null);
    setGerandoCodigo(true);
    try {
      const res = await fetch('/api/admin/gerar-codigo-encarregado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alunoId: studentId, ...(forcar ? { forcar: true } : {}) }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setCodigoGerado(body.codigo);
      } else if (res.status === 409 && body?.error === 'codigo_da_familia') {
        if (confirm('Os pais já escolheram o código deles. Gerar um novo apaga-o. Continuar?')) {
          await handleGerarCodigo(true);
          return;
        }
      } else {
        setCodigoError(body?.error || `Erro (${res.status}). Tenta novamente.`);
      }
    } catch (err: any) {
      setCodigoError(err?.message || 'Erro de rede. Tenta novamente.');
    } finally {
      setGerandoCodigo(false);
    }
  };

  const copiar = async (texto: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      showSuccess('Copiado.');
    } catch {
      showError('Não foi possível copiar — copia manualmente.');
    }
  };

  // Resultado de uma mudança de estado feita pela rota (nunca pelo browser).
  const aoConcluirEstado = (resposta: RespostaEstado, acao: 'desativar' | 'reativar' | 'apagar' | 'recuperar' | 'limpar') => {
    setAcaoEstado(null);
    if (resposta.aviso) showError(resposta.aviso);
    else showSuccess(acao === 'apagar' ? 'Aluno apagado.' : acao === 'desativar' ? 'Aluno desativado.' : 'Aluno reativado.');
    if (acao === 'apagar') {
      router.push('/admin/alunos');
      router.refresh();
    } else {
      carregarDados();
    }
  };

  const toggleDia = (id: number) => {
    setDiasSelecionados(prev => {
      if (prev.includes(id)) return prev.filter(d => d !== id);
      return [...prev, id];
    });
  };

  const handleUpdate = async () => {
    setErro('');
    if (!anoEscolar) {
      showError('Escolhe o ano escolar.');
      return;
    }

    const mensalidadeBruta = mensalidadeBase.trim();
    const mensalidadeNum = mensalidadeBruta === '' ? 0 : parseFloat(mensalidadeBruta);
    if (!eProfessor && (isNaN(mensalidadeNum) || mensalidadeNum < 0)) {
      showError('A mensalidade base não pode ser negativa.');
      return;
    }

    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) {
      showError('Não foi possível identificar o centro. Recarrega a página e tenta novamente.');
      return;
    }
    try {
      const { error: errUpdate } = await supabase
        .from('alunos')
        .update({
          nome,
          email,
          telefone_encarregado: telefone,
          email_encarregado: emailEncarregado,
          telemovel_aluno: telemovelAluno,
          data_nascimento: dataNascimento || null,
          ano_escolar: parseInt(anoEscolar),
          escola: escola.trim() || null,
          turma: turma.trim() || null,
          saida_autorizada: saidaAutorizada,
          consentimento_ia: eMaiorDe13() ? consentimentoIa : false,
          usa_app: usaApp,
          avatar_url: avatarCaminho,
          sala_estudo: modalidade !== 'so_explicacoes',
          faz_explicacoes: modalidade !== 'sala_estudo',
        })
        .eq('id', studentId);

      if (errUpdate) throw errUpdate;

      const { error: errFaturacao } = eProfessor ? { error: null } : await supabase
        .from('alunos_faturacao')
        .upsert(
          {
            aluno_id: studentId,
            centro_id,
            mensalidade_base: mensalidadeNum,
            nif_encarregado: nifEncarregado.trim() || null,
            morada_encarregado: moradaEncarregado.trim() || null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'aluno_id' }
        );

      if (errFaturacao) {
        showError('Dados pessoais e escolares gravados, mas a faturação (mensalidade, NIF, morada) falhou: ' + errFaturacao.message);
        return;
      }

      const { error: erroDeleteHorarios } = await supabase.from('aluno_horarios').delete().eq('aluno_id', studentId);
      if (erroDeleteHorarios) {
        showError('Erro ao atualizar horário: ' + erroDeleteHorarios.message);
        return;
      }
      const novosHorarios = diasSelecionados.map(dia => ({ aluno_id: studentId, dia_semana: dia, centro_id }));
      const { error: erroInsertHorarios } = await supabase.from('aluno_horarios').insert(novosHorarios);
      if (erroInsertHorarios) {
        showError('Erro ao gravar novo horário: ' + erroInsertHorarios.message);
        return;
      }

      router.push('/admin/alunos');
      router.refresh();
    } catch (err: any) {
      setErro(`Falha: ${err.message}`);
      throw err;
    }
  };

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={32} /></div>;

  return (
    <main className={`min-h-screen bg-page text-primary p-6 max-w-4xl mx-auto pb-20 transition-all ${isSubmitting ? 'pointer-events-none opacity-60' : ''}`}>
      <div className="flex items-center gap-4 mb-8">
        <Link href="/admin/alunos" className="bg-surface p-3 rounded-xl hover:bg-raised transition-colors border border-border">
          <ArrowLeft size={20} className="text-secondary" />
        </Link>
        <div>
          <h1 className="text-2xl font-black flex items-center gap-2">
            <UserCheck className="text-accent" /> Editar Ficha do Aluno <EtiquetaEstado aluno={estadoAluno} comData />
          </h1>
          <p className="text-muted text-xs font-bold uppercase tracking-widest mt-1">Atualização de Perfil e Conformidade</p>
        </div>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); safeAction(handleUpdate); }} className="bg-surface border border-border rounded-3xl p-8 shadow-xl space-y-10">
        
        {erro && (
          <div className="bg-danger-bg border border-danger/30 p-4 rounded-xl flex items-start gap-3 text-danger">
            <ShieldAlert size={20} />
            <p className="text-sm font-bold">{erro}</p>
          </div>
        )}

        {/* 1. IDENTIFICAÇÃO E PERFIL */}
        <div className="space-y-6">
          <h2 className="text-[10px] font-black uppercase text-accent tracking-[0.2em]">1. Identificação e Perfil</h2>
          
          <section className="flex flex-col items-center gap-4 py-4">
            <div className="relative">
              <div className="w-24 h-24 rounded-3xl border border-border overflow-hidden bg-page flex items-center justify-center">
                {avatarPreviewUrl && !avatarComErro ? (
                  <img
                    src={avatarPreviewUrl}
                    className="w-full h-full object-cover"
                    onError={() => setAvatarComErro(true)}
                  />
                ) : avatarComErro ? (
                  <span className="text-2xl font-black text-muted">{nome?.charAt(0) || <Camera size={30} className="text-slate-800" />}</span>
                ) : (
                  <Camera size={30} className="text-slate-800" />
                )}
                {uploading && <div className="absolute inset-0 bg-page/80 flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>}
              </div>
              <label className="absolute -bottom-2 -right-2 bg-accent hover:bg-accent-hover text-on-accent p-2.5 rounded-xl cursor-pointer shadow-xl transition-all">
                <Camera size={16} />
                <input type="file" accept={ACCEPT_AVATAR} onChange={handleUpload} className="hidden" disabled={uploading} />
              </label>
            </div>
          </section>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest">Nome Completo</label>
              <input type="text" required value={nome} onChange={(e) => setNome(e.target.value)} className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all" />
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest">Data de Nascimento (opcional)</label>
              <input type="date" value={dataNascimento} onChange={(e) => setDataNascimento(e.target.value)} className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all text-primary" />
            </div>

            {ehEmailFachada(email) ? (
              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase text-muted tracking-widest">Nome de Utilizador</label>
                <p className="w-full bg-page border border-border p-4 rounded-xl text-secondary font-mono">{usernameSemSufixo(email)}</p>
              </div>
            ) : (
              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase text-muted tracking-widest">Email de Acesso (Aluno)</label>
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all" />
              </div>
            )}

            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest">Password</label>
              <button
                type="button"
                onClick={() => { setShowResetPassword(v => !v); setResetError(null); setResetSuccess(false); }}
                className="w-full flex items-center justify-center gap-2 bg-surface border border-border hover:border-warning/50 hover:text-warning text-secondary p-4 rounded-xl font-black text-xs uppercase tracking-widest transition-all active:scale-95"
              >
                <KeyRound size={16} /> Redefinir Password
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest">Código dos Encarregados</label>
              <button
                type="button"
                onClick={() => { setShowGerarCodigo(v => !v); setCodigoError(null); setCodigoGerado(null); }}
                className="w-full flex items-center justify-center gap-2 bg-surface border border-border hover:border-warning/50 hover:text-warning text-secondary p-4 rounded-xl font-black text-xs uppercase tracking-widest transition-all active:scale-95"
              >
                <KeyRound size={16} /> Gerar Código
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest flex items-center gap-2">
                <GraduationCap size={12} /> Ano Escolar
              </label>
              <select 
                value={anoEscolar} 
                onChange={(e) => setAnoEscolar(e.target.value)} 
                className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all text-primary appearance-none cursor-pointer"
              >
                <option value="" disabled>Escolhe o ano</option>
                {[...Array(12)].map((_, i) => (
                  <option key={i + 1} value={i + 1}>{i + 1}º Ano</option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest flex items-center gap-2">
                <School size={12} /> Escola
              </label>
              <input type="text" value={escola} onChange={(e) => setEscola(e.target.value)} className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all" placeholder="Ex: Escola Secundária de..." />
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest flex items-center gap-2">
                <Users2 size={12} /> Turma
              </label>
              <input type="text" value={turma} onChange={(e) => setTurma(e.target.value)} className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all" placeholder="Ex: 9ºB" />
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest flex items-center gap-2"><Smartphone size={12}/> Telemóvel do Aluno</label>
              <input type="text" value={telemovelAluno} onChange={(e) => setTelemovelAluno(e.target.value)} className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all" placeholder="Ex: 912345678" />
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest flex items-center gap-2"><Phone size={12}/> Telemóvel Encarregado (WhatsApp)</label>
              <input type="text" required value={telefone} onChange={(e) => setTelefone(e.target.value)} className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all" placeholder="Ex: 912345678" />
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest flex items-center gap-2">
                <Mail size={12}/> Email do Encarregado (Relatórios)
              </label>
              <input 
                type="email" 
                required 
                value={emailEncarregado} 
                onChange={(e) => setEmailEncarregado(e.target.value)} 
                className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all" 
                placeholder="email@exemplo.com"
              />
            </div>

            {!eProfessor && (
            <>
            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest flex items-center gap-2">
                <FileText size={12}/> NIF do Encarregado
              </label>
              <input
                type="text"
                value={nifEncarregado}
                onChange={(e) => setNifEncarregado(e.target.value)}
                className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all"
                placeholder="Ex: 123456789"
              />
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-muted tracking-widest flex items-center gap-2">
                <MapPin size={12}/> Morada do Encarregado
              </label>
              <input
                type="text"
                value={moradaEncarregado}
                onChange={(e) => setMoradaEncarregado(e.target.value)}
                className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all"
                placeholder="Rua Exemplo, 123, Porto"
              />
            </div>
            </>
            )}
          </div>

          {showResetPassword && (
            <div className="bg-page border border-warning/20 rounded-2xl p-5 space-y-4 mt-2">
              <p className="text-[10px] font-black uppercase text-warning tracking-widest">Nova Password</p>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type={showNovaPassword ? 'text' : 'password'}
                    value={novaPassword}
                    onChange={e => setNovaPassword(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    className="w-full bg-surface border border-border p-4 pr-12 rounded-xl outline-none focus:border-warning transition-all font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNovaPassword(v => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-primary transition-colors"
                  >
                    {showNovaPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => copiar(novaPassword)}
                  disabled={!novaPassword}
                  title="Copiar"
                  className="px-4 bg-raised hover:bg-border border border-border rounded-xl transition-all active:scale-95 text-secondary hover:text-primary shrink-0 disabled:opacity-40"
                >
                  <Copy size={16} />
                </button>
                <button
                  type="button"
                  onClick={handleGerarPassword}
                  disabled={resetLoading}
                  title="Gerar password segura no servidor"
                  className="px-4 bg-raised hover:bg-border border border-border rounded-xl transition-all active:scale-95 text-secondary hover:text-primary shrink-0 disabled:opacity-50"
                >
                  {resetLoading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                </button>
              </div>
              {resetError && <p className="text-danger text-[11px] font-bold">{resetError}</p>}
              {resetSuccess && <p className="text-success text-[11px] font-bold">Password atualizada com sucesso — guarda-a agora, só é mostrada uma vez.</p>}
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={handleResetPassword}
                  disabled={resetLoading}
                  className="flex-1 py-3 bg-accent hover:bg-accent-hover text-on-accent rounded-xl font-black text-sm flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50"
                >
                  {resetLoading ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />}
                  Guardar Nova Password
                </button>
                <button
                  type="button"
                  onClick={() => { setShowResetPassword(false); setNovaPassword(''); setShowNovaPassword(false); setResetError(null); }}
                  className="px-5 py-3 bg-raised hover:bg-border rounded-xl font-black text-sm transition-all active:scale-95"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {showGerarCodigo && (
            <div className="bg-page border border-warning/20 rounded-2xl p-5 space-y-4 mt-2">
              <p className="text-[10px] font-black uppercase text-warning tracking-widest">Código dos Encarregados</p>
              <p className="text-[11px] text-muted">
                Gera um novo código de 4 dígitos. É mostrado uma única vez — comunica-o logo ao encarregado.
              </p>
              {codigoGerado && (
                <div className="flex items-center gap-2">
                  <code className="flex-1 font-mono text-lg font-bold text-primary bg-surface border border-border rounded-xl px-4 py-3 tracking-[0.3em] text-center">{codigoGerado}</code>
                  <button
                    type="button"
                    onClick={() => copiar(codigoGerado)}
                    title="Copiar"
                    className="px-4 py-3 bg-raised hover:bg-border border border-border rounded-xl transition-all active:scale-95 text-secondary hover:text-primary shrink-0"
                  >
                    <Copy size={16} />
                  </button>
                </div>
              )}
              {codigoError && <p className="text-danger text-[11px] font-bold">{codigoError}</p>}
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => handleGerarCodigo()}
                  disabled={gerandoCodigo}
                  className="flex-1 py-3 bg-accent hover:bg-accent-hover text-on-accent rounded-xl font-black text-sm flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50"
                >
                  {gerandoCodigo ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />}
                  {codigoGerado ? 'Gerar Outro Código' : 'Gerar Código'}
                </button>
                <button
                  type="button"
                  onClick={() => { setShowGerarCodigo(false); setCodigoGerado(null); setCodigoError(null); }}
                  className="px-5 py-3 bg-raised hover:bg-border rounded-xl font-black text-sm transition-all active:scale-95"
                >
                  Fechar
                </button>
              </div>
            </div>
          )}
        </div>

        <hr className="border-border" />

        {/* 2. PLANO FINANCEIRO E FREQUÊNCIA */}
        <div className="space-y-6">
          <h2 className="text-[10px] font-black uppercase text-accent tracking-[0.2em]">2. Plano Financeiro e Frequência</h2>

          <div className="space-y-2">
            <label className="text-[10px] font-black uppercase text-muted tracking-widest">Modalidade</label>
            <div className="flex flex-wrap gap-2">
              {([
                { id: 'sala_estudo', label: 'Sala de Estudo' },
                { id: 'so_explicacoes', label: 'Só Explicações' },
                { id: 'ambos', label: 'Ambos' },
              ] as const).map((opcao) => (
                <button
                  key={opcao.id}
                  type="button"
                  onClick={() => setModalidade(opcao.id)}
                  className={`flex-1 min-w-32 p-3 rounded-xl border text-[10px] font-black uppercase tracking-widest transition-all ${modalidade === opcao.id ? 'bg-accent border-accent shadow-lg shadow-accent/20 text-on-accent' : 'bg-page border-border text-muted'}`}
                >
                  {opcao.label}
                </button>
              ))}
            </div>
          </div>

          {!eProfessor && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[10px] font-black text-success uppercase tracking-widest flex items-center gap-2">
                <DollarSign size={12} /> Mensalidade Base (€)
              </label>
              <input 
                type="number" 
                required 
                value={mensalidadeBase} 
                onChange={(e) => setMensalidadeBase(e.target.value)} 
                placeholder="0.00"
                className="w-full bg-page border border-success/30 p-4 rounded-xl outline-none focus:border-success transition-all text-success font-bold" 
              />
            </div>
          </div>
          )}

          <div className="space-y-3">
            <label className="text-[10px] font-black uppercase text-muted tracking-widest flex items-center gap-2"><Calendar size={14} /> Dias Previstos de Frequência</label>
            <div className="flex flex-wrap gap-2">
              {diasSemana.map(d => (
                <button key={d.id} type="button" onClick={() => toggleDia(d.id)} className={`flex-1 min-w-27.5 p-3 rounded-xl border text-[10px] font-black transition-all ${diasSelecionados.includes(d.id) ? 'bg-accent border-accent shadow-lg shadow-accent/20' : 'bg-page border-border text-muted'}`}>
                  {d.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <hr className="border-border" />

        {/* 3. PERMISSÕES E COMPLIANCE */}
        <div className="space-y-6">
          <h2 className="text-[10px] font-black uppercase text-accent tracking-[0.2em]">3. Permissões e Compliance</h2>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-page p-5 rounded-2xl border border-border flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h4 className="font-bold text-sm flex items-center gap-2">Estado do Aluno <EtiquetaEstado aluno={estadoAluno} comData /></h4>
                <p className="text-[10px] text-muted uppercase font-black">
                  {estadoDoAluno(estadoAluno) === 'ativo' ? 'A frequentar o centro' : 'Fora da app e das novas mensalidades'}
                </p>
              </div>
              {estadoDoAluno(estadoAluno) === 'ativo' ? (
                <button type="button" onClick={() => setAcaoEstado('desativar')} className="px-4 py-3 min-h-11 rounded-xl border border-border text-secondary font-black text-xs uppercase tracking-widest">Desativar</button>
              ) : (
                <button type="button" onClick={() => setAcaoEstado('reativar')} className="px-4 py-3 min-h-11 rounded-xl bg-accent text-on-accent font-black text-xs uppercase tracking-widest">Reativar</button>
              )}
            </div>

            <div className={`bg-page p-5 rounded-2xl border flex items-center justify-between transition-all ${usaApp ? 'border-accent/30 shadow-lg shadow-accent/5' : 'border-border opacity-70'}`}>
              <div className="flex items-center gap-4">
                <div className={`p-3 rounded-xl ${usaApp ? 'bg-accent-soft text-accent' : 'bg-raised text-muted'}`}>
                  <Smartphone size={20} className={usaApp ? '' : 'opacity-40'} />
                </div>
                <div>
                  <h4 className="font-bold text-sm">Autonomia Digital</h4>
                  <p className="text-[10px] text-muted uppercase font-black">{usaApp ? 'Check-in via App' : 'Check-in via Admin'}</p>
                </div>
              </div>
              <button type="button" onClick={() => setUsaApp(!usaApp)} className={`transition-colors ${usaApp ? 'text-accent' : 'text-muted'}`}>
                {usaApp ? <ToggleRight size={40} /> : <ToggleLeft size={40} />}
              </button>
            </div>

            <div className="bg-page p-5 rounded-2xl border border-border flex items-center justify-between">
              <div>
                <h4 className="font-bold text-sm">Saída Autorizada</h4>
                <p className="text-[10px] text-muted uppercase font-black">Pode sair sem acompanhante</p>
              </div>
              <button type="button" onClick={() => setSaidaAutorizada(!saidaAutorizada)} className={`transition-colors ${saidaAutorizada ? 'text-success' : 'text-muted'}`}>
                {saidaAutorizada ? <ToggleRight size={40} /> : <ToggleLeft size={40} />}
              </button>
            </div>

            <div className={`p-5 rounded-2xl border transition-all flex items-center justify-between ${!eMaiorDe13() ? 'bg-surface/50 border-border opacity-60' : 'bg-page border-orange-500/20 shadow-lg shadow-orange-500/5'}`}>
              <div className="flex items-center gap-4">
                <div className={`p-3 rounded-xl ${!eMaiorDe13() ? 'bg-raised' : 'bg-orange-500/10'}`}>
                  <BrainCircuit size={20} className={!eMaiorDe13() ? 'text-muted' : 'text-orange-500'} />
                </div>
                <div>
                  <h4 className="font-bold text-sm flex items-center gap-2">LabAI { !eMaiorDe13() && <span className="bg-danger-bg text-danger text-[8px] px-2 py-0.5 rounded-md">Bloqueado</span> }</h4>
                  <p className="text-[10px] text-muted uppercase font-black">Consentimento Parental</p>
                </div>
              </div>
              {eMaiorDe13() ? (
                <button type="button" onClick={() => setConsentimentoIa(!consentimentoIa)} className={`transition-colors ${consentimentoIa ? 'text-orange-500' : 'text-muted'}`}>
                  {consentimentoIa ? <ToggleRight size={40} /> : <ToggleLeft size={40} />}
                </button>
              ) : ( <div className="text-muted"><ShieldAlert size={32} /></div> )}
            </div>
          </div>
          
          {!eMaiorDe13() && dataNascimento && (
            <p className="text-[10px] text-danger font-bold bg-danger-bg p-3 rounded-lg flex items-center gap-2">
              <Baby size={14} /> Nota: Menores de 13 anos não podem aceder a ferramentas de IA por norma legal.
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={isSubmitting || uploading || !anoEscolar}
          className="w-full bg-accent hover:bg-accent-hover text-on-accent p-5 rounded-2xl font-black flex items-center justify-center gap-3 transition-all active:scale-[0.98] disabled:opacity-50 shadow-xl shadow-accent/10"
        >
          {isSubmitting ? <Loader2 className="animate-spin" /> : <Save size={20} />}
          {isSubmitting ? 'A ATUALIZAR...' : 'GRAVAR ALTERAÇÕES'}
        </button>
      </form>

      {/* ZONA DE PERIGO — "apagar" esconde o aluno (recuperável pela direção);
          o apagar de vez só existe na lista de Apagados, para a direção. */}
      <div className="mt-8 bg-danger-bg/40 border border-danger/20 rounded-3xl p-6 flex items-center justify-between gap-4">
        <div>
          <h3 className="font-black text-sm text-danger">Zona de Perigo</h3>
          <p className="text-[11px] text-muted mt-1">Apagar esconde o aluno de todas as listas e bloqueia o acesso. O histórico fica guardado e a direção pode recuperá-lo.</p>
        </div>
        <button
          type="button"
          onClick={() => setAcaoEstado('apagar')}
          className="shrink-0 flex items-center gap-2 bg-page border border-danger/30 text-danger hover:bg-danger hover:text-on-danger px-5 py-3 min-h-11 rounded-xl font-black text-xs uppercase tracking-widest transition-all active:scale-95"
        >
          <Trash2 size={16} />
          Apagar Aluno
        </button>
      </div>

      {acaoEstado && (
        <EstadoAlunoModal
          aluno={{ id: studentId as string, nome }}
          acao={acaoEstado}
          role={role}
          onClose={() => setAcaoEstado(null)}
          onConcluido={aoConcluirEstado}
          onErro={showError}
        />
      )}

      <StatusToast toast={toast} />
    </main>
  );
}

export default function EditarAluno() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>}>
      <EditarAlunoContent />
    </Suspense>
  );
}