'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import SaidaEscolha from '../SaidaEscolha';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { eSoExplicacoes, mensalidadePorDias, type TabelaMensalidadeDias } from '@/lib/mensalidadePorDias';
import { BUCKET_AVATARES, TIPOS_IMAGEM_PERMITIDOS, ACCEPT_AVATAR, construirCaminhoAvatar } from '@/lib/avataresAlunos';
import { useAvataresAssinados } from '@/lib/useAvataresAssinados';
import { ArrowLeft, Save, Loader2, UserPlus, ShieldAlert, Calendar, Camera, BrainCircuit, Baby, ToggleLeft, ToggleRight, Smartphone, Phone, GraduationCap, Mail, DollarSign, Copy, CheckCircle2, KeyRound, FileText, MapPin } from 'lucide-react';
import CampoData from '@/lib/CampoData';
import { formatarMoeda } from '@/lib/moeda';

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
  const [saidaAutorizada, setSaidaAutorizada] = useState<boolean | null>(null);
  const [saidaErro, setSaidaErro] = useState(false);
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
    if (saidaAutorizada === null) {
      setSaidaErro(true);
      showError('Escolhe se o aluno pode sair sozinho ou só acompanhado.');
      return;
    }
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
        <div className="bg-surface border border-border rounded-[10px] p-8 space-y-6">
          <div className="flex items-center gap-3 text-success">
            <CheckCircle2 size={28} />
            <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Matrícula criada</h1>
          </div>
          <p className="text-sm text-secondary">
            Guarda estes acessos agora — só são mostrados uma vez. Comunica-os ao encarregado.
          </p>

          <div className="bg-page border border-border rounded-[10px] p-5 space-y-2">
            <p className="text-[13px] font-normal text-secondary">Nome de utilizador</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 tabular-nums text-lg font-semibold text-primary bg-surface border border-border rounded-[10px] px-4 py-3">{resultado.nomeUtilizador}</code>
              <button type="button" onClick={() => copiar(resultado.nomeUtilizador, 'Nome de utilizador')} className="p-3 bg-surface hover:bg-border border border-field-border rounded-lg text-secondary hover:text-primary transition-colors duration-150">
                <Copy size={18} />
              </button>
            </div>
          </div>

          <div className="bg-page border border-border rounded-[10px] p-5 space-y-2">
            <p className="text-[13px] font-normal text-secondary">Password do aluno</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 tabular-nums text-lg font-semibold text-primary bg-surface border border-border rounded-[10px] px-4 py-3">{resultado.password}</code>
              <button type="button" onClick={() => copiar(resultado.password, 'Password')} className="p-3 bg-surface hover:bg-border border border-field-border rounded-lg text-secondary hover:text-primary transition-colors duration-150">
                <Copy size={18} />
              </button>
            </div>
          </div>

          <div className="bg-page border border-border rounded-[10px] p-5 space-y-2">
            <p className="text-[13px] font-normal text-secondary flex items-center gap-1.5"><KeyRound size={11} /> Código dos encarregados</p>
            {resultado.codigo ? (
              <div className="flex items-center gap-2">
                <code className="flex-1 tabular-nums text-lg font-semibold text-primary bg-surface border border-border rounded-[10px] px-4 py-3">{resultado.codigo}</code>
                <button type="button" onClick={() => copiar(resultado.codigo!, 'Código')} className="p-3 bg-surface hover:bg-border border border-field-border rounded-lg text-secondary hover:text-primary transition-colors duration-150">
                  <Copy size={18} />
                </button>
              </div>
            ) : (
              <p className="text-warning text-sm font-semibold bg-warning-bg border border-warning/20 rounded-[10px] px-4 py-3">{resultado.avisoCodigo}</p>
            )}
          </div>

          {resultado.joia !== null && (
            <div className="bg-page border border-border rounded-[10px] p-5 space-y-2">
              <p className="text-[13px] font-normal text-secondary">Jóia de inscrição</p>
              <p data-testid="joia-criada" className="text-lg font-semibold text-primary">Jóia de inscrição: {resultado.joiaIsenta ? 'isenta (já frequentava o centro)' : resultado.joia === 0 ? 'isenta' : formatarMoeda(resultado.joia)}</p>
            </div>
          )}

          {resultado.eProfessor && (
            <div className="bg-page border border-border rounded-[10px] p-5 space-y-2">
              <p className="text-[13px] font-normal text-secondary">Mensalidade fixada</p>
              <p className="text-lg font-semibold text-primary">{formatarMoeda(resultado.mensalidadeBase)}</p>
              {resultado.avisoSemTabela && (
                <p className="text-warning text-sm font-semibold bg-warning-bg border border-warning/20 rounded-[10px] px-4 py-3">Este centro ainda não tem a tabela de mensalidades por dias — a mensalidade ficou a 0 €. A direção tem de a definir.</p>
              )}
            </div>
          )}

          {resultado.avisoHorarios && (
            <p className="text-warning text-sm font-semibold bg-warning-bg border border-warning/20 rounded-[10px] px-4 py-3">{resultado.avisoHorarios}</p>
          )}

          <button
            type="button"
            onClick={handleConcluir}
            className="w-full bg-accent hover:bg-accent-hover text-on-accent p-4 rounded-lg font-medium transition-colors duration-150"
          >
            Concluir
          </button>
        </div>
        <StatusToast toast={toast} />
      </main>
    );
  }

  return (
    <main className={`min-h-screen bg-page text-primary p-6 max-w-4xl mx-auto pb-20 transition-colors duration-150 ${isSubmitting ? 'pointer-events-none opacity-60' : ''}`}>
      <div className="flex items-center gap-4 mb-8">
        <Link href="/admin/alunos" className="bg-surface p-3 rounded-[10px] hover:bg-raised transition-colors border border-border">
          <ArrowLeft size={20} className="text-secondary" />
        </Link>
        <div>
          <h1 className="flex items-center gap-2 font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">
            <UserPlus className="text-accent" /> Nova matrícula
          </h1>
          <p className="text-secondary text-[13px] font-normal mt-1">Contrato de mensalidade fixa</p>
        </div>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); safeAction(handleGuardar); }} className="bg-surface border border-border rounded-[10px] p-8 space-y-10">

        {erro && (
          <div className="bg-danger-bg border border-danger/30 p-4 rounded-[10px] flex items-start gap-3 text-danger">
            <ShieldAlert className="shrink-0" size={20} />
            <p className="text-sm font-semibold">{erro}</p>
          </div>
        )}

        {/* 1. IDENTIFICAÇÃO */}
        <div className="space-y-6">
          <h2 className="text-[13px] font-normal text-accent">1. Identificação e perfil</h2>
          <div className="flex flex-col items-center gap-4 py-4">
            <div className="relative group">
              <div className={`w-24 h-24 rounded-[10px] border border-border overflow-hidden flex items-center justify-center transition-colors duration-150 ${!avatarPreviewUrl ? 'bg-page' : ''}`}>
                {avatarPreviewUrl && !avatarComErro ? (
                  <img
                    src={avatarPreviewUrl}
                    className="w-full h-full object-cover"
                    onError={() => setAvatarComErro(true)}
                  />
                ) : avatarComErro ? (
                  <span className="text-2xl font-semibold text-secondary">{nome?.charAt(0) || <Camera size={30} className="text-primary" />}</span>
                ) : (
                  <Camera size={30} className="text-primary" />
                )}
                {uploading && <div className="absolute inset-0 bg-page/80 flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>}
              </div>
              <label className="absolute -bottom-2 -right-2 bg-accent hover:bg-accent-hover text-on-accent p-2.5 rounded-[10px] cursor-pointer transition-colors duration-150">
                <Camera size={16} />
                <input type="file" accept={ACCEPT_AVATAR} onChange={handleUpload} className="hidden" disabled={uploading} />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[13px] font-normal text-secondary">Nome completo</label>
              <input type="text" required value={nome} onChange={(e) => setNome(e.target.value)} className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent transition-colors duration-150" />
              <p className="text-xs text-secondary">O nome de utilizador, a password e o código dos encarregados são gerados automaticamente ao finalizar — vais vê-los uma vez só.</p>
            </div>
            <div className="space-y-2">
              <label className="text-[13px] font-normal text-secondary">Data de nascimento (opcional)</label>
              <CampoData value={dataNascimento} onChange={(e) => setDataNascimento(e.target.value)} className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent transition-colors duration-150 text-primary" />
            </div>
            <div className="space-y-2">
              <label className="text-[13px] font-normal text-secondary flex items-center gap-2">
                <GraduationCap size={12} /> Ano escolar
              </label>
              <select 
                value={anoEscolar} 
                onChange={(e) => setAnoEscolar(e.target.value)} 
                className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent transition-colors duration-150 text-primary appearance-none cursor-pointer"
              >
                <option value="" disabled>Escolhe o ano</option>
                {[...Array(12)].map((_, i) => (
                  <option key={i + 1} value={i + 1}>{i + 1}.º ano</option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label className="text-[13px] font-normal text-secondary flex items-center gap-2"><Smartphone size={12}/> Telemóvel do aluno</label>
              <input type="text" value={telemovelAluno} onChange={(e) => setTelemovelAluno(e.target.value)} className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent transition-colors duration-150" placeholder="Ex: 912345678" />
            </div>
            
            <div className="space-y-2">
              <label className="text-[13px] font-normal text-secondary flex items-center gap-2"><Phone size={12}/> Telemóvel encarregado (WhatsApp)</label>
              <input type="text" required value={telefone} onChange={(e) => setTelefone(e.target.value)} className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent transition-colors duration-150" placeholder="Ex: 912345678" />
            </div>

            <div className="space-y-2">
              <label className="text-[13px] font-normal text-secondary flex items-center gap-2">
                <Mail size={12}/> Email do encarregado (relatórios)
              </label>
              <input 
                type="email" 
                required 
                value={emailEncarregado} 
                onChange={(e) => setEmailEncarregado(e.target.value)} 
                className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent transition-colors duration-150" 
                placeholder="email@exemplo.com"
              />
            </div>

            <div className="space-y-2">
              <label className="text-[13px] font-normal text-secondary flex items-center gap-2">
                <FileText size={12}/> NIF do encarregado
              </label>
              <input
                type="text"
                value={nifEncarregado}
                onChange={(e) => setNifEncarregado(e.target.value)}
                className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent transition-colors duration-150"
                placeholder="Ex: 123456789"
              />
            </div>

            <div className="space-y-2">
              <label className="text-[13px] font-normal text-secondary flex items-center gap-2">
                <MapPin size={12}/> Morada do encarregado
              </label>
              <input
                type="text"
                value={moradaEncarregado}
                onChange={(e) => setMoradaEncarregado(e.target.value)}
                className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent transition-colors duration-150"
                placeholder="Rua Exemplo, 123, Porto"
              />
            </div>
          </div>
        </div>

        <hr className="border-border" />

        {/* 2. PLANO FINANCEIRO E FREQUÊNCIA */}
        <div className="space-y-6">
          <h2 className="text-[13px] font-normal text-accent">2. Plano financeiro e frequência</h2>

          <div className="space-y-2">
            <label className="text-[13px] font-normal text-secondary">Modalidade</label>
            <div className="flex flex-wrap gap-2">
              {([
                { id: 'sala_estudo', label: 'Sala de estudo' },
                { id: 'so_explicacoes', label: 'Só explicações' },
                { id: 'ambos', label: 'Ambos' },
              ] as const).map((opcao) => (
                <button
                  key={opcao.id}
                  type="button"
                  onClick={() => setModalidade(opcao.id)}
                  className={`flex-1 min-w-32 p-3 rounded-lg border text-xs font-medium transition-colors duration-150 ${modalidade === opcao.id ? 'bg-accent border-accent text-on-accent' : 'bg-surface border-field-border text-secondary'}`}
                >
                  {opcao.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[13px] font-normal text-success flex items-center gap-2">
                <DollarSign size={12} /> Mensalidade base (€)
              </label>
              {eProfessor ? (
                <div data-testid="mensalidade-calculada" className="w-full bg-page border border-success/30 p-4 rounded-[10px] text-success font-semibold">
                  {formatarMoeda(mensalidadeCalculada)}
                  <p className="text-xs text-secondary font-normal mt-1">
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
                  className="w-full bg-surface border border-success/30 p-4 rounded-lg focus:border-success transition-colors duration-150 text-success font-semibold"
                />
              )}
            </div>
          </div>

          <div className="space-y-3">
            <label className="text-[13px] font-normal text-secondary flex items-center gap-2"><Calendar size={14} /> Dias previstos de frequência</label>
            <div className="flex flex-wrap gap-2">
              {diasSemana.map(d => (
                <button key={d.id} type="button" onClick={() => toggleDia(d.id)} className={`flex-1 min-w-27.5 p-3 rounded-lg border text-xs font-medium transition-colors duration-150 ${diasSelecionados.includes(d.id) ? 'bg-accent border-accent' : 'bg-surface border-field-border text-secondary'}`}>
                  {d.label}
                </button>
              ))} 
            </div>
          </div>
        </div>

        <hr className="border-border" />

        {/* 3. PERMISSÕES E COMPLIANCE */}
        <div className="space-y-6">
          <h2 className="text-[13px] font-normal text-accent">3. Permissões e compliance</h2>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {valorJoia !== null && (
              <div className="bg-page p-5 rounded-[10px] border border-border flex items-center justify-between md:col-span-2">
                <div>
                  <p className="font-semibold text-sm">Cobrar jóia de inscrição ({formatarMoeda(valorJoia)})</p>
                  {!cobrarJoia && (
                    <p data-testid="joia-isento-texto" className="text-xs text-secondary mt-1">Aluno que já frequentava o centro — fica registado como isento.</p>
                  )}
                </div>
                <button type="button" data-testid="joia-interruptor" role="switch" aria-checked={cobrarJoia} aria-label="Cobrar jóia de inscrição" onClick={() => setCobrarJoia(!cobrarJoia)} className={`min-h-11 min-w-11 flex items-center justify-center transition-colors ${cobrarJoia ? 'text-accent' : 'text-secondary'}`}>
                  {cobrarJoia ? <ToggleRight size={40} /> : <ToggleLeft size={40} />}
                </button>
              </div>
            )}

            <div className={`p-5 rounded-[10px] border transition-colors duration-150 flex items-center justify-between ${usaApp ? 'bg-page border-accent/30' : 'bg-surface/50 border-border opacity-70'}`}>
              <div className="flex items-center gap-3">
                <Smartphone size={20} className={usaApp ? 'text-accent' : 'text-secondary'} />
                <div>
                  <p className="font-semibold text-sm">Usa telemóvel?</p>
                  <p className="text-[13px] text-secondary font-normal">{usaApp ? 'Faz check-in pela app' : 'Check-in feito pelo admin'}</p>
                </div>
              </div>
              <button type="button" onClick={() => setUsaApp(!usaApp)} className={`transition-colors ${usaApp ? 'text-accent' : 'text-secondary'}`}>
                {usaApp ? <ToggleRight size={40} /> : <ToggleLeft size={40} />}
              </button>
            </div>

            <SaidaEscolha valor={saidaAutorizada} onChange={(v) => { setSaidaAutorizada(v); setSaidaErro(false); }} erro={saidaErro} />

            <div className={`p-5 rounded-[10px] border transition-colors duration-150 flex items-center justify-between ${!eMaiorDe13() ? 'bg-surface/50 border-border opacity-60' : 'bg-page border-warning/20'}`}>
              <div className="flex items-center gap-3">
                <BrainCircuit size={20} className={!eMaiorDe13() ? 'text-secondary' : 'text-warning'} />
                <div>
                  <p className="font-semibold text-sm">Acesso LabAI</p>
                  <p className="text-[13px] text-secondary font-normal">{eMaiorDe13() ? 'Consentimento parental' : 'Bloqueado < 13 anos'}</p>
                </div>
              </div>
              {eMaiorDe13() ? (
                <button type="button" onClick={() => setConsentimentoIa(!consentimentoIa)} className={`transition-colors ${consentimentoIa ? 'text-warning' : 'text-secondary'}`}>
                  {consentimentoIa ? <ToggleRight size={40} /> : <ToggleLeft size={40} />}
                </button>
              ) : (
                <ShieldAlert size={24} className="text-secondary" />
              )}
            </div>
          </div>
          
          {!eMaiorDe13() && dataNascimento && (
            <p className="text-xs text-danger font-semibold bg-danger-bg p-3 rounded-lg flex items-center gap-2">
              <Baby size={14} /> Nota: Menores de 13 anos não podem aceder a ferramentas de IA.
            </p>
          )}
        </div>

        <button 
          type="submit"
          disabled={isSubmitting || uploading || !anoEscolar}
          className="w-full bg-accent hover:bg-accent-hover text-on-accent p-5 rounded-lg font-medium flex items-center justify-center gap-3 transition-colors duration-150 active:scale-[0.98] disabled:opacity-50"
        >
          {isSubmitting ? <Loader2 className="animate-spin" /> : <Save size={20} />}
          {isSubmitting ? 'A criar acessos...' : 'Finalizar matrícula'}
        </button>
      </form>
      <StatusToast toast={toast} />
    </main>
  );
}