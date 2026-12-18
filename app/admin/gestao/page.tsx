'use client';

import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import FeriasConfig from './FeriasConfig';
import AvisosEmailConfig from './AvisosEmailConfig';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { formatarMoeda } from '@/lib/moeda';
import {
  obterCustosDoMes, obterMesesComDados, listaDeMeses, somarMeses, mesParaData, mensagemErroCusto,
  estadoCustoFixoNoMes, valorNoMes,
  type CustosDoMes, type CustoFixoNoMes, type PeriodoCustoFixo,
} from '@/lib/custos';
import { format } from 'date-fns';
import { pt } from 'date-fns/locale';
import {
  Building2, Save, Loader2, DollarSign, ChevronLeft, ChevronRight, ChevronDown, ChevronUp,
  Plus, X, Trash2, RefreshCw, Receipt, GraduationCap, Pencil, Bell, Users,
  Layers, Calculator, AlertTriangle, Ban, LogIn, CalendarClock, Landmark,
} from 'lucide-react';
import {
  CICLOS_INFO, LABEL_CICLO, cicloDoAno, escolherPrecoPorAlunos, valorCobrado,
  parseValorEuro, formatarValorPtPt, agruparPrecosCiclo, obterPrecosCiclo,
  validarLinhasCiclo, guardarPrecosCiclo,
  type Ciclo, type TipoPrecoCiclo, type PrecoCiclo, type LinhaCicloFormulario,
} from '@/lib/precosCiclo';
import CampoData from '@/lib/CampoData';
import { useConfirmar } from '@/lib/ConfirmDialog';
import { mesDeAno } from '@/lib/formatoDatas';

/** 1.5 → «1,50» (para campos de preço; o símbolo € fica ao lado). */
const decimalPt = (n: unknown): string => (Number.isFinite(Number(n)) ? Number(n).toFixed(2).replace('.', ',') : '');
const MESES_ABREV = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];

const CATEGORIAS_DESPESA = ['Professores', 'Materiais', 'Comida', 'Outros'];

// Mesma convenção de tarifa_tipo já usada em tarifas_professor_disciplina (Equipa).
const TIPOS_PRECO_FAMILIA = [
  { valor: 'fixo', label: 'Fixo por sessão' },
  { valor: 'por_hora', label: 'Por hora' },
] as const;
const TIPO_PRECO_LABEL: Record<string, string> = { fixo: 'Fixo por sessão', por_hora: 'Por hora' };

const ABAS_GESTAO = [
  { id: 'custos', label: 'Custos' },
  { id: 'precos', label: 'Preços' },
  { id: 'regras', label: 'Regras' },
] as const;
type AbaGestao = typeof ABAS_GESTAO[number]['id'];

function GestaoTotalPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast, showError, showSuccess } = useStatusToast();
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);

  const [nomeCentro, setNomeCentro] = useState('');
  const [avisoAlteracoesAtivo, setAvisoAlteracoesAtivo] = useState(false);
  const [salvandoAviso, setSalvandoAviso] = useState(false);
  const [modoPresencas, setModoPresencas] = useState<'individual' | 'lista_dia'>('individual');
  const [salvandoModoPresencas, setSalvandoModoPresencas] = useState(false);
  const [checkinAluno, setCheckinAluno] = useState<'botao_unico' | 'disciplina'>('disciplina');
  const [salvandoCheckinAluno, setSalvandoCheckinAluno] = useState(false);
  const [alunoCancelaAtivo, setAlunoCancelaAtivo] = useState(false);
  const [salvandoAlunoCancela, setSalvandoAlunoCancela] = useState(false);
  const [horasGratisTexto, setHorasGratisTexto] = useState('24');
  const [salvandoHorasGratis, setSalvandoHorasGratis] = useState(false);
  const [erroHorasGratis, setErroHorasGratis] = useState<string | null>(null);

  // Mensalidade e dia fora do horário (config_centro.dia_limite_mensalidade
  // e valor_dia_fora_horario) — um só PATCH para os dois, mesmo padrão do
  // "Nome da Instituição" acima.
  const [diaLimiteTexto, setDiaLimiteTexto] = useState('8');
  const [valorDiaForaTexto, setValorDiaForaTexto] = useState('0');
  const [salvandoRegrasExtras, setSalvandoRegrasExtras] = useState(false);
  const [sucessoRegrasExtras, setSucessoRegrasExtras] = useState(false);
  const [erroRegrasExtras, setErroRegrasExtras] = useState<string | null>(null);

  // Jóia de inscrição (config_centro.valor_joia): vazio = sem jóia.
  const [valorJoiaTexto, setValorJoiaTexto] = useState('');
  const [salvandoJoia, setSalvandoJoia] = useState(false);
  const [sucessoJoia, setSucessoJoia] = useState(false);
  const [erroJoia, setErroJoia] = useState<string | null>(null);

  // Dados bancários do centro (config_centro.iban e iban_beneficiario) —
  // mostrados na Área dos Encarregados via dados_pagamento_centro().
  const [ibanTexto, setIbanTexto] = useState('');
  const [beneficiarioTexto, setBeneficiarioTexto] = useState('');
  const [salvandoDadosBancarios, setSalvandoDadosBancarios] = useState(false);
  const [sucessoDadosBancarios, setSucessoDadosBancarios] = useState(false);
  const [erroDadosBancarios, setErroDadosBancarios] = useState<string | null>(null);

  const [servicos, setServicos] = useState<any[]>([]);

  const [showNovoServico, setShowNovoServico] = useState(false);
  const [novoNome, setNovoNome] = useState('');
  const [novoPreco, setNovoPreco] = useState('');
  const [novoCusto, setNovoCusto] = useState('');
  const [criarError, setCriarError] = useState<string | null>(null);
  const [criando, setCriando] = useState(false);

  // Custos do centro (fixos + variáveis) — lib/custos.ts calcula os números;
  // aqui só o estado do ecrã, para Gestão e Performance nunca divergirem.
  const [centroId, setCentroId] = useState<string | null>(null);
  const [mesSelecionado, setMesSelecionado] = useState(() => getHojeLisboa().slice(0, 7));
  const [mesesDisponiveis, setMesesDisponiveis] = useState<string[]>([getHojeLisboa().slice(0, 7)]);
  const [custosMes, setCustosMes] = useState<CustosDoMes>({ fixos: [], variaveis: [], totalFixos: 0, totalVariaveis: 0, totalGeral: 0 });
  const [loadingCustos, setLoadingCustos] = useState(true);

  // Novo custo fixo
  const [showNovoFixo, setShowNovoFixo] = useState(false);
  const [novoFixoDescricao, setNovoFixoDescricao] = useState('');
  const [novoFixoCategoria, setNovoFixoCategoria] = useState('Outros');
  const [novoFixoValor, setNovoFixoValor] = useState('');
  const [novoFixoDesde, setNovoFixoDesde] = useState(() => getHojeLisboa().slice(0, 7));
  const [criandoFixo, setCriandoFixo] = useState(false);
  const [criarFixoError, setCriarFixoError] = useState<string | null>(null);

  // Custos fixos terminados/futuros do mês selecionado — fechado por defeito
  const [mostrarInativos, setMostrarInativos] = useState(false);

  // Alterar valor de um custo fixo ativo
  const [alterandoId, setAlterandoId] = useState<string | null>(null);
  const [alterarValor, setAlterarValor] = useState('');
  const [alterarDesde, setAlterarDesde] = useState('');
  const [alterando, setAlterando] = useState(false);
  const [alterarError, setAlterarError] = useState<string | null>(null);

  // Terminar um custo fixo ativo
  const [terminandoId, setTerminandoId] = useState<string | null>(null);
  const [terminarAPartir, setTerminarAPartir] = useState('');
  const [terminando, setTerminando] = useState(false);
  const [terminarError, setTerminarError] = useState<string | null>(null);

  // Novo custo variável
  const [showNovoVariavel, setShowNovoVariavel] = useState(false);
  const [varCategoria, setVarCategoria] = useState('Outros');
  const [varDescricao, setVarDescricao] = useState('');
  const [varValor, setVarValor] = useState('');
  const [varData, setVarData] = useState(() => getHojeLisboa());
  const [criandoVariavel, setCriandoVariavel] = useState(false);
  const [criarVariavelError, setCriarVariavelError] = useState<string | null>(null);

  // Preços de explicações à família (precos_explicacoes_familia) — mesma
  // estrutura de estado das exceções de tarifa em Equipa (Fase 2), para as
  // duas telas não derivarem por pequenas diferenças de implementação.
  const [subjects, setSubjects] = useState<any[]>([]);
  const [precosFamilia, setPrecosFamilia] = useState<any[]>([]);
  const [precoEditandoId, setPrecoEditandoId] = useState<string | null>(null); // null = formulário fechado, 'novo' = a criar
  const [precoDisciplinaId, setPrecoDisciplinaId] = useState('');
  const [precoAno, setPrecoAno] = useState(''); // '' = todos os anos
  const [precoTipo, setPrecoTipo] = useState('');
  const [precoValor, setPrecoValor] = useState('');
  const [savingPreco, setSavingPreco] = useState(false);

  // Preços de explicações por ciclo (precos_explicacoes_ciclo) — lib/precosCiclo.ts
  // tem os tipos, o mapeamento ano->ciclo, a escolha por nº de alunos e o
  // carregar/guardar; aqui só o estado do formulário e os avisos.
  const [linhasCiclo, setLinhasCiclo] = useState<LinhaCicloFormulario[]>(
    CICLOS_INFO.map((c) => ({ ciclo: c.ciclo, individual: '', grupo: '' }))
  );
  const [tipoCiclo, setTipoCiclo] = useState<TipoPrecoCiclo>('fixo');
  const [escaloesExtraCiclo, setEscaloesExtraCiclo] = useState<PrecoCiclo[]>([]);
  const [errosCiclo, setErrosCiclo] = useState<Record<Ciclo, { individual?: string; grupo?: string }>>({} as any);
  const [dirtyCiclo, setDirtyCiclo] = useState(false);
  const [salvandoCiclo, setSalvandoCiclo] = useState(false);

  const [simAno, setSimAno] = useState('6');
  const [simAlunos, setSimAlunos] = useState('1');
  const [simHoras, setSimHoras] = useState('1');

  // Separador ativo — guardado no endereço (?aba=custos|precos|regras), nunca
  // em estado local: sem parâmetro ou valor inválido cai em "custos", para
  // abrir o endereço direto ou recarregar mostrarem sempre o separador certo.
  const abaParam = searchParams.get('aba');
  const abaAtiva: AbaGestao = ABAS_GESTAO.some((a) => a.id === abaParam) ? (abaParam as AbaGestao) : 'custos';
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const mudarAba = (aba: AbaGestao) => {
    router.replace(`/admin/gestao?aba=${aba}`, { scroll: false });
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, indiceAtual: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const proximo = e.key === 'ArrowRight'
      ? (indiceAtual + 1) % ABAS_GESTAO.length
      : (indiceAtual - 1 + ABAS_GESTAO.length) % ABAS_GESTAO.length;
    mudarAba(ABAS_GESTAO[proximo].id);
    tabRefs.current[proximo]?.focus();
  };

  // Bloco recolhível "Exceções por disciplina (avançado)" — começa aberto só
  // se o centro já tiver pelo menos uma exceção quando os dados chegam;
  // depois de o admin tocar no botão, a escolha dele passa a mandar sempre.
  const [excecoesPrecoAbertoManual, setExcecoesPrecoAbertoManual] = useState<boolean | null>(null);
  const excecoesPrecoAbertas = excecoesPrecoAbertoManual !== null ? excecoesPrecoAbertoManual : precosFamilia.length > 0;

  const aplicarPrecosCicloCarregados = (dados: PrecoCiclo[]) => {
    const { porCiclo, extra } = agruparPrecosCiclo(dados);
    setLinhasCiclo(
      CICLOS_INFO.map((c) => ({
        ciclo: c.ciclo,
        individual: porCiclo[c.ciclo].individual ? formatarValorPtPt(porCiclo[c.ciclo].individual!.valor) : '',
        grupo: porCiclo[c.ciclo].grupo ? formatarValorPtPt(porCiclo[c.ciclo].grupo!.valor) : '',
      }))
    );
    setEscaloesExtraCiclo(extra);
    setTipoCiclo(dados[0]?.tipo ?? 'fixo');
    setErrosCiclo({} as any);
    setDirtyCiclo(false);
  };

  const loadTudo = useCallback(async () => {
    try {
      setLoading(true);
      await supabase.auth.refreshSession();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return setIsAdmin(false);

      const configRes = await fetch('/api/config-centro');
      const adminStatus = configRes.ok;
      setIsAdmin(adminStatus);

      if (adminStatus) {
        // Busca os serviços extra; o custo vive em servicos_custos (só
        // admin do centro lê/escreve essa tabela) — serviço sem linha ali
        // fica com custo vazio.
        const { data: servicosRes } = await supabase.from('servicos').select('id, nome, preco, centro_id').order('nome');
        const idsServicos = (servicosRes || []).map((s) => s.id);
        const { data: custosRes } = idsServicos.length
          ? await supabase.from('servicos_custos').select('servico_id, custo').in('servico_id', idsServicos)
          : { data: [] as { servico_id: string; custo: number | null }[] };
        const custoPorServico = new Map((custosRes || []).map((c) => [c.servico_id, c.custo]));
        setServicos((servicosRes || []).map((s) => ({ ...s, custo: custoPorServico.get(s.id) ?? null })));

        // Disciplinas do centro + preços à família — mesma fonte (subjects)
        // e a mesma lógica de anos_aplicaveis já usada em Equipa (Fase 2).
        const centro_id = user?.app_metadata?.centro_id;
        setCentroId(centro_id ?? null);
        if (centro_id) {
          const { data: subjectsRes } = await supabase
            .from('subjects')
            .select('id, name, anos_aplicaveis')
            .eq('centro_id', centro_id)
            .order('name');
          setSubjects(subjectsRes || []);

          const { data: precosRes } = await supabase
            .from('precos_explicacoes_familia')
            .select('*, subjects(name)')
            .eq('centro_id', centro_id)
            .order('ano_escolar', { ascending: true, nullsFirst: true });
          setPrecosFamilia(precosRes || []);

          const precosCicloRes = await obterPrecosCiclo(centro_id);
          aplicarPrecosCicloCarregados(precosCicloRes);
        }

        const config = await configRes.json();
        setNomeCentro(config.nome_centro || '');
        setAvisoAlteracoesAtivo(!!config.aviso_alteracoes_explicacao_ativo);
        setModoPresencas(config.modo_presencas === 'lista_dia' ? 'lista_dia' : 'individual');
        setCheckinAluno(config.checkin_aluno === 'botao_unico' ? 'botao_unico' : 'disciplina');
        setAlunoCancelaAtivo(!!config.aluno_cancela_explicacoes);
        setHorasGratisTexto(
          Number.isInteger(config.cancelamento_gratis_horas) ? String(config.cancelamento_gratis_horas) : '24'
        );
        setDiaLimiteTexto(Number.isInteger(config.dia_limite_mensalidade) ? String(config.dia_limite_mensalidade) : '8');
        setValorDiaForaTexto(config.valor_dia_fora_horario != null ? String(config.valor_dia_fora_horario) : '0');
        setValorJoiaTexto(config.valor_joia != null ? String(config.valor_joia) : '');
        setIbanTexto(config.iban || '');
        setBeneficiarioTexto(config.iban_beneficiario || '');
      }
    } catch (error) {
      console.error("Erro no load:", error);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => { loadTudo(); }, [loadTudo]);

  const handleSaveCentro = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSubmitting(true);
    const res = await fetch('/api/config-centro', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome_centro: nomeCentro }),
    });

    if (res.ok) {
      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } else {
      const body = await res.json().catch(() => ({}));
      setSaveError(body?.error || `Erro ao guardar (${res.status}). Tenta novamente.`);
    }
    setSubmitting(false);
  };

  const handleToggleAvisoAlteracoes = async () => {
    const novoValor = !avisoAlteracoesAtivo;
    setSalvandoAviso(true);
    const res = await fetch('/api/config-centro', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aviso_alteracoes_explicacao_ativo: novoValor }),
    });
    setSalvandoAviso(false);

    if (res.ok) {
      setAvisoAlteracoesAtivo(novoValor);
      showSuccess(novoValor ? 'Avisos às famílias ativados.' : 'Avisos às famílias desativados.');
    } else {
      const body = await res.json().catch(() => ({}));
      showError(body?.error || `Erro ao guardar (${res.status}). Tenta novamente.`);
    }
  };

  const handleAlterarModoPresencas = async (novoValor: 'individual' | 'lista_dia') => {
    if (novoValor === modoPresencas) return;
    setSalvandoModoPresencas(true);
    const res = await fetch('/api/config-centro', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modo_presencas: novoValor }),
    });
    setSalvandoModoPresencas(false);

    if (res.ok) {
      setModoPresencas(novoValor);
      showSuccess(novoValor === 'lista_dia' ? 'Hoje a mostrar a lista do dia.' : 'Hoje a mostrar o check-in individual.');
    } else {
      const body = await res.json().catch(() => ({}));
      showError(body?.error || `Erro ao guardar (${res.status}). Tenta novamente.`);
    }
  };

  const handleAlterarCheckinAluno = async (novoValor: 'botao_unico' | 'disciplina') => {
    if (novoValor === checkinAluno) return;
    setSalvandoCheckinAluno(true);
    const res = await fetch('/api/config-centro', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checkin_aluno: novoValor }),
    });
    setSalvandoCheckinAluno(false);

    if (res.ok) {
      setCheckinAluno(novoValor);
      showSuccess('Guardado.');
    } else {
      const body = await res.json().catch(() => ({}));
      showError(body?.error || `Erro ao guardar (${res.status}). Tenta novamente.`);
    }
  };

  const handleToggleAlunoCancela = async () => {
    const novoValor = !alunoCancelaAtivo;
    setSalvandoAlunoCancela(true);
    const res = await fetch('/api/config-centro', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aluno_cancela_explicacoes: novoValor }),
    });
    setSalvandoAlunoCancela(false);

    if (res.ok) {
      setAlunoCancelaAtivo(novoValor);
      showSuccess(novoValor ? 'Os alunos já podem cancelar explicações.' : 'Cancelamento pelos alunos desativado.');
    } else {
      const body = await res.json().catch(() => ({}));
      showError(body?.error || `Erro ao guardar (${res.status}). Tenta novamente.`);
    }
  };

  const handleGuardarHorasGratis = async () => {
    const valor = parseInt(horasGratisTexto.trim(), 10);
    if (!Number.isInteger(valor) || valor < 0 || valor > 720) {
      setErroHorasGratis('Indica um número de horas entre 0 e 720.');
      return;
    }
    setErroHorasGratis(null);
    setSalvandoHorasGratis(true);
    const res = await fetch('/api/config-centro', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cancelamento_gratis_horas: valor }),
    });
    setSalvandoHorasGratis(false);

    if (res.ok) {
      setHorasGratisTexto(String(valor));
      showSuccess('Prazo de cancelamento gratuito atualizado.');
    } else {
      const body = await res.json().catch(() => ({}));
      showError(body?.error || `Erro ao guardar (${res.status}). Tenta novamente.`);
    }
  };

  const handleGuardarRegrasExtras = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroRegrasExtras(null);

    const dia = parseInt(diaLimiteTexto.trim(), 10);
    if (!Number.isInteger(dia) || dia < 1 || dia > 28) {
      setErroRegrasExtras('Indica um dia entre 1 e 28.');
      return;
    }
    const valor = parseFloat(valorDiaForaTexto.trim().replace(',', '.'));
    if (isNaN(valor) || valor < 0 || valor >= 1000) {
      setErroRegrasExtras('Indica um valor entre 0 e 999,99 €.');
      return;
    }

    setSalvandoRegrasExtras(true);
    const res = await fetch('/api/config-centro', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dia_limite_mensalidade: dia, valor_dia_fora_horario: valor }),
    });
    setSalvandoRegrasExtras(false);

    if (res.ok) {
      setSucessoRegrasExtras(true);
      setTimeout(() => setSucessoRegrasExtras(false), 3000);
    } else {
      const body = await res.json().catch(() => ({}));
      setErroRegrasExtras(
        body?.fieldErrors?.dia_limite_mensalidade || body?.fieldErrors?.valor_dia_fora_horario || body?.error || `Erro ao guardar (${res.status}).`
      );
    }
  };

  const handleGuardarJoia = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroJoia(null);
    const bruto = valorJoiaTexto.trim().replace(',', '.');
    let valor: number | null = null;
    if (bruto !== '') {
      valor = Number(bruto);
      if (Number.isNaN(valor) || valor < 0 || valor > 10000) {
        setErroJoia('Indica um valor entre 0 e 10000 €, ou deixa vazio.');
        return;
      }
    }
    setSalvandoJoia(true);
    const res = await fetch('/api/config-centro', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ valor_joia: valor }),
    });
    setSalvandoJoia(false);
    if (res.ok) {
      setSucessoJoia(true);
      setTimeout(() => setSucessoJoia(false), 3000);
    } else {
      const body = await res.json().catch(() => ({}));
      setErroJoia(body?.fieldErrors?.valor_joia || body?.error || `Erro ao guardar (${res.status}).`);
    }
  };

  const handleGuardarDadosBancarios = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroDadosBancarios(null);

    setSalvandoDadosBancarios(true);
    const res = await fetch('/api/config-centro', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ iban: ibanTexto, iban_beneficiario: beneficiarioTexto }),
    });
    setSalvandoDadosBancarios(false);

    if (res.ok) {
      setSucessoDadosBancarios(true);
      setTimeout(() => setSucessoDadosBancarios(false), 3000);
    } else {
      const body = await res.json().catch(() => ({}));
      setErroDadosBancarios(body?.fieldErrors?.iban || body?.fieldErrors?.iban_beneficiario || body?.error || `Erro ao guardar (${res.status}).`);
    }
  };

  const handleCreateService = async (e: React.FormEvent) => {
    e.preventDefault();
    setCriarError(null);

    const precoNum = parseFloat(novoPreco);
    if (!novoNome.trim()) return setCriarError('O nome é obrigatório.');
    if (isNaN(precoNum) || precoNum < 0) return setCriarError('Preço inválido.');
    const custoTexto = novoCusto.trim();
    const custoNum = custoTexto === '' ? null : parseFloat(custoTexto);
    if (custoTexto !== '' && (custoNum === null || isNaN(custoNum) || custoNum < 0)) return setCriarError('Custo inválido.');

    setCriando(true);
    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) {
      setCriarError('Não foi possível obter o centro. Recarrega a página.');
      setCriando(false);
      return;
    }

    const { data: novoServico, error } = await supabase
      .from('servicos')
      .insert({ nome: novoNome.trim(), preco: precoNum, centro_id })
      .select('id')
      .single();
    if (error || !novoServico) {
      setCriarError(error?.message || 'Erro ao criar serviço.');
      setCriando(false);
      return;
    }

    setNovoNome('');
    setNovoPreco('');
    setNovoCusto('');
    setShowNovoServico(false);

    if (custoNum !== null) {
      const { error: erroCusto } = await supabase
        .from('servicos_custos')
        .upsert({ servico_id: novoServico.id, centro_id, custo: custoNum }, { onConflict: 'servico_id' });
      if (erroCusto) {
        showError('O serviço foi criado, mas o custo não ficou guardado: ' + erroCusto.message);
      }
    }

    loadTudo();
    setCriando(false);
  };

  const updatePrecoServico = async (id: string, preco: string) => {
    const valor = parseFloat(preco);
    if (isNaN(valor)) return;
    const { error } = await supabase.from('servicos').update({ preco: valor }).eq('id', id);
    if (error) {
      showError('Erro ao atualizar preço: ' + error.message);
      return;
    }
    setServicos(prev => prev.map(s => s.id === id ? {...s, preco: valor} : s));
  };

  const updateCustoServico = async (id: string, custo: string) => {
    const bruto = custo.trim();
    const valor = bruto === '' ? null : parseFloat(bruto);
    if (bruto !== '' && (valor === null || isNaN(valor))) return;
    if (valor !== null && valor < 0) {
      showError('O custo não pode ser negativo.');
      return;
    }
    if (!centroId) {
      showError('Não foi possível obter o centro. Recarrega a página.');
      return;
    }
    const { error } = await supabase
      .from('servicos_custos')
      .upsert({ servico_id: id, centro_id: centroId, custo: valor, updated_at: new Date().toISOString() }, { onConflict: 'servico_id' });
    if (error) {
      showError('Erro ao atualizar custo: ' + error.message);
      return;
    }
    setServicos(prev => prev.map(s => s.id === id ? {...s, custo: valor} : s));
  };

  const handleDeleteService = async (id: string, nome: string) => {
    if (await confirmar({ titulo: 'Remover serviço', mensagem: `Remover o serviço "${nome}"?`, confirmarTexto: 'Remover serviço', perigo: true })) {
      await supabase.from('servicos').delete().eq('id', id);
      loadTudo();
    }
  };

  // Recarrega a lista de meses disponíveis + os custos do mês selecionado.
  // Chamada no arranque, quando o mês muda, e depois de qualquer escrita —
  // é a mesma função usada por Gestão e Performance (via lib/custos.ts),
  // para os números nunca divergirem.
  //
  // Guarda contra respostas fora de ordem: trocar de mês depressa dispara um
  // pedido novo a cada clique, sem cancelar os anteriores — sem isto, uma
  // resposta atrasada de um mês já abandonado podia chegar depois da do mês
  // atual e sobrepor-se-lhe, mostrando o total errado durante uns segundos.
  // Cada chamada leva o seu próprio número; só aplica o resultado (sucesso
  // ou erro) se continuar a ser o pedido mais recente quando a resposta chega.
  const pedidoCustosRef = useRef(0);
  const recarregarCustos = useCallback(async () => {
    if (!centroId) return;
    const pedidoId = ++pedidoCustosRef.current;
    setLoadingCustos(true);
    try {
      const [comDados, dadosMes] = await Promise.all([
        obterMesesComDados(centroId),
        obterCustosDoMes(centroId, mesSelecionado),
      ]);
      if (pedidoId !== pedidoCustosRef.current) return; // resposta de um pedido já ultrapassado
      setMesesDisponiveis(listaDeMeses(comDados, getHojeLisboa().slice(0, 7)));
      setCustosMes(dadosMes);
      setLoadingCustos(false);
    } catch (error) {
      if (pedidoId !== pedidoCustosRef.current) return; // erro de um pedido já ultrapassado
      console.error('Erro ao carregar custos:', error);
      setLoadingCustos(false);
    }
  }, [centroId, mesSelecionado]);

  useEffect(() => { recarregarCustos(); }, [recarregarCustos]);
  useEffect(() => { setMostrarInativos(false); }, [mesSelecionado]);

  const mesMaisAntigo = mesesDisponiveis.length > 0 ? mesesDisponiveis[0] : mesSelecionado;
  // Ao contrário da Performance (só olha para trás), aqui um custo fixo pode
  // começar num mês futuro ("a partir de" ao criar) — por isso o avanço não
  // fica preso ao mês atual real, só a um limite generoso para não navegar
  // para sempre.
  const mesLimiteFuturo = somarMeses(getHojeLisboa().slice(0, 7), 24);
  const podeRecuarMes = mesSelecionado > mesMaisAntigo;
  const podeAvancarMes = mesSelecionado < mesLimiteFuturo;
  const handleMesAnterior = () => { if (podeRecuarMes) setMesSelecionado(somarMeses(mesSelecionado, -1)); };
  const handleMesSeguinte = () => { if (podeAvancarMes) setMesSelecionado(somarMeses(mesSelecionado, 1)); };
  const mesParaLabel = (mes: string) => {
    const [ano, m] = mes.split('-').map(Number);
    return mesDeAno(ano, m);
  };
  const mesParaLabelCurto = (mes: string) => {
    const [ano, m] = mes.split('-').map(Number);
    return `${MESES_ABREV[m - 1]} ${ano}`;
  };

  // Separação só de apresentação: a lista principal mostra só os que contam
  // no mês selecionado (os totais não mudam); os restantes ficam na gaveta
  // "Terminados ou futuros", fechada por defeito.
  const fixosAtivos = custosMes.fixos.filter((f) => f.estado === 'ativo');
  const fixosInativos = custosMes.fixos.filter((f) => f.estado !== 'ativo');

  // Soma, mês a mês (aritmética de lib/custos.ts), de tudo o que um custo
  // fixo já contou desde o seu início até ao seu fim real — ou até hoje, se
  // ainda tiver um período em aberto (ate: null). Usada só para o aviso de
  // "Apagar" de um custo já terminado/já contado; os totais mostrados no
  // ecrã nunca passam por aqui.
  const calcularHistoricoCusto = (periodos: PeriodoCustoFixo[]) => {
    const mesAtual = getHojeLisboa().slice(0, 7);
    const inicioMes = periodos.reduce((min, p) => (p.de.slice(0, 7) < min ? p.de.slice(0, 7) : min), periodos[0].de.slice(0, 7));
    const temPeriodoAberto = periodos.some((p) => p.ate === null);
    const fimMes = temPeriodoAberto
      ? mesAtual
      : periodos.reduce((max, p) => {
          const ate = p.ate ? p.ate.slice(0, 7) : inicioMes;
          return ate > max ? ate : max;
        }, inicioMes);
    let total = 0;
    for (let m = inicioMes; m <= fimMes; m = somarMeses(m, 1)) {
      total += valorNoMes(periodos, m) ?? 0;
    }
    return { inicioMes, fimMes, total };
  };

  const handleApagarFixoInativo = async (f: CustoFixoNoMes) => {
    const mesAtual = getHojeLisboa().slice(0, 7);
    const futuro = estadoCustoFixoNoMes(f.periodos, mesAtual).estado === 'nao_comecou';

    if (futuro) {
      if (!await confirmar({ titulo: 'Apagar custo fixo', mensagem: `Apagar o custo fixo "${f.nome}"? Ainda não começou.`, confirmarTexto: 'Apagar custo fixo', perigo: true })) return;
    } else {
      const { inicioMes, fimMes, total } = calcularHistoricoCusto(f.periodos);
      const aviso = `Este custo contou de ${mesParaLabelCurto(inicioMes)} a ${mesParaLabelCurto(fimMes)}, num total de ${formatarMoeda(total)}. Se o apagares, deixa de contar nesses meses e o lucro desses meses muda. Continuar?`;
      if (!await confirmar({ titulo: 'Apagar custo fixo', mensagem: aviso, confirmarTexto: 'Apagar custo fixo', perigo: true })) return;
    }

    const { data, error } = await supabase.from('custos_fixos').delete().eq('id', f.id).select('id');
    if (error) {
      showError('Erro ao apagar custo fixo: ' + mensagemErroCusto(error));
      return;
    }
    if (!data || data.length === 0) {
      showError('Não foi possível apagar — sem permissão.');
      return;
    }
    showSuccess('Custo fixo apagado.');
    recarregarCustos();
  };

  const handleCriarFixo = async (e: React.FormEvent) => {
    e.preventDefault();
    setCriarFixoError(null);
    const nome = novoFixoDescricao.trim();
    if (!nome) return setCriarFixoError('A descrição é obrigatória.');
    const valorNum = parseFloat(novoFixoValor);
    if (isNaN(valorNum) || valorNum <= 0) return setCriarFixoError('Valor inválido.');
    if (!novoFixoDesde) return setCriarFixoError('Escolhe o mês de início.');
    if (!centroId) return setCriarFixoError('Não foi possível obter o centro. Recarrega a página.');

    setCriandoFixo(true);
    const { data: custoNovo, error: errCusto } = await supabase
      .from('custos_fixos')
      .insert({ nome, categoria: novoFixoCategoria, centro_id: centroId })
      .select('id')
      .single();

    if (errCusto || !custoNovo) {
      setCriarFixoError(mensagemErroCusto(errCusto || { message: 'Erro ao criar custo fixo.' }));
      setCriandoFixo(false);
      return;
    }

    const { error: errPeriodo } = await supabase.from('custos_fixos_periodos').insert({
      custo_id: custoNovo.id,
      centro_id: centroId,
      de: mesParaData(novoFixoDesde),
      ate: null,
      valor: valorNum,
    });

    if (errPeriodo) {
      await supabase.from('custos_fixos').delete().eq('id', custoNovo.id);
      setCriarFixoError(mensagemErroCusto(errPeriodo));
      setCriandoFixo(false);
      return;
    }

    setNovoFixoDescricao('');
    setNovoFixoCategoria('Outros');
    setNovoFixoValor('');
    setNovoFixoDesde(getHojeLisboa().slice(0, 7));
    setShowNovoFixo(false);
    setCriandoFixo(false);
    showSuccess('Custo fixo criado.');
    recarregarCustos();
  };

  const handleApagarFixo = async (id: string, nome: string) => {
    if (!await confirmar({ titulo: 'Apagar custo fixo', mensagem: `Apagar o custo fixo "${nome}"? Deixa de contar em todos os meses.`, confirmarTexto: 'Apagar custo fixo', perigo: true })) return;
    const { error } = await supabase.from('custos_fixos').delete().eq('id', id);
    if (error) {
      showError('Erro ao apagar custo fixo: ' + mensagemErroCusto(error));
      return;
    }
    showSuccess('Custo fixo apagado.');
    recarregarCustos();
  };

  const abrirAlterarValor = (custo: CustoFixoNoMes) => {
    setTerminandoId(null);
    setTerminarError(null);
    setAlterandoId(custo.id);
    setAlterarValor(custo.valor != null ? String(custo.valor) : '');
    setAlterarDesde(mesSelecionado);
    setAlterarError(null);
  };
  const fecharAlterarValor = () => {
    setAlterandoId(null);
    setAlterarValor('');
    setAlterarError(null);
  };

  const handleConfirmarAlterarValor = async (e: React.FormEvent) => {
    e.preventDefault();
    setAlterarError(null);
    const valorNum = parseFloat(alterarValor);
    if (isNaN(valorNum) || valorNum <= 0) return setAlterarError('Valor inválido.');
    if (!alterarDesde) return setAlterarError('Escolhe o mês.');
    if (!alterandoId) return;

    setAlterando(true);
    const { error } = await supabase.rpc('alterar_valor_custo_fixo', {
      p_custo: alterandoId,
      p_de: mesParaData(alterarDesde),
      p_valor: valorNum,
    });
    setAlterando(false);

    if (error) {
      setAlterarError(mensagemErroCusto(error));
      return;
    }

    showSuccess('Valor atualizado.');
    fecharAlterarValor();
    recarregarCustos();
  };

  const abrirTerminar = (custo: CustoFixoNoMes) => {
    setAlterandoId(null);
    setAlterarError(null);
    setTerminandoId(custo.id);
    setTerminarAPartir(mesSelecionado);
    setTerminarError(null);
  };
  const fecharTerminar = () => {
    setTerminandoId(null);
    setTerminarAPartir('');
    setTerminarError(null);
  };

  const handleConfirmarTerminar = async (e: React.FormEvent) => {
    e.preventDefault();
    setTerminarError(null);
    if (!terminarAPartir) return setTerminarError('Escolhe o mês.');
    if (!terminandoId) return;

    setTerminando(true);
    const { error } = await supabase.rpc('terminar_custo_fixo', {
      p_custo: terminandoId,
      p_a_partir_de: mesParaData(terminarAPartir),
    });
    setTerminando(false);

    if (error) {
      setTerminarError(mensagemErroCusto(error));
      return;
    }

    showSuccess('Custo fixo terminado.');
    fecharTerminar();
    recarregarCustos();
  };

  const abrirNovoVariavel = () => {
    const hoje = getHojeLisboa();
    setVarCategoria('Outros');
    setVarDescricao('');
    setVarValor('');
    setVarData(hoje.slice(0, 7) === mesSelecionado ? hoje : mesParaData(mesSelecionado));
    setCriarVariavelError(null);
    setShowNovoVariavel(true);
  };

  const handleCriarVariavel = async (e: React.FormEvent) => {
    e.preventDefault();
    setCriarVariavelError(null);
    const valorNum = parseFloat(varValor);
    if (!varCategoria) return setCriarVariavelError('Escolhe uma categoria.');
    if (isNaN(valorNum) || valorNum <= 0) return setCriarVariavelError('Valor inválido.');
    if (!varData) return setCriarVariavelError('Escolhe a data.');
    if (!centroId) return setCriarVariavelError('Não foi possível obter o centro. Recarrega a página.');

    setCriandoVariavel(true);
    const { error } = await supabase.from('despesas').insert({
      categoria: varCategoria,
      tipo: 'variavel',
      descricao: varDescricao.trim() || null,
      valor: valorNum,
      data: varData,
      recorrente: false,
      centro_id: centroId,
    });
    setCriandoVariavel(false);

    if (error) {
      setCriarVariavelError('Erro ao registar custo: ' + error.message);
      return;
    }

    setShowNovoVariavel(false);
    showSuccess('Custo variável registado.');
    recarregarCustos();
  };

  const handleApagarVariavel = async (id: string, categoria: string, valor: number) => {
    if (!await confirmar({ titulo: 'Remover custo', mensagem: `Remover este custo (${categoria} — ${formatarMoeda(valor)})?`, confirmarTexto: 'Remover custo', perigo: true })) return;
    const { error } = await supabase.from('despesas').delete().eq('id', id);
    if (error) {
      showError('Erro ao remover: ' + error.message);
      return;
    }
    recarregarCustos();
  };

  // --- Preços de explicações à família — mesmo padrão das exceções de tarifa em Equipa (Fase 2) ---
  const anosParaDisciplina = (disciplinaId: string) => {
    const disciplina = subjects.find((s) => String(s.id) === disciplinaId);
    if (!disciplina?.anos_aplicaveis || disciplina.anos_aplicaveis.length === 0) {
      return Array.from({ length: 12 }, (_, i) => i + 1);
    }
    return [...disciplina.anos_aplicaveis].sort((a: number, b: number) => a - b);
  };

  const abrirNovoPreco = () => {
    setPrecoEditandoId('novo');
    setPrecoDisciplinaId('');
    setPrecoAno('');
    setPrecoTipo('');
    setPrecoValor('');
  };

  const editarPreco = (preco: any) => {
    setPrecoEditandoId(preco.id);
    setPrecoDisciplinaId(String(preco.disciplina_id));
    setPrecoAno(preco.ano_escolar != null ? String(preco.ano_escolar) : '');
    setPrecoTipo(preco.tipo);
    setPrecoValor(preco.valor.toString());
  };

  const fecharFormPreco = () => {
    setPrecoEditandoId(null);
    setPrecoDisciplinaId('');
    setPrecoAno('');
    setPrecoTipo('');
    setPrecoValor('');
  };

  const handleSalvarPreco = async () => {
    if (!precoDisciplinaId) {
      showError('Escolhe a disciplina.');
      return;
    }
    if (!precoTipo) {
      showError('Escolhe o tipo de preço.');
      return;
    }
    const valor = parseFloat(precoValor);
    if (isNaN(valor) || valor < 0) {
      showError('Indica um valor válido.');
      return;
    }

    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) {
      showError('Não foi possível obter o centro. Recarrega a página.');
      return;
    }

    setSavingPreco(true);
    const payload = {
      centro_id,
      disciplina_id: Number(precoDisciplinaId),
      ano_escolar: precoAno === '' ? null : Number(precoAno),
      tipo: precoTipo,
      valor,
    };

    const { error } =
      precoEditandoId && precoEditandoId !== 'novo'
        ? await supabase.from('precos_explicacoes_familia').update(payload).eq('id', precoEditandoId)
        : await supabase.from('precos_explicacoes_familia').insert(payload);

    setSavingPreco(false);

    if (error) {
      if (error.code === '23505') {
        showError('Já existe um preço para esta disciplina e ano — edita o que já existe em vez de criar outro.');
      } else {
        showError('Erro ao guardar preço: ' + error.message);
      }
      return;
    }

    showSuccess('Preço guardado.');
    fecharFormPreco();
    const { data } = await supabase
      .from('precos_explicacoes_familia')
      .select('*, subjects(name)')
      .eq('centro_id', centro_id)
      .order('ano_escolar', { ascending: true, nullsFirst: true });
    setPrecosFamilia(data || []);
  };

  const handleApagarPreco = async (id: string) => {
    if (!await confirmar({ titulo: 'Remover preço', mensagem: 'Remover este preço?', confirmarTexto: 'Remover preço', perigo: true })) return;
    const { error } = await supabase.from('precos_explicacoes_familia').delete().eq('id', id);
    if (error) {
      showError('Erro ao remover preço: ' + error.message);
      return;
    }
    setPrecosFamilia((prev) => prev.filter((p) => p.id !== id));
    showSuccess('Preço removido.');
  };

  // --- Preços de explicações por ciclo (precos_explicacoes_ciclo) ---
  const atualizarLinhaCiclo = (ciclo: Ciclo, campo: 'individual' | 'grupo', valor: string) => {
    setLinhasCiclo((prev) => prev.map((l) => (l.ciclo === ciclo ? { ...l, [campo]: valor } : l)));
    setErrosCiclo((prev) => ({ ...prev, [ciclo]: undefined }) as any);
    setDirtyCiclo(true);
  };

  const handleTrocarTipoCiclo = (novoTipo: TipoPrecoCiclo) => {
    if (novoTipo === tipoCiclo) return;
    setTipoCiclo(novoTipo);
    setDirtyCiclo(true);
  };

  const handleGuardarPrecosCiclo = async () => {
    const erros = validarLinhasCiclo(linhasCiclo);
    if (Object.keys(erros).length > 0) {
      setErrosCiclo(erros);
      showError('Corrige os valores assinalados.');
      return;
    }
    setErrosCiclo({} as any);

    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) {
      showError('Não foi possível obter o centro. Recarrega a página.');
      return;
    }

    setSalvandoCiclo(true);
    try {
      await guardarPrecosCiclo(centro_id, linhasCiclo, tipoCiclo, escaloesExtraCiclo);
      showSuccess('Preços guardados.');
      const novos = await obterPrecosCiclo(centro_id);
      aplicarPrecosCicloCarregados(novos);
    } catch (e: any) {
      showError(e?.message || 'Erro ao guardar preços.');
    } finally {
      setSalvandoCiclo(false);
    }
  };

  if (loading) return (
    <div className="min-h-screen bg-page flex items-center justify-center">
      <Loader2 className="animate-spin text-accent" size={40} />
    </div>
  );

  if (isAdmin === false) return (
    <div className="min-h-screen bg-page flex flex-col items-center justify-center p-8 text-center">
      <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Acesso restrito</h1>
      <p className="text-secondary text-sm mt-2">Esta área é só para a direção.</p>
    </div>
  );

  // --- Derivados de preços por ciclo (avisos + simulador) — sempre a partir
  // do formulário atual, gravado ou não, nunca de uma cópia à parte. ---
  const unidadeCiclo = tipoCiclo === 'por_hora' ? 'hora' : 'sessão';

  const avisosCiclo = linhasCiclo
    .map((l) => {
      if (l.individual.trim() === '') {
        return { ciclo: l.ciclo, texto: `${LABEL_CICLO[l.ciclo]}: sem preço individual; as sessões deste ciclo ficam «sem preço».` };
      }
      const individual = parseValorEuro(l.individual);
      const grupo = parseValorEuro(l.grupo);
      if (individual !== null && grupo !== null && grupo > individual) {
        return { ciclo: l.ciclo, texto: `${LABEL_CICLO[l.ciclo]}: o preço de grupo é superior ao individual. Confirma.` };
      }
      return null;
    })
    .filter((a): a is { ciclo: Ciclo; texto: string } => a !== null);

  const cicloSimulador = cicloDoAno(Number(simAno) || 1);
  const linhaSimulador = linhasCiclo.find((l) => l.ciclo === cicloSimulador);
  const candidatosSimulador: { alunosAPartirDe: number; valor: number }[] = [];
  if (linhaSimulador) {
    const individualSim = parseValorEuro(linhaSimulador.individual);
    const grupoSim = parseValorEuro(linhaSimulador.grupo);
    if (individualSim !== null) candidatosSimulador.push({ alunosAPartirDe: 1, valor: individualSim });
    if (grupoSim !== null) candidatosSimulador.push({ alunosAPartirDe: 2, valor: grupoSim });
  }
  const numAlunosSimulador = Number(simAlunos) || 1;
  const horasSimulador = Number(simHoras) || 0;
  const precoEscolhidoSimulador = escolherPrecoPorAlunos(candidatosSimulador, numAlunosSimulador);
  let textoSimulador: string;
  if (!precoEscolhidoSimulador) {
    textoSimulador = 'Sem preço definido para este ciclo.';
  } else {
    const porAluno = valorCobrado({ tipo: tipoCiclo, valor: precoEscolhidoSimulador.valor }, horasSimulador);
    textoSimulador = `Cada aluno do ${simAno}.º ano paga ${formatarMoeda(porAluno)}.`;
    if (numAlunosSimulador > 1) {
      textoSimulador += ` (o centro cobra ${formatarMoeda(porAluno * numAlunosSimulador)} no total)`;
    }
  }

  return (
    <main className="min-h-screen min-w-0 bg-page p-4 md:p-12 text-primary font-sans">
      <header className="mb-8 flex justify-between items-end gap-4 max-w-6xl mx-auto">
        <div>
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Gestão</h1>
          <p className="text-secondary text-sm mt-1.5">Custos, preços e regras do centro</p>
        </div>
        <button
          onClick={loadTudo}
          aria-label="Atualizar dados"
          className="min-h-11 px-4 flex items-center justify-center gap-2 bg-surface rounded-lg border border-field-border text-secondary text-[15px] font-medium hover:text-accent transition-colors duration-150 hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <RefreshCw size={18} aria-hidden="true" /> Atualizar
        </button>
      </header>

      <div className="grid grid-cols-1 max-w-6xl mx-auto mb-8">
        <div role="tablist" aria-label="Secções de gestão" className="min-w-0 flex gap-2 overflow-x-auto pb-1">
          {ABAS_GESTAO.map((t, i) => (
            <button
              key={t.id}
              ref={(el) => { tabRefs.current[i] = el; }}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={abaAtiva === t.id}
              aria-controls={`painel-${t.id}`}
              tabIndex={abaAtiva === t.id ? 0 : -1}
              onClick={() => mudarAba(t.id)}
              onKeyDown={(e) => handleTabKeyDown(e, i)}
              className={`shrink-0 min-h-11 px-4 sm:px-5 py-2.5 rounded-lg font-medium text-sm whitespace-nowrap transition-colors duration-150 ${
                abaAtiva === t.id ? 'bg-accent text-on-accent' : 'bg-surface text-secondary border border-field-border hover:text-primary'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {abaAtiva === 'custos' && (
      <div role="tabpanel" id="painel-custos" aria-labelledby="tab-custos" className="grid grid-cols-1 max-w-6xl mx-auto">
        {/* CUSTOS DO CENTRO (fixos + variáveis) */}
        <section className="bg-surface border border-border p-5 md:p-6 rounded-[10px]">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
            <h3 className="font-serif font-semibold text-[21px] text-primary">Custos do centro</h3>
            <div className="flex items-center bg-surface border border-field-border rounded-lg overflow-hidden shrink-0 self-start sm:self-auto">
              <button
                type="button"
                onClick={handleMesAnterior}
                disabled={!podeRecuarMes}
                aria-label="Mês anterior"
                className="min-h-11 min-w-11 flex items-center justify-center hover:bg-raised text-secondary hover:text-primary transition-colors duration-150 disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed"
              >
                <ChevronLeft size={18} />
              </button>
              <div className="px-3 text-center min-w-32" data-mes-selecionado={mesSelecionado}>
                <p className="text-sm font-medium text-primary first-letter:uppercase">{mesParaLabel(mesSelecionado)}</p>
              </div>
              <button
                type="button"
                onClick={handleMesSeguinte}
                disabled={!podeAvancarMes}
                aria-label="Mês seguinte"
                className="min-h-11 min-w-11 flex items-center justify-center hover:bg-raised text-secondary hover:text-primary transition-colors duration-150 disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed"
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </div>

          {/* Totais do mês: uma só caixa, três colunas */}
          <dl className="grid grid-cols-1 sm:grid-cols-3 sm:divide-x divide-y sm:divide-y-0 divide-divider border border-border rounded-[10px] mb-8">
            <div className="p-4">
              <dt className="text-[13px] text-secondary">Fixos</dt>
              <dd className="tabular-nums font-semibold text-lg mt-1">{loadingCustos ? '…' : formatarMoeda(custosMes.totalFixos)}</dd>
            </div>
            <div className="p-4">
              <dt className="text-[13px] text-secondary">Variáveis</dt>
              <dd className="tabular-nums font-semibold text-lg mt-1">{loadingCustos ? '…' : formatarMoeda(custosMes.totalVariaveis)}</dd>
            </div>
            <div className="p-4">
              <dt className="text-[13px] text-secondary">Total do mês</dt>
              <dd className="serif-caderno tabular-nums text-[28px] leading-none text-accent mt-1.5">{loadingCustos ? '…' : formatarMoeda(custosMes.totalGeral)}</dd>
            </div>
          </dl>

          {loadingCustos ? (
            <div className="flex justify-center py-16">
              <Loader2 className="animate-spin text-accent" size={28} />
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              {/* CUSTOS FIXOS */}
              <div>
                <div className="flex justify-between items-center mb-4">
                  <h4 className="font-serif font-semibold text-[18px]">Custos fixos</h4>
                  <button
                    type="button"
                    onClick={() => { setShowNovoFixo(v => !v); setCriarFixoError(null); }}
                    aria-label="Novo custo fixo"
                    aria-expanded={showNovoFixo}
                    className={`min-h-11 px-4 gap-2 text-sm font-medium flex items-center justify-center rounded-lg border transition-colors duration-150 ${showNovoFixo ? 'bg-raised text-primary border-field-border' : 'bg-surface text-primary border-field-border hover:bg-raised'}`}
                  >
                    {showNovoFixo ? <X size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />} Novo custo fixo
                  </button>
                </div>

                {showNovoFixo && (
                  <form onSubmit={handleCriarFixo} className="mb-5 border-t border-divider pt-4 space-y-4">
                    <div className="space-y-1">
                      <label className="block text-sm font-medium text-secondary mb-1.5">Descrição</label>
                      <input
                        type="text"
                        value={novoFixoDescricao}
                        onChange={e => setNovoFixoDescricao(e.target.value)}
                        placeholder="ex: Renda, Salário Professores"
                        className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
                        autoFocus
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <div className="flex-1 space-y-1">
                        <label className="block text-sm font-medium text-secondary mb-1.5">Categoria</label>
                        <select
                          value={novoFixoCategoria}
                          onChange={e => setNovoFixoCategoria(e.target.value)}
                          className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150 appearance-none"
                        >
                          {CATEGORIAS_DESPESA.map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                      </div>
                      <div className="w-full sm:w-32 space-y-1">
                        <label className="block text-sm font-medium text-secondary mb-1.5">Valor mensal (€)</label>
                        <input
                          type="number"
                          value={novoFixoValor}
                          onChange={e => setNovoFixoValor(e.target.value)}
                          placeholder="0.00"
                          min="0"
                          step="0.01"
                          className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] tabular-nums transition-colors duration-150"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-sm font-medium text-secondary mb-1.5">A partir de</label>
                      <CampoData tipo="mes"
                        value={novoFixoDesde}
                        onChange={e => setNovoFixoDesde(e.target.value)}
                        className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
                      />
                    </div>
                    {criarFixoError && <p className="text-danger text-[13px] px-1">{criarFixoError}</p>}
                    <div className="flex gap-3">
                      <button
                        type="submit"
                        disabled={criandoFixo}
                        className="flex-1 min-h-11 bg-warning hover:bg-warning-hover text-on-warning rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
                      >
                        {criandoFixo ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
                        Criar custo fixo
                      </button>
                      <button
                        type="button"
                        onClick={() => { setShowNovoFixo(false); setCriarFixoError(null); }}
                        className="min-h-11 px-5 bg-surface border border-field-border hover:bg-raised rounded-lg font-medium text-sm transition-colors duration-150"
                      >
                        Cancelar
                      </button>
                    </div>
                  </form>
                )}

                <div className="bg-surface border border-border rounded-[10px] divide-y divide-divider max-h-[480px] overflow-y-auto custom-scrollbar">
                  {fixosAtivos.length > 0 ? fixosAtivos.map(f => {
                    const podeApagar = f.periodos.length === 1 && f.periodos[0].de.slice(0, 7) === mesSelecionado;
                    return (
                      <div key={f.id} data-custo-fixo-linha="1" className="px-4 py-3.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <span className="text-[13px] text-secondary block break-words">{f.categoria}</span>
                            <span className="font-semibold text-[15px] text-primary block mt-0.5 break-words">{f.nome}</span>
                          </div>
                          <span className="tabular-nums font-semibold text-lg shrink-0">
                            {f.valor != null ? formatarMoeda(f.valor) : '—'}
                          </span>
                        </div>

                        {alterandoId !== f.id && terminandoId !== f.id && (
                          <div className="flex flex-wrap gap-x-5 mt-1">
                            <button type="button" onClick={() => abrirAlterarValor(f)} className="min-h-11 text-sm text-accent font-medium hover:underline">
                              Alterar valor
                            </button>
                            {podeApagar ? (
                              <button type="button" onClick={() => handleApagarFixo(f.id, f.nome)} className="min-h-11 text-sm text-danger font-medium hover:underline">
                                Apagar
                              </button>
                            ) : (
                              <button type="button" onClick={() => abrirTerminar(f)} className="min-h-11 text-sm text-danger font-medium hover:underline">
                                Terminar
                              </button>
                            )}
                          </div>
                        )}

                        {alterandoId === f.id && (
                          <form onSubmit={handleConfirmarAlterarValor} className="mt-4 border-t border-divider pt-4 space-y-3">
                            <div className="flex flex-col sm:flex-row gap-3">
                              <div className="flex-1 space-y-1">
                                <label className="block text-sm font-medium text-secondary mb-1.5">Novo valor (€)</label>
                                <input
                                  type="number"
                                  value={alterarValor}
                                  onChange={e => setAlterarValor(e.target.value)}
                                  min="0"
                                  step="0.01"
                                  className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] tabular-nums transition-colors duration-150"
                                  autoFocus
                                />
                              </div>
                              <div className="flex-1 space-y-1">
                                <label className="block text-sm font-medium text-secondary mb-1.5">A partir de</label>
                                <CampoData tipo="mes"
                                  value={alterarDesde}
                                  onChange={e => setAlterarDesde(e.target.value)}
                                  className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
                                />
                              </div>
                            </div>
                            {alterarError && <p className="text-danger text-[13px] px-1">{alterarError}</p>}
                            <div className="flex gap-2">
                              <button type="submit" disabled={alterando} className="flex-1 min-h-11 bg-accent hover:bg-accent-hover text-on-accent rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50">
                                {alterando ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />} Guardar
                              </button>
                              <button type="button" onClick={fecharAlterarValor} className="min-h-11 px-4 bg-surface border border-field-border hover:bg-raised rounded-lg font-medium text-sm transition-colors duration-150">
                                Cancelar
                              </button>
                            </div>
                          </form>
                        )}

                        {terminandoId === f.id && (
                          <form onSubmit={handleConfirmarTerminar} className="mt-4 border-t border-divider pt-4 space-y-3">
                            <div className="space-y-1">
                              <label className="block text-sm font-medium text-secondary mb-1.5">Terminar a partir de</label>
                              <CampoData tipo="mes"
                                value={terminarAPartir}
                                onChange={e => setTerminarAPartir(e.target.value)}
                                className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
                                autoFocus
                              />
                            </div>
                            {terminarError && <p className="text-danger text-[13px] px-1">{terminarError}</p>}
                            <div className="flex gap-2">
                              <button type="submit" disabled={terminando} className="flex-1 min-h-11 bg-danger hover:bg-danger-hover text-on-danger rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50">
                                {terminando ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Trash2 size={16} aria-hidden="true" />} Confirmar
                              </button>
                              <button type="button" onClick={fecharTerminar} className="min-h-11 px-4 bg-surface border border-field-border hover:bg-raised rounded-lg font-medium text-sm transition-colors duration-150">
                                Cancelar
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    );
                  }) : (
                    <p className="text-secondary text-sm text-center py-6 px-4">Ainda não há custos fixos. Usa «Novo custo fixo» para registar a renda, por exemplo.</p>
                  )}
                </div>

                {fixosInativos.length > 0 && (
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => setMostrarInativos(v => !v)}
                      className="w-full min-h-11 flex items-center justify-between gap-2 px-1 text-sm font-medium text-secondary hover:text-primary transition-colors duration-150"
                    >
                      <span>Terminados ou futuros ({fixosInativos.length})</span>
                      {mostrarInativos ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>

                    {mostrarInativos && (
                      <div className="mt-2 bg-surface border border-border rounded-[10px] divide-y divide-divider max-h-[480px] overflow-y-auto custom-scrollbar">
                        {fixosInativos.map(f => {
                          const periodosOrdenados = [...f.periodos].sort((a, b) => a.de.localeCompare(b.de));
                          const inicioDe = periodosOrdenados[0]?.de.slice(0, 7);
                          const ultimoValor = periodosOrdenados[periodosOrdenados.length - 1]?.valor;
                          const periodoExtenso = f.estado === 'nao_comecou'
                            ? `a partir de ${inicioDe ? mesParaLabelCurto(inicioDe) : '—'}`
                            : `de ${inicioDe ? mesParaLabelCurto(inicioDe) : '—'} a ${f.terminouEm ? mesParaLabelCurto(f.terminouEm) : '—'}`;
                          return (
                            <div key={f.id} data-custo-fixo-inativo-linha="1" className="px-4 py-3.5">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0 flex-1">
                                  <span className="text-[13px] text-secondary block break-words">{f.categoria}</span>
                                  <span className="font-semibold text-[15px] text-primary block mt-0.5 break-words">{f.nome}</span>
                                  <span className="text-[13px] text-secondary mt-0.5 block break-words">{periodoExtenso}</span>
                                </div>
                                <span className="tabular-nums font-semibold text-lg shrink-0 text-secondary">
                                  {ultimoValor != null ? formatarMoeda(Number(ultimoValor)) : '—'}
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-x-5 mt-1">
                                <button type="button" onClick={() => handleApagarFixoInativo(f)} className="min-h-11 text-sm text-danger font-medium hover:underline">
                                  Apagar
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* CUSTOS VARIÁVEIS */}
              <div>
                <div className="flex justify-between items-center mb-4">
                  <h4 className="font-serif font-semibold text-[18px]">Custos variáveis</h4>
                  <button
                    type="button"
                    onClick={() => (showNovoVariavel ? setShowNovoVariavel(false) : abrirNovoVariavel())}
                    aria-label="Novo custo variável"
                    aria-expanded={showNovoVariavel}
                    className={`min-h-11 px-4 gap-2 text-sm font-medium flex items-center justify-center rounded-lg border transition-colors duration-150 ${showNovoVariavel ? 'bg-raised text-primary border-field-border' : 'bg-surface text-primary border-field-border hover:bg-raised'}`}
                  >
                    {showNovoVariavel ? <X size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />} Novo custo variável
                  </button>
                </div>

                {showNovoVariavel && (
                  <form onSubmit={handleCriarVariavel} className="mb-5 border-t border-divider pt-4 space-y-4">
                    <div className="flex flex-col sm:flex-row gap-3">
                      <div className="flex-1 space-y-1">
                        <label className="block text-sm font-medium text-secondary mb-1.5">Categoria</label>
                        <select
                          value={varCategoria}
                          onChange={e => setVarCategoria(e.target.value)}
                          className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150 appearance-none"
                        >
                          {CATEGORIAS_DESPESA.map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                      </div>
                      <div className="w-full sm:w-32 space-y-1">
                        <label className="block text-sm font-medium text-secondary mb-1.5">Valor (€)</label>
                        <input
                          type="number"
                          value={varValor}
                          onChange={e => setVarValor(e.target.value)}
                          placeholder="0.00"
                          min="0"
                          step="0.01"
                          className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] tabular-nums transition-colors duration-150"
                        />
                      </div>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <div className="flex-1 space-y-1">
                        <label className="block text-sm font-medium text-secondary mb-1.5">Descrição (opcional)</label>
                        <input
                          type="text"
                          value={varDescricao}
                          onChange={e => setVarDescricao(e.target.value)}
                          placeholder="ex: resma de papel"
                          className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
                        />
                      </div>
                      <div className="w-full sm:w-40 space-y-1">
                        <label className="block text-sm font-medium text-secondary mb-1.5">Data</label>
                        <CampoData
                          value={varData}
                          onChange={e => setVarData(e.target.value)}
                          className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
                        />
                      </div>
                    </div>
                    {criarVariavelError && <p className="text-danger text-[13px] px-1">{criarVariavelError}</p>}
                    <div className="flex gap-3">
                      <button
                        type="submit"
                        disabled={criandoVariavel}
                        className="flex-1 min-h-11 bg-warning hover:bg-warning-hover text-on-warning rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
                      >
                        {criandoVariavel ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
                        Registar custo variável
                      </button>
                      <button
                        type="button"
                        onClick={() => { setShowNovoVariavel(false); setCriarVariavelError(null); }}
                        className="min-h-11 px-5 bg-surface border border-field-border hover:bg-raised rounded-lg font-medium text-sm transition-colors duration-150"
                      >
                        Cancelar
                      </button>
                    </div>
                  </form>
                )}

                <div className="bg-surface border border-border rounded-[10px] divide-y divide-divider max-h-[480px] overflow-y-auto custom-scrollbar">
                  {custosMes.variaveis.length > 0 ? custosMes.variaveis.map(d => (
                    <div
                      key={d.id}
                      data-custo-variavel-linha="1"
                      className="px-4 py-3.5 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="text-[13px] text-secondary block break-words">{d.categoria}</span>
                        <span className="font-semibold text-[15px] text-primary block mt-0.5 break-words">{d.descricao || '—'}</span>
                        <span className="text-[13px] text-secondary mt-0.5 block tabular-nums">{new Date(d.data + 'T00:00:00').toLocaleDateString('pt-PT')}</span>
                        <button
                          onClick={() => handleApagarVariavel(d.id, d.categoria, d.valor)}
                          className="min-h-11 text-sm text-danger font-medium hover:underline text-left"
                        >
                          Apagar
                        </button>
                      </div>
                      <span className="tabular-nums font-semibold text-lg shrink-0">{formatarMoeda(Number(d.valor))}</span>
                    </div>
                  )) : (
                    <p className="text-secondary text-sm text-center py-6 px-4">Sem custos variáveis este mês. Usa «Novo custo variável» para registar um.</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
      )}

      {abaAtiva === 'precos' && (
      <div role="tabpanel" id="painel-precos" aria-labelledby="tab-precos" className="grid grid-cols-1 max-w-6xl mx-auto gap-8">

        {/* EXPLICAÇÕES (preços por ciclo) — vem primeiro: é o preço que a maior parte dos alunos usa */}
        <section data-testid="precos-ciclo-secao" className="bg-surface border border-border p-5 md:p-6 rounded-[10px]">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-2">
            <div className="min-w-0">
              <h3 className="font-serif font-semibold text-[21px] text-primary">Explicações</h3>
            </div>
            <div className="flex items-center bg-surface border border-field-border rounded-lg overflow-hidden shrink-0 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => handleTrocarTipoCiclo('por_hora')}
                className={`min-h-11 px-4 py-2 rounded-lg text-sm font-medium transition-colors duration-150 ${
                  tipoCiclo === 'por_hora' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'
                }`}
              >
                Por hora
              </button>
              <button
                type="button"
                onClick={() => handleTrocarTipoCiclo('fixo')}
                className={`min-h-11 px-4 py-2 rounded-lg text-sm font-medium transition-colors duration-150 ${
                  tipoCiclo === 'fixo' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'
                }`}
              >
                Por sessão
              </button>
            </div>
          </div>

          <p className="text-[13px] text-secondary mb-6 max-w-xl">
            Preço que cada aluno paga. O de grupo aplica-se quando a sessão tem 2 ou mais alunos.
          </p>

          <div className="divide-y divide-divider mb-2">
            <div className="hidden sm:grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] gap-4 px-1">
              <span />
              <span className="text-[13px] text-secondary text-center">Individual (€ / {unidadeCiclo})</span>
              <span className="text-[13px] text-secondary text-center">Grupo, 2 ou + (€ / {unidadeCiclo})</span>
            </div>

            {CICLOS_INFO.map((info) => {
              const linha = linhasCiclo.find((l) => l.ciclo === info.ciclo)!;
              const erro = errosCiclo[info.ciclo];
              return (
                <div
                  key={info.ciclo}
                  data-testid={`linha-ciclo-${info.ciclo}`}
                  className="grid grid-cols-1 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3 sm:gap-4 items-start sm:items-center py-4"
                >
                  <div>
                    <p className="font-semibold text-sm text-primary">{info.label}</p>
                    <p className="text-[13px] text-secondary">{info.anos}</p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-secondary mb-1.5 sm:hidden">Individual (€ / {unidadeCiclo})</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      data-testid={`individual-${info.ciclo}`}
                      value={linha.individual}
                      onChange={(e) => atualizarLinhaCiclo(info.ciclo, 'individual', e.target.value)}
                      placeholder="0,00"
                      className={`w-full min-h-11 bg-surface border px-3 rounded-lg text-[15px] tabular-nums transition-colors duration-150 text-right ${
                        erro?.individual ? 'border-danger' : 'border-field-border'
                      }`}
                    />
                    {erro?.individual && <p className="text-danger text-[13px] mt-1">{erro.individual}</p>}
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-secondary mb-1.5 sm:hidden">Grupo, 2 ou + (€ / {unidadeCiclo})</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      data-testid={`grupo-${info.ciclo}`}
                      value={linha.grupo}
                      onChange={(e) => atualizarLinhaCiclo(info.ciclo, 'grupo', e.target.value)}
                      placeholder="igual"
                      className={`w-full min-h-11 bg-surface border px-3 rounded-lg text-[15px] tabular-nums transition-colors duration-150 text-right placeholder:text-secondary placeholder:text-sm ${
                        erro?.grupo ? 'border-danger' : 'border-field-border'
                      }`}
                    />
                    {erro?.grupo && <p className="text-danger text-[13px] mt-1">{erro.grupo}</p>}
                  </div>
                </div>
              );
            })}
          </div>

          {escaloesExtraCiclo.length > 0 && (
            <p data-testid="aviso-escaloes-extra" className="text-[13px] text-secondary mt-2 px-1">
              Este centro tem escalões adicionais (a partir de{' '}
              {escaloesExtraCiclo.map((e) => `${e.alunosAPartirDe} alunos (${LABEL_CICLO[e.ciclo]})`).join(', ')}) que aqui não se editam.
            </p>
          )}

          {avisosCiclo.length > 0 && (
            <div className="mt-4 space-y-2" data-testid="avisos-ciclo">
              {avisosCiclo.map((a) => (
                <p key={a.ciclo} className="text-[13px] text-warning flex items-start gap-1.5">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" /> {a.texto}
                </p>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={handleGuardarPrecosCiclo}
            disabled={!dirtyCiclo || salvandoCiclo}
            data-testid="guardar-precos-ciclo"
            className="mt-6 w-full sm:w-auto min-h-11 px-8 bg-accent hover:bg-accent-hover text-on-accent rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
          >
            {salvandoCiclo ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
            Guardar preços
          </button>

          <p className="text-[13px] text-secondary mt-4 pt-4 border-t border-border">
            As sessões já dadas mantêm o preço que tinham. Os novos preços valem para as sessões que forem dadas a partir de agora. Uma disciplina com preço próprio passa à frente do preço do ciclo.
          </p>

          {/* SIMULADOR */}
          <div className="mt-8 pt-8 border-t border-border">
            <h4 className="font-serif font-semibold text-[18px] mb-4">Simulador: quanto paga cada aluno?</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
              <div>
                <label className="block text-sm font-medium text-secondary mb-1.5">Ano do aluno</label>
                <select
                  value={simAno}
                  onChange={(e) => setSimAno(e.target.value)}
                  data-testid="sim-ano"
                  className="w-full min-h-11 bg-surface border border-field-border px-3 rounded-lg text-[15px] transition-colors duration-150 appearance-none"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((a) => (
                    <option key={a} value={a}>{a}.º ano</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-secondary mb-1.5">Alunos na sessão</label>
                <select
                  value={simAlunos}
                  onChange={(e) => setSimAlunos(e.target.value)}
                  data-testid="sim-alunos"
                  className="w-full min-h-11 bg-surface border border-field-border px-3 rounded-lg text-[15px] transition-colors duration-150 appearance-none"
                >
                  {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-secondary mb-1.5">Horas</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={simHoras}
                  onChange={(e) => setSimHoras(e.target.value)}
                  data-testid="sim-horas"
                  className="w-full min-h-11 bg-surface border border-field-border px-3 rounded-lg text-[15px] transition-colors duration-150"
                />
              </div>
            </div>
            <p className="text-sm font-semibold text-primary" data-testid="resultado-simulador-ciclo">{textoSimulador}</p>
          </div>
        </section>

        {/* EXTRAS */}
        <section className="bg-surface border border-border p-5 md:p-6 rounded-[10px]">
          <div className="flex justify-between items-center mb-6">
            <div className="min-w-0">
              <h3 className="font-serif font-semibold text-[21px] text-primary">Extras</h3>
            </div>
            <button
              onClick={() => { setShowNovoServico(v => !v); setCriarError(null); }}
              aria-label="Novo serviço extra"
              aria-expanded={showNovoServico}
              className={`min-h-11 min-w-11 flex items-center justify-center rounded-lg border transition-colors duration-150 ${showNovoServico ? 'bg-raised text-primary border-field-border' : 'bg-surface text-primary border-field-border hover:bg-raised'}`}
            >
              {showNovoServico ? <X size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
            </button>
          </div>

          {showNovoServico && (
            <form onSubmit={handleCreateService} className="mb-6 border-t border-divider pt-4 space-y-4">
              <div className="space-y-1">
                <label className="block text-sm font-medium text-secondary mb-1.5">Nome</label>
                <input
                  type="text"
                  value={novoNome}
                  onChange={e => setNovoNome(e.target.value)}
                  placeholder="ex: Almoço, Transporte"
                  className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
                  autoFocus
                />
              </div>
              <div className="flex gap-3">
                <div className="flex-1 space-y-1">
                  <label className="block text-sm font-medium text-secondary mb-1.5">Preço (€)</label>
                  <input
                    type="number"
                    value={novoPreco}
                    onChange={e => setNovoPreco(e.target.value)}
                    placeholder="0,00"
                    min="0"
                    step="0.01"
                    className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] tabular-nums transition-colors duration-150"
                  />
                </div>
                <div className="flex-1 space-y-1">
                  <label className="block text-sm font-medium text-secondary mb-1.5">Custo (€)</label>
                  <input
                    type="number"
                    value={novoCusto}
                    onChange={e => setNovoCusto(e.target.value)}
                    placeholder="opcional"
                    min="0"
                    step="0.01"
                    className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] tabular-nums transition-colors duration-150"
                  />
                </div>
              </div>
              {criarError && (
                <p className="text-danger text-[13px] px-1">{criarError}</p>
              )}
              <div className="flex gap-3">
                <button
                  type="submit"
                  disabled={criando}
                  className="flex-1 min-h-11 bg-accent hover:bg-accent-hover text-on-accent rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
                >
                  {criando ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
                  Criar serviço
                </button>
                <button
                  type="button"
                  onClick={() => { setShowNovoServico(false); setCriarError(null); setNovoNome(''); setNovoPreco(''); setNovoCusto(''); }}
                  className="min-h-11 px-5 bg-surface border border-field-border hover:bg-raised rounded-lg font-medium text-sm transition-colors duration-150"
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}

          <div className="border-t border-divider divide-y divide-divider max-h-[400px] overflow-y-auto custom-scrollbar">
            {servicos.length > 0 ? servicos.map(s => (
              <div 
                key={s.id} 
                className="group py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex flex-col min-w-0">
                  <span className="font-semibold text-[15px] text-primary break-words">{s.nome}</span>
                  <button
                    onClick={() => handleDeleteService(s.id, s.nome)}
                    className="min-h-11 text-sm text-danger font-medium hover:underline text-left"
                  >
                    Remover serviço
                  </button>
                </div>
                <div className="flex items-center gap-2 sm:shrink-0">
                  <div className="flex flex-1 sm:flex-none items-center gap-2 min-w-0 min-h-11 bg-surface px-3 rounded-lg border border-field-border">
                    <span className="text-[13px] text-secondary w-10">Preço</span>
                    <input
                      key={`preco-${s.id}-${s.preco}`}
                      type="text"
                      inputMode="decimal"
                      aria-label={`Preço de ${s.nome}`}
                      defaultValue={decimalPt(s.preco)}
                      onBlur={(e) => updatePrecoServico(s.id, e.target.value.replace(',', '.'))}
                      className="w-full min-w-0 min-h-11 sm:w-20 bg-transparent text-right tabular-nums font-semibold text-[15px]"
                    />
                    <span className="text-secondary text-[13px]">€</span>
                  </div>
                  <div className="flex flex-1 sm:flex-none items-center gap-2 min-w-0 min-h-11 bg-surface px-3 rounded-lg border border-field-border">
                    <span className="text-[13px] text-secondary w-10">Custo</span>
                    <input
                      key={`custo-${s.id}-${s.custo ?? ''}`}
                      type="text"
                      inputMode="decimal"
                      aria-label={`Custo de ${s.nome}`}
                      defaultValue={s.custo == null ? '' : decimalPt(s.custo)}
                      placeholder="—"
                      onBlur={(e) => updateCustoServico(s.id, e.target.value.replace(',', '.'))}
                      className="w-full min-w-0 min-h-11 sm:w-20 bg-transparent text-right tabular-nums text-secondary text-[15px] placeholder:text-secondary"
                    />
                    <span className="text-secondary text-[13px]">€</span>
                  </div>
                </div>
              </div>
            )) : (
              <p className="text-center text-secondary text-sm py-8 px-4">Ainda não há serviços extra. Usa o botão «+» para criar o primeiro (almoço, transporte…).</p>
            )}
          </div>
        </section>

        {/* EXCEÇÕES POR DISCIPLINA (AVANÇADO) — recolhido por defeito; começa
            aberto só se o centro já tiver pelo menos uma exceção quando os
            dados chegam, para nenhum preço ficar escondido sem o admin saber. */}
        <section className="bg-surface border border-border rounded-[10px] overflow-hidden">
          <button
            type="button"
            data-testid="precos-disciplina-secao"
            aria-expanded={excecoesPrecoAbertas}
            aria-controls="precos-disciplina-conteudo"
            onClick={() => setExcecoesPrecoAbertoManual(!excecoesPrecoAbertas)}
            className="w-full flex items-center justify-between gap-3 p-5 md:p-6 text-left min-h-11"
          >
            <div className="min-w-0">
              <h3 className="font-serif font-semibold text-[21px] text-primary">Exceções por disciplina (avançado)</h3>
            </div>
            {excecoesPrecoAbertas ? <ChevronUp size={20} className="shrink-0 text-secondary" aria-hidden="true" /> : <ChevronDown size={20} className="shrink-0 text-secondary" aria-hidden="true" />}
          </button>

          {excecoesPrecoAbertas && (
          <div id="precos-disciplina-conteudo" className="px-5 md:px-6 pb-5 md:pb-6">
          <p className="text-[13px] text-secondary mb-6 max-w-xl">
            Só se uma disciplina tiver um preço diferente do do ciclo (por exemplo, preparação para exames). Uma disciplina com preço próprio passa à frente do preço do ciclo.
          </p>

          <div className="flex justify-end mb-4">
            <button
              onClick={() => (precoEditandoId === null ? abrirNovoPreco() : fecharFormPreco())}
              aria-label="Novo preço por disciplina"
              className={`min-h-11 min-w-11 flex items-center justify-center rounded-lg border transition-colors duration-150 ${precoEditandoId !== null ? 'bg-raised text-primary border-field-border' : 'bg-surface text-primary border-field-border hover:bg-raised'}`}
            >
              {precoEditandoId !== null ? <X size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
            </button>
          </div>

          {precoEditandoId !== null && (
            <div className="mb-6 border-t border-divider pt-4 space-y-4">
              <div className="space-y-1">
                <label className="block text-sm font-medium text-secondary mb-1.5">Disciplina</label>
                <select
                  value={precoDisciplinaId}
                  onChange={(e) => { setPrecoDisciplinaId(e.target.value); setPrecoAno(''); }}
                  className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150 appearance-none"
                >
                  <option value="">Disciplina...</option>
                  {subjects.map((s: any) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-sm font-medium text-secondary mb-1.5">Ano</label>
                <select
                  value={precoAno}
                  onChange={(e) => setPrecoAno(e.target.value)}
                  disabled={!precoDisciplinaId}
                  className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150 appearance-none disabled:opacity-50"
                >
                  <option value="">Todos os anos</option>
                  {anosParaDisciplina(precoDisciplinaId).map((ano) => (
                    <option key={ano} value={ano}>{ano}.º ano</option>
                  ))}
                </select>
              </div>

              <div className="flex gap-3">
                <div className="flex-1 space-y-1">
                  <label className="block text-sm font-medium text-secondary mb-1.5">Tipo</label>
                  <select
                    value={precoTipo}
                    onChange={(e) => setPrecoTipo(e.target.value)}
                    className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150 appearance-none"
                  >
                    <option value="">Tipo...</option>
                    {TIPOS_PRECO_FAMILIA.map((t) => (
                      <option key={t.valor} value={t.valor}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div className="flex-1 space-y-1">
                  <label className="block text-sm font-medium text-secondary mb-1.5">Valor (€)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={precoValor}
                    onChange={(e) => setPrecoValor(e.target.value)}
                    placeholder="0.00"
                    className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] tabular-nums transition-colors duration-150"
                  />
                </div>
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={handleSalvarPreco}
                  disabled={savingPreco}
                  className="flex-1 min-h-11 bg-accent hover:bg-accent-hover text-on-accent rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
                >
                  {savingPreco ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                  Guardar preço
                </button>
                <button
                  type="button"
                  onClick={fecharFormPreco}
                  disabled={savingPreco}
                  className="min-h-11 px-5 bg-surface border border-field-border hover:bg-raised rounded-lg font-medium text-sm transition-colors duration-150"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          <div className="border border-border rounded-[10px] divide-y divide-divider max-h-[400px] overflow-y-auto custom-scrollbar">
            {precosFamilia.length > 0 ? precosFamilia.map((p: any) => (
              <div
                key={p.id}
                className="px-4 py-3.5 flex items-center justify-between gap-3"
              >
                <div className="flex flex-col min-w-0">
                  <span className="font-semibold text-[15px] text-primary break-words">{p.subjects?.name}</span>
                  <span className="text-[13px] text-secondary mt-0.5">
                    {p.ano_escolar != null ? `${p.ano_escolar}.º ano` : 'Todos os anos'} · {TIPO_PRECO_LABEL[p.tipo] ?? p.tipo}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 ml-3">
                  <span className="tabular-nums font-semibold text-lg">{formatarMoeda(Number(p.valor))}</span>
                  <button type="button" aria-label="Editar preço" onClick={() => editarPreco(p)} className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-accent transition-colors duration-150">
                    <Pencil size={16} aria-hidden="true" />
                  </button>
                  <button type="button" aria-label="Apagar preço" onClick={() => handleApagarPreco(p.id)} className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-danger transition-colors duration-150">
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )) : (
              <p className="text-center text-secondary text-sm py-8 px-4">Ainda não há exceções. Usa o botão «+» para definir o preço de uma disciplina.</p>
            )}
          </div>
          </div>
          )}
        </section>

      </div>
      )}

      {abaAtiva === 'regras' && (
      <div role="tabpanel" id="painel-regras" aria-labelledby="tab-regras" className="grid grid-cols-1 max-w-6xl mx-auto gap-8">
        <div role="group" aria-labelledby="grupo-centro" data-testid="grupo-centro" className="space-y-3">
          <h2 id="grupo-centro" className="font-serif font-semibold text-[21px] text-primary">O centro</h2>
          <div className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
            {/* DADOS DO CENTRO */}
        <section className="p-5 md:p-6">
          <div className="flex items-center gap-3 mb-6">
            <h3 className="font-serif font-semibold text-[18px] text-primary">Dados do centro</h3>
          </div>

          <form onSubmit={handleSaveCentro} className="space-y-2">
            <label className="block text-sm font-medium text-secondary mb-1.5">Nome da instituição</label>
            <div className="flex gap-3">
              <input
                type="text"
                value={nomeCentro}
                onChange={e => setNomeCentro(e.target.value)}
                className="flex-1 min-w-0 bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
              />
              <button
                type="submit"
                disabled={submitting}
                className={`shrink-0 min-h-11 px-5 rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 ${success ? 'bg-success text-on-success' : 'bg-accent hover:bg-accent-hover text-on-accent'}`}
              >
                {submitting ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                {success ? 'Guardado' : 'Guardar'}
              </button>
            </div>
            {saveError && (
              <p className="text-danger text-[13px] px-1 pt-2">{saveError}</p>
            )}
          </form>
        </section>

            {/* DADOS BANCÁRIOS */}
        <section className="p-5 md:p-6">
          <div className="flex items-center gap-3 mb-6">
            <h3 className="font-serif font-semibold text-[18px] text-primary">Dados bancários</h3>
          </div>

          <form onSubmit={handleGuardarDadosBancarios} className="space-y-4">
            <div className="space-y-1">
              <label className="block text-sm font-medium text-secondary mb-1.5">IBAN do centro</label>
              <input
                type="text"
                value={ibanTexto}
                onChange={(e) => setIbanTexto(e.target.value)}
                placeholder="PT50000000000000000000000"
                className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] tabular-nums transition-colors duration-150"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-sm font-medium text-secondary mb-1.5">Nome do beneficiário</label>
              <input
                type="text"
                value={beneficiarioTexto}
                onChange={(e) => setBeneficiarioTexto(e.target.value)}
                className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
              />
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={salvandoDadosBancarios}
                className={`shrink-0 min-h-11 px-5 rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 ${sucessoDadosBancarios ? 'bg-success text-on-success' : 'bg-accent hover:bg-accent-hover text-on-accent'}`}
              >
                {salvandoDadosBancarios ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                {sucessoDadosBancarios ? 'Guardado' : 'Guardar'}
              </button>
              {erroDadosBancarios && <p className="text-danger text-[13px]">{erroDadosBancarios}</p>}
            </div>
          </form>
        </section>

            {/* PRESENÇAS NO DASHBOARD */}
        <section className="p-5 md:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="min-w-0">
                <p className="font-semibold text-sm text-primary">Presenças no ecrã Hoje</p>
                <p className="text-[13px] text-secondary mt-0.5">Como admin/professor/secretaria marcam presenças.</p>
              </div>
            </div>
            <div className="w-full sm:w-auto shrink-0 flex items-center bg-page border border-border rounded-[10px] overflow-hidden p-1">
              <button
                type="button"
                onClick={() => handleAlterarModoPresencas('individual')}
                disabled={salvandoModoPresencas}
                className={`flex-1 sm:flex-none min-h-11 px-3 rounded-lg text-sm font-medium transition-colors duration-150 disabled:opacity-50 ${
                  modoPresencas === 'individual' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'
                }`}
              >
                Individual
              </button>
              <button
                type="button"
                onClick={() => handleAlterarModoPresencas('lista_dia')}
                disabled={salvandoModoPresencas}
                className={`flex-1 sm:flex-none min-h-11 px-3 rounded-lg text-sm font-medium transition-colors duration-150 disabled:opacity-50 ${
                  modoPresencas === 'lista_dia' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'
                }`}
              >
                Lista do dia
              </button>
            </div>
          </div>
        </section>

            {/* CHECK-IN DO ALUNO */}
        <section className="p-5 md:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="min-w-0">
                <p className="font-semibold text-sm text-primary">Check-in do aluno</p>
                <p className="text-[13px] text-secondary mt-0.5">Como o aluno dá entrada e saída no seu ecrã inicial.</p>
              </div>
            </div>
            <div className="w-full sm:w-auto shrink-0 flex flex-col sm:flex-row items-stretch gap-1 sm:gap-0 bg-page border border-border rounded-[10px] overflow-hidden p-1">
              <button
                type="button"
                onClick={() => handleAlterarCheckinAluno('botao_unico')}
                disabled={salvandoCheckinAluno}
                className={`min-h-11 px-3 rounded-lg text-sm font-medium transition-colors duration-150 disabled:opacity-50 ${
                  checkinAluno === 'botao_unico' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'
                }`}
              >
                Botão único
              </button>
              <button
                type="button"
                onClick={() => handleAlterarCheckinAluno('disciplina')}
                disabled={salvandoCheckinAluno}
                className={`min-h-11 px-3 rounded-lg text-sm font-medium transition-colors duration-150 disabled:opacity-50 ${
                  checkinAluno === 'disciplina' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'
                }`}
              >
                Com escolha de disciplina
              </button>
            </div>
          </div>
          <p className="text-[13px] text-secondary mt-3">
            Botão único: o aluno só dá entrada e saída, sem escolher disciplina nem sala. Com escolha de disciplina: como até agora.
          </p>
        </section>
          </div>
        </div>

        <div role="group" aria-labelledby="grupo-precos" data-testid="grupo-precos" className="space-y-3">
          <h2 id="grupo-precos" className="font-serif font-semibold text-[21px] text-primary">Preços e cobranças</h2>
          <div className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
            {/* MENSALIDADE E DIA FORA DO HORÁRIO */}
        <section className="p-5 md:p-6">
          <div className="flex items-center gap-3 mb-6">
            <h3 className="font-serif font-semibold text-[18px] text-primary">Mensalidade e dia fora do horário</h3>
          </div>

          <form onSubmit={handleGuardarRegrasExtras} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="block text-sm font-medium text-secondary mb-1.5">Dia limite da mensalidade</label>
                <input
                  type="number"
                  min={1}
                  max={28}
                  value={diaLimiteTexto}
                  onChange={(e) => setDiaLimiteTexto(e.target.value)}
                  className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
                />
                <p className="text-[13px] text-secondary">Depois deste dia fica em atraso</p>
              </div>
              <div className="space-y-1">
                <label className="block text-sm font-medium text-secondary mb-1.5">Valor por dia fora do horário (€)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={valorDiaForaTexto}
                  onChange={(e) => setValorDiaForaTexto(e.target.value)}
                  className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
                />
                <p className="text-[13px] text-secondary">Deixa a 0 para desligar</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={salvandoRegrasExtras}
                className={`shrink-0 min-h-11 px-5 rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 ${sucessoRegrasExtras ? 'bg-success text-on-success' : 'bg-accent hover:bg-accent-hover text-on-accent'}`}
              >
                {salvandoRegrasExtras ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                {sucessoRegrasExtras ? 'Guardado' : 'Guardar'}
              </button>
              {erroRegrasExtras && <p className="text-danger text-[13px]">{erroRegrasExtras}</p>}
            </div>
          </form>
        </section>

            {/* JÓIA DE INSCRIÇÃO */}
        <section className="p-5 md:p-6">
          <div className="flex items-center gap-3 mb-6">
            <h3 className="font-serif font-semibold text-[18px] text-primary">Jóia de inscrição</h3>
          </div>

          <form onSubmit={handleGuardarJoia} className="space-y-4">
            <div className="space-y-1 max-w-xs">
              <label htmlFor="valor-joia" className="block text-sm font-medium text-secondary mb-1.5">Jóia de inscrição (€)</label>
              <input
                id="valor-joia"
                type="number"
                min={0}
                max={10000}
                step="0.01"
                value={valorJoiaTexto}
                onChange={(e) => setValorJoiaTexto(e.target.value)}
                placeholder="Sem jóia"
                className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] transition-colors duration-150"
              />
              <p className="text-[13px] text-secondary">Valor cobrado uma vez a cada aluno novo, no mês da matrícula. Mudar este valor não altera jóias já criadas.</p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={salvandoJoia}
                className={`shrink-0 min-h-11 px-5 rounded-lg font-medium text-sm flex items-center justify-center gap-2 transition-colors duration-150 ${sucessoJoia ? 'bg-success text-on-success' : 'bg-accent text-on-accent'}`}
              >
                {salvandoJoia ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                {sucessoJoia ? 'Guardado' : 'Guardar'}
              </button>
              {erroJoia && <p className="text-danger text-[13px]">{erroJoia}</p>}
            </div>
          </form>
        </section>

            {/* FÉRIAS */}
        <FeriasConfig showError={showError} showSuccess={showSuccess} />

            {/* CANCELAMENTO DE EXPLICAÇÕES PELOS ALUNOS */}
        <section className="p-5 md:p-6 space-y-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="min-w-0">
              <p className="font-semibold text-sm text-primary">Cancelamento de explicações pelos alunos</p>
              <p className="text-[13px] text-secondary mt-0.5">Permite ao aluno cancelar as suas próprias sessões antes de começarem.</p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <p className="text-sm font-medium text-secondary">Os alunos podem cancelar explicações</p>
            <button
              type="button"
              onClick={handleToggleAlunoCancela}
              disabled={salvandoAlunoCancela}
              className={`shrink-0 min-h-11 px-4 rounded-lg text-sm font-medium border transition-colors duration-150 disabled:opacity-50 ${
                alunoCancelaAtivo ? 'bg-success-bg text-success border-success/30' : 'bg-surface text-secondary border-field-border'
              }`}
            >
              {salvandoAlunoCancela ? <Loader2 size={12} className="animate-spin" /> : alunoCancelaAtivo ? 'Ativo' : 'Inativo'}
            </button>
          </div>

          {/* O campo das horas só existe enquanto o interruptor está ligado —
              apresentação condicional, pedida no redesenho em separadores;
              nenhuma gravação nem valor depende disto, só a visibilidade. */}
          {alunoCancelaAtivo && (
            <div>
              <div className="flex items-center justify-between gap-4">
                <label className="text-sm font-medium text-secondary">Cancelamento gratuito até (horas antes)</label>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    min={0}
                    max={720}
                    value={horasGratisTexto}
                    onChange={(e) => setHorasGratisTexto(e.target.value)}
                    className="w-20 min-h-11 bg-surface border border-field-border text-primary text-[15px] px-2 rounded-lg transition-colors duration-150 text-center"
                  />
                  <button
                    type="button"
                    onClick={handleGuardarHorasGratis}
                    disabled={salvandoHorasGratis}
                    className="min-h-11 flex items-center gap-1.5 bg-accent hover:bg-accent-hover disabled:opacity-50 text-on-accent px-4 rounded-lg text-sm font-medium transition-colors duration-150"
                  >
                    {salvandoHorasGratis ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} Guardar
                  </button>
                </div>
              </div>
              <p className="text-[13px] text-secondary mt-1.5">Depois disto, o cancelamento é permitido mas a sessão é cobrada à família.</p>
              {erroHorasGratis && <p className="text-[13px] text-danger mt-1">{erroHorasGratis}</p>}
            </div>
          )}
        </section>
          </div>
        </div>

        <div role="group" aria-labelledby="grupo-comunicacao" data-testid="grupo-comunicacao" className="space-y-3">
          <h2 id="grupo-comunicacao" className="font-serif font-semibold text-[21px] text-primary">Comunicação com os pais</h2>
          <div className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
            {/* AVISOS POR EMAIL */}
        <AvisosEmailConfig showError={showError} showSuccess={showSuccess} />

            {/* AVISAR AS FAMÍLIAS */}
        <section className="p-5 md:p-6">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="min-w-0">
                <p className="font-semibold text-sm text-primary">Avisar as famílias das alterações às explicações</p>
                <p className="text-[13px] text-secondary mt-0.5">Cancelamentos, remarcações e trocas de professor.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleAvisoAlteracoes}
              disabled={salvandoAviso}
              className={`shrink-0 min-h-11 px-4 rounded-lg text-sm font-medium border transition-colors duration-150 disabled:opacity-50 ${
                avisoAlteracoesAtivo ? 'bg-success-bg text-success border-success/30' : 'bg-surface text-secondary border-field-border'
              }`}
            >
              {salvandoAviso ? <Loader2 size={12} className="animate-spin" /> : avisoAlteracoesAtivo ? 'Ativo' : 'Inativo'}
            </button>
          </div>
        </section>
          </div>
        </div>


      </div>
      )}

      {dialogoConfirmar}
      <StatusToast toast={toast} />
    </main>
  );
}

export default function GestaoTotalPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-page flex items-center justify-center">
        <Loader2 className="animate-spin text-accent" size={40} />
      </div>
    }>
      <GestaoTotalPageContent />
    </Suspense>
  );
}