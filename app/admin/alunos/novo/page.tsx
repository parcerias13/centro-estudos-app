'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { eSoExplicacoes, mensalidadePorDias, type TabelaMensalidadeDias } from '@/lib/mensalidadePorDias';
import { BUCKET_AVATARES, TIPOS_IMAGEM_PERMITIDOS, ACCEPT_AVATAR, construirCaminhoAvatar } from '@/lib/avataresAlunos';
import { useAvataresAssinados } from '@/lib/useAvataresAssinados';
import { ArrowLeft, Save, Loader2, UserPlus, ShieldAlert, Calendar, Camera, BrainCircuit, Baby, ToggleLeft, ToggleRight, Smartphone, Phone, GraduationCap, Mail, DollarSign, Copy, CheckCircle2, KeyRound, FileText, MapPin } from 'lucide-react';

export default function NovoAluno() {
  const router = useRouter();
  const { toast, showError, showSuccess } = useStatusToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [erro, setErro] = useState('');

  // Acessos gerados pelo servidor, mostrados uma vez só depois de criar o aluno.
  const [resultado, setResultado] = useState<{ nomeUtilizador: string; password: string; codigo: string | null; avisoCodigo: string | null; avisoHorarios: string | null; mensalidadeBase: number; avisoSemTabela: boolean; eProfessor: boolean; joia: number | null; joiaIsenta: boolean } | null>(null);

  // 1. DADOS PESSOAIS
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [emailEncarregado, setEmailEncarregado] = useState('');
  const [nifEncarregado, setNifEncarregado] = useState('');
  const [moradaEncarregado, setMoradaEncarregado] = useState('');
  const [telemovelAluno, setTelemovelAluno] = useState('');
  const [dataNascimento, setDataNascimento] = useState('');
  const [anoEscolar, setAnoEscolar] = useState('');
  const [saidaAutorizada, setSaidaAutorizada] = useState(false);
  const [consentimentoIa, setConsentimentoIa] = useState(false);
  const [usaApp, setUsaApp] = useState(true);
  // Guarda só o CAMINHO no bucket "avatares" — o aluno ainda não existe
  // nesta fase, por isso o upload corre sem aluno_id no nome do ficheiro.
  const [avatarCaminho, setAvatarCaminho] = useState<string | null>(null);
  const [avatarComErro, setAvatarComErro] = useState(false);

  // 2. LÓGICA DE NEGÓCIO (CONTRATO FIXO)
  const [mensalidadeBase, setMensalidadeBase] = useState('');
  const [diasSelecionados, setDiasSelecionados] = useState<number[]>([]);
  // Modalidade: Sala de Estudo por defeito — traduzida em sala_estudo/
  // faz_explicacoes só no envio (nunca as duas false, a API também valida isto).
  const [modalidade, setModalidade] = useState<'sala_estudo' | 'so_explicacoes' | 'ambos'>('sala_estudo');

  // Papel e tabela de mensalidade por dias do centro. O professor vê o valor
  // calculado (só leitura) e o servidor recalcula-o sempre; a direção pode
  // escrever qualquer valor (o campo vem pré-preenchido com o da tabela).
  const [papel, setPapel] = useState<string | null>(null);
  const [valorJoia, setValorJoia] = useState<number | null>(null);
  const [cobrarJoia, setCobrarJoia] = useState(true);
  const [tabelaDias, setTabelaDias] = useState<TabelaMensalidadeDias | null>(null);
  const [mensalidadeTocada, setMensalidadeTocada] = useState(false);
  const eProfessor = papel === 'professor';

  useEffect(() => {
    let ativo = true;
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (ativo) setPapel(user?.app_metadata?.role?.toLowerCase() ?? '');
    });
    fetch('/api/admin/criar-aluno')
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (ativo && b) setTabelaDias(b.tabela ?? null); setValorJoia(typeof b.valorJoia === 'number' ? b.valorJoia : null); })
      .catch(() => {});
    return () => { ativo = false; };
  }, []);

  const mensalidadeCalculada = mensalidadePorDias(tabelaDias, diasSelecionados, eSoExplicacoes(modalidade !== 'so_explicacoes', modalidade !== 'sala_estudo'));

  // Direção: enquanto não escrever, o campo mostra o valor da tabela.
  const mensalidadeMostrada = mensalidadeTocada ? mensalidadeBase : (tabelaDias || modalidade === 'so_explicacoes' ? String(mensalidadeCalculada) : '');

  const diasSemana = [
    { id: 1, label: 'Segunda' }, { id: 2, label: 'Terça' }, { id: 3, label: 'Quarta' },
    { id: 4, label: 'Quinta' }, { id: 5, label: 'Sexta' }, { id: 6, label: 'Sábado' }
  ];

  const avataresPreview = useAvataresAssinados(avatarCaminho ? [avatarCaminho] : []);
  const avatarPreviewUrl = avatarCaminho ? avataresPreview.urls.get(avatarCaminho) : undefined;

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

  const eMaiorDe13 = () => {
    if (!dataNascimento) return false;
    const hoje = new Date();
    const nascimento = new Date(dataNascimento);
    let idade = hoje.getFullYear() - nascimento.getFullYear();
    const m = hoje.getMonth() - nascimento.getMonth();
    if (m < 0 || (m === 0 && hoje.getDate() < nascimento.getDate())) idade--;
    return idade >= 13;
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    try {
      setUploading(true);
      setErro('');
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
      const caminho = construirCaminhoAvatar(centro_id, null, extensao);
      const { error: uploadError } = await supabase.storage
        .from(BUCKET_AVATARES)
        .upload(caminho, file, { contentType: file.type });
      if (uploadError) throw uploadError;
      setAvatarComErro(false);
      setAvatarCaminho(caminho);
    } catch (error: any) {
      setErro('Erro no upload: ' + error.message);
    } finally { setUploading(false); }
  };

  const copiar = async (texto: string, label: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      showSuccess(`${label} copiado.`);
    } catch {
      showError('Não foi possível copiar — copia manualmente.');
    }
  };

  const toggleDia = (id: number) => {
    setDiasSelecionados(prev => {
      if (prev.includes(id)) return prev.filter(d => d !== id);
      return [...prev, id];
    });
  };

  const handleGuardar = async () => {
    if (!anoEscolar) {
      setErro('Escolhe o ano escolar.');
      return;
    }

    if (!eProfessor && !mensalidadeMostrada) {
      setErro('Define o valor da mensalidade base.');
      return;
    }

    setErro('');

    try {
      const { data: { user: adminUser } } = await supabase.auth.getUser();
      const centro_id = adminUser?.app_metadata?.centro_id;
      if (!centro_id) {
        setErro('Não foi possível obter o centro. Recarrega a página.');
        return;
      }

      const res = await fetch('/api/admin/criar-aluno', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome,
          data_nascimento: dataNascimento || null,
          telefone_encarregado: telefone,
          email_encarregado: emailEncarregado,
          nif_encarregado: nifEncarregado,
          morada_encarregado: moradaEncarregado,
          telemovel_aluno: telemovelAluno,
          ano_escolar: parseInt(anoEscolar),
          // O professor não envia mensalidade: o servidor calcula-a.
          ...(eProfessor ? {} : { mensalidade_base: parseFloat(mensalidadeMostrada) }),
          saida_autorizada: saidaAutorizada,
          consentimento_ia: eMaiorDe13() ? consentimentoIa : false,
          usa_app: usaApp,
          avatar_url: avatarCaminho,
          centro_id,
          dias_selecionados: diasSelecionados,
          sala_estudo: modalidade !== 'so_explicacoes',
          faz_explicacoes: modalidade !== 'sala_estudo',
          // Só enviado quando o centro tem jóia e o interruptor está desligado.
          ...(valorJoia !== null && !cobrarJoia ? { semJoia: true } : {}),
        }),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || `Erro (${res.status})`);

      setResultado({ nomeUtilizador: body.nomeUtilizador, password: body.password, codigo: body.codigo ?? null, avisoCodigo: body.avisoCodigo ?? null, avisoHorarios: body.avisoHorarios ?? null, mensalidadeBase: Number(body.mensalidadeBase) || 0, avisoSemTabela: !!body.avisoSemTabela, eProfessor, joia: body.joia ?? null, joiaIsenta: !!body.joiaIsenta });
    } catch (err: any) {
      setErro(err.message);
      throw err;
    }
  };

  const handleConcluir = () => {
    router.push('/admin/alunos');
    router.refresh();
  };

  if (papel === null) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" size={32} /></div>;

  if (resultado) {
    return (
      <main className="min-h-screen bg-page text-primary p-6 max-w-2xl mx-auto pb-20">
        <div className="bg-surface border border-border rounded-3xl p-8 shadow-2xl space-y-6">
          <div className="flex items-center gap-3 text-success">
            <CheckCircle2 size={28} />
            <h1 className="text-xl font-black">Matrícula criada</h1>
          </div>
          <p className="text-sm text-secondary">
            Guarda estes acessos agora — só são mostrados uma vez. Comunica-os ao encarregado.
          </p>

          <div className="bg-page border border-border rounded-2xl p-5 space-y-2">
            <p className="text-[10px] font-black uppercase text-muted tracking-widest">Nome de Utilizador</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 font-mono text-lg font-bold text-primary bg-surface border border-border rounded-xl px-4 py-3">{resultado.nomeUtilizador}</code>
              <button type="button" onClick={() => copiar(resultado.nomeUtilizador, 'Nome de utilizador')} className="p-3 bg-raised hover:bg-border border border-border rounded-xl text-secondary hover:text-primary transition-all active:scale-95">
                <Copy size={18} />
              </button>
            </div>
          </div>

          <div className="bg-page border border-border rounded-2xl p-5 space-y-2">
            <p className="text-[10px] font-black uppercase text-muted tracking-widest">Password do Aluno</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 font-mono text-lg font-bold text-primary bg-surface border border-border rounded-xl px-4 py-3">{resultado.password}</code>
              <button type="button" onClick={() => copiar(resultado.password, 'Password')} className="p-3 bg-raised hover:bg-border border border-border rounded-xl text-secondary hover:text-primary transition-all active:scale-95">
                <Copy size={18} />
              </button>
            </div>
          </div>

          <div className="bg-page border border-border rounded-2xl p-5 space-y-2">
            <p className="text-[10px] font-black uppercase text-muted tracking-widest flex items-center gap-1.5"><KeyRound size={11} /> Código dos Encarregados</p>
            {resultado.codigo ? (
              <div className="flex items-center gap-2">
                <code className="flex-1 font-mono text-lg font-bold text-primary bg-surface border border-border rounded-xl px-4 py-3 tracking-[0.3em]">{resultado.codigo}</code>
                <button type="button" onClick={() => copiar(resultado.codigo!, 'Código')} className="p-3 bg-raised hover:bg-border border border-border rounded-xl text-secondary hover:text-primary transition-all active:scale-95">
                  <Copy size={18} />
                </button>
              </div>
            ) : (
              <p className="text-warning text-sm font-bold bg-warning-bg border border-warning/20 rounded-xl px-4 py-3">{resultado.avisoCodigo}</p>
            )}
          </div>

          {resultado.joia !== null && (
            <div className="bg-page border border-border rounded-2xl p-5 space-y-2">
              <p className="text-[10px] font-black uppercase text-muted tracking-widest">Jóia de inscrição</p>
              <p data-testid="joia-criada" className="text-lg font-bold text-primary">Jóia de inscrição: {resultado.joiaIsenta ? 'isenta (já frequentava o centro)' : resultado.joia === 0 ? 'isenta' : `${resultado.joia.toFixed(2)} €`}</p>
            </div>
          )}

          {resultado.eProfessor && (
            <div className="bg-page border border-border rounded-2xl p-5 space-y-2">
              <p className="text-[10px] font-black uppercase text-muted tracking-widest">Mensalidade Fixada</p>
              <p className="text-lg font-bold text-primary">{resultado.mensalidadeBase.toFixed(2)} €</p>
              {resultado.avisoSemTabela && (
                <p className="text-warning text-sm font-bold bg-warning-bg border border-warning/20 rounded-xl px-4 py-3">Este centro ainda não tem a tabela de mensalidades por dias — a mensalidade ficou a 0 €. A direção tem de a definir.</p>
              )}
            </div>
          )}

          {resultado.avisoHorarios && (
            <p className="text-warning text-sm font-bold bg-warning-bg border border-warning/20 rounded-xl px-4 py-3">{resultado.avisoHorarios}</p>
          )}

          <button
            type="button"
            onClick={handleConcluir}
            className="w-full bg-accent hover:bg-accent-hover text-on-accent p-4 rounded-2xl font-black transition-all active:scale-95"
          >
            Concluir
          </button>
        </div>
        <StatusToast toast={toast} />
      </main>
    );
  }

  return (
    <main className={`min-h-screen bg-page text-primary p-6 max-w-4xl mx-auto pb-20 transition-all ${isSubmitting ? 'pointer-events-none opacity-60' : ''}`}>
      <div className="flex items-center gap-4 mb-8">
        <Link href="/admin/alunos" className="bg-surface p-3 rounded-xl hover:bg-raised transition-colors border border-border">
          <ArrowLeft size={20} className="text-secondary" />
        </Link>
        <div>
          <h1 className="text-2xl font-black flex items-center gap-2">
            <UserPlus className="text-accent" /> Nova Matrícula
          </h1>
          <p className="text-muted text-xs font-bold uppercase tracking-widest mt-1">Contrato de Mensalidade Fixa</p>
        </div>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); safeAction(handleGuardar); }} className="bg-surface border border-border rounded-3xl p-8 shadow-2xl space-y-10">

        {erro && (
          <div className="bg-danger-bg border border-danger/30 p-4 rounded-xl flex items-start gap-3 text-danger">
            <ShieldAlert className="shrink-0" size={20} />
            <p className="text-sm font-bold">{erro}</p>
          </div>
        )}

        {/* 1. IDENTIFICAÇÃO */}
        <div className="space-y-6">
          <h2 className="text-[10px] font-black uppercase text-accent tracking-[0.2em]">1. Identificação e Perfil</h2>
          <div className="flex flex-col items-center gap-4 py-4">
            <div className="relative group">
              <div className={`w-24 h-24 rounded-3xl border border-border overflow-hidden shadow-2xl flex items-center justify-center transition-all ${!avatarPreviewUrl ? 'bg-page' : ''}`}>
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
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[10px] font-black text-muted uppercase tracking-widest">Nome Completo</label>
              <input type="text" required value={nome} onChange={(e) => setNome(e.target.value)} className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all" />
              <p className="text-[10px] text-muted">O nome de utilizador, a password e o código dos encarregados são gerados automaticamente ao finalizar — vais vê-los uma vez só.</p>
            </div>
            <div className="space-y-2">
              <label className="text-[10px] font-black text-muted uppercase tracking-widest">Data de Nascimento (opcional)</label>
              <input type="date" value={dataNascimento} onChange={(e) => setDataNascimento(e.target.value)} className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all text-primary" />
            </div>
            <div className="space-y-2">
              <label className="text-[10px] font-black text-muted uppercase tracking-widest flex items-center gap-2">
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
              <label className="text-[10px] font-black text-muted uppercase tracking-widest flex items-center gap-2"><Smartphone size={12}/> Telemóvel do Aluno</label>
              <input type="text" value={telemovelAluno} onChange={(e) => setTelemovelAluno(e.target.value)} className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all" placeholder="Ex: 912345678" />
            </div>
            
            <div className="space-y-2">
              <label className="text-[10px] font-black text-muted uppercase tracking-widest flex items-center gap-2"><Phone size={12}/> Telemóvel Encarregado (WhatsApp)</label>
              <input type="text" required value={telefone} onChange={(e) => setTelefone(e.target.value)} className="w-full bg-page border border-border p-4 rounded-xl outline-none focus:border-accent transition-all" placeholder="Ex: 912345678" />
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black text-muted uppercase tracking-widest flex items-center gap-2">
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

            <div className="space-y-2">
              <label className="text-[10px] font-black text-muted uppercase tracking-widest flex items-center gap-2">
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
              <label className="text-[10px] font-black text-muted uppercase tracking-widest flex items-center gap-2">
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
          </div>
        </div>

        <hr className="border-border" />

        {/* 2. PLANO FINANCEIRO E FREQUÊNCIA */}
        <div className="space-y-6">
          <h2 className="text-[10px] font-black uppercase text-accent tracking-[0.2em]">2. Plano Financeiro e Frequência</h2>

          <div className="space-y-2">
            <label className="text-[10px] font-black text-muted uppercase tracking-widest">Modalidade</label>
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

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[10px] font-black text-success uppercase tracking-widest flex items-center gap-2">
                <DollarSign size={12} /> Mensalidade Base (€)
              </label>
              {eProfessor ? (
                <div data-testid="mensalidade-calculada" className="w-full bg-page border border-success/30 p-4 rounded-xl text-success font-bold">
                  {mensalidadeCalculada.toFixed(2)} €
                  <p className="text-[10px] text-muted font-normal mt-1">
                    {tabelaDias
                      ? 'Calculada pelo número de dias escolhidos (0 € em Só Explicações). Não pode ser alterada.'
                      : 'Este centro ainda não tem a tabela de mensalidades por dias: fica a 0 € e a direção tem de a definir.'}
                  </p>
                </div>
              ) : (
                <input
                  type="number"
                  required
                  value={mensalidadeMostrada}
                  onChange={(e) => { setMensalidadeTocada(true); setMensalidadeBase(e.target.value); }}
                  placeholder="0.00"
                  className="w-full bg-page border border-success/30 p-4 rounded-xl outline-none focus:border-success transition-all text-success font-bold"
                />
              )}
            </div>
          </div>

          <div className="space-y-3">
            <label className="text-[10px] font-black text-muted uppercase tracking-widest flex items-center gap-2"><Calendar size={14} /> Dias Previstos de Frequência</label>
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
            {valorJoia !== null && (
              <div className="bg-page p-5 rounded-2xl border border-border flex items-center justify-between md:col-span-2">
                <div>
                  <p className="font-bold text-sm">Cobrar jóia de inscrição ({valorJoia.toFixed(2).replace(/\.00$/, '')} €)</p>
                  {!cobrarJoia && (
                    <p data-testid="joia-isento-texto" className="text-[11px] text-muted mt-1">Aluno que já frequentava o centro — fica registado como isento.</p>
                  )}
                </div>
                <button type="button" data-testid="joia-interruptor" role="switch" aria-checked={cobrarJoia} aria-label="Cobrar jóia de inscrição" onClick={() => setCobrarJoia(!cobrarJoia)} className={`min-h-11 min-w-11 flex items-center justify-center transition-colors ${cobrarJoia ? 'text-accent' : 'text-muted'}`}>
                  {cobrarJoia ? <ToggleRight size={40} /> : <ToggleLeft size={40} />}
                </button>
              </div>
            )}

            <div className={`p-5 rounded-2xl border transition-all flex items-center justify-between ${usaApp ? 'bg-page border-accent/30' : 'bg-surface/50 border-border opacity-70'}`}>
              <div className="flex items-center gap-3">
                <Smartphone size={20} className={usaApp ? 'text-accent' : 'text-muted'} />
                <div>
                  <p className="font-bold text-sm">Usa Telemóvel?</p>
                  <p className="text-[9px] text-muted uppercase font-black">{usaApp ? 'Faz check-in pela app' : 'Check-in feito pelo Admin'}</p>
                </div>
              </div>
              <button type="button" onClick={() => setUsaApp(!usaApp)} className={`transition-colors ${usaApp ? 'text-accent' : 'text-muted'}`}>
                {usaApp ? <ToggleRight size={40} /> : <ToggleLeft size={40} />}
              </button>
            </div>

            <div className="bg-page p-5 rounded-2xl border border-border flex items-center justify-between">
              <div>
                <p className="font-bold text-sm">Saída Autorizada</p>
                <p className="text-[9px] text-muted uppercase font-black">Pode sair sem acompanhante</p>
              </div>
              <button type="button" onClick={() => setSaidaAutorizada(!saidaAutorizada)} className={`transition-colors ${saidaAutorizada ? 'text-success' : 'text-muted'}`}>
                {saidaAutorizada ? <ToggleRight size={40} /> : <ToggleLeft size={40} />}
              </button>
            </div>

            <div className={`p-5 rounded-2xl border transition-all flex items-center justify-between ${!eMaiorDe13() ? 'bg-surface/50 border-border opacity-60' : 'bg-page border-orange-500/20 shadow-lg shadow-orange-500/5'}`}>
              <div className="flex items-center gap-3">
                <BrainCircuit size={20} className={!eMaiorDe13() ? 'text-muted' : 'text-orange-500'} />
                <div>
                  <p className="font-bold text-sm">Acesso LabAI</p>
                  <p className="text-[9px] text-muted uppercase font-black">{eMaiorDe13() ? 'Consentimento Parental' : 'Bloqueado < 13 anos'}</p>
                </div>
              </div>
              {eMaiorDe13() ? (
                <button type="button" onClick={() => setConsentimentoIa(!consentimentoIa)} className={`transition-colors ${consentimentoIa ? 'text-orange-500' : 'text-muted'}`}>
                  {consentimentoIa ? <ToggleRight size={40} /> : <ToggleLeft size={40} />}
                </button>
              ) : (
                <ShieldAlert size={24} className="text-muted" />
              )}
            </div>
          </div>
          
          {!eMaiorDe13() && dataNascimento && (
            <p className="text-[10px] text-danger font-bold bg-danger-bg p-3 rounded-lg flex items-center gap-2">
              <Baby size={14} /> Nota: Menores de 13 anos não podem aceder a ferramentas de IA.
            </p>
          )}
        </div>

        <button 
          type="submit"
          disabled={isSubmitting || uploading || !anoEscolar}
          className="w-full bg-accent hover:bg-accent-hover text-on-accent p-5 rounded-2xl font-black flex items-center justify-center gap-3 transition-all active:scale-[0.98] disabled:opacity-50 shadow-xl shadow-accent/20"
        >
          {isSubmitting ? <Loader2 className="animate-spin" /> : <Save size={20} />}
          {isSubmitting ? 'A CRIAR ACESSOS...' : 'FINALIZAR MATRÍCULA'}
        </button>
      </form>
      <StatusToast toast={toast} />
    </main>
  );
}