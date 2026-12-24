'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { MoreHorizontal, Plus, Trash2, Loader2, Save, Mail, User, Lock, X, AlertTriangle, Pencil, CalendarClock, KeyRound, Eye, EyeOff, Copy, UserCog } from 'lucide-react';
import MenuAcoes, { type ItemMenu } from '../alunos/MenuAcoes';
import { formatarMoeda } from '@/lib/moeda';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { getHojeLisboa } from '@/lib/dataLisboa';
import { estadoCustoFixoNoMes, mesParaData, mensagemErroCusto, type PeriodoCustoFixo } from '@/lib/custos';
import { obterPeriodosDoProfessor, tipoNoMes, type TipoRemuneracaoMes } from '@/lib/remuneracaoProfessores';
import { format } from 'date-fns';
import { pt } from 'date-fns/locale';
import { formatAbrev } from '@/lib/mesAbrev';
import CampoData from '@/lib/CampoData';
import { useConfirmar } from '@/lib/ConfirmDialog';
import { EVENTO_TAMBEM_PROFESSOR } from '@/lib/staffAulas';

// 'AAAA-MM' ou 'AAAA-MM-DD' -> "Mar 2026" — só os primeiros 7 caracteres importam.
function formatarMesAno(valor: string) {
  const mes = valor.slice(0, 7);
  return formatAbrev(new Date(`${mes}-01T00:00:00`), 'MMM yyyy');
}

type ModoFormPeriodo = 'valor' | 'terminar';
type FormPeriodoAberto = { tipo: 'salario' | 'valor_hora'; modo: ModoFormPeriodo } | null;

// Editor de um período (salário mensal OU valor por dia de trabalho) — mesmo
// padrão visual de Gestão → Custos (alterar/terminar a partir de um mês),
// reutilizado aqui duas vezes dentro do mesmo modal.
function BlocoPeriodoRemuneracao({
  periodos,
  mesAtual,
  sufixo,
  formAberto,
  formModo,
  onAbrirValor,
  onAbrirTerminar,
  onFechar,
  formDe,
  setFormDe,
  formValor,
  setFormValor,
  onConfirmar,
  salvando,
  notaBloqueio,
}: {
  periodos: PeriodoCustoFixo[];
  mesAtual: string;
  sufixo: string;
  formAberto: boolean;
  formModo?: ModoFormPeriodo;
  onAbrirValor: () => void;
  onAbrirTerminar: () => void;
  onFechar: () => void;
  formDe: string;
  setFormDe: (v: string) => void;
  formValor: string;
  setFormValor: (v: string) => void;
  onConfirmar: () => void;
  salvando: boolean;
  notaBloqueio?: string;
}) {
  const estado = estadoCustoFixoNoMes(periodos, mesAtual);
  const temHistorico = periodos.length > 0;

  return (
    <div className="space-y-3">
      {notaBloqueio && (
        <p className="text-[13px] text-warning flex items-center gap-1.5 bg-warning-bg rounded-lg px-3 py-2">
          <AlertTriangle size={12} className="shrink-0" /> {notaBloqueio}
        </p>
      )}

      {estado.estado === 'ativo' ? (
        <>
          <p className="text-2xl font-semibold text-primary">
            {formatarMoeda(estado.valor)}{sufixo}
          </p>
          {!formAberto && (
            <div className="flex gap-3">
              <button type="button" onClick={onAbrirValor} className="min-h-11 text-sm font-medium text-accent hover:text-accent-hover">
                Alterar valor a partir de...
              </button>
              <button type="button" onClick={onAbrirTerminar} className="min-h-11 text-sm font-medium text-danger hover:underline">
                Terminar a partir de...
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="text-sm text-secondary">
            {estado.estado === 'terminado' ? `Terminado em ${formatarMesAno(estado.terminouEm!)}` : 'Ainda sem valor definido.'}
          </p>
          {!formAberto && (
            <button type="button" onClick={onAbrirValor} className="min-h-11 text-sm font-medium text-accent hover:text-accent-hover">
              Definir valor a partir de...
            </button>
          )}
        </>
      )}

      {formAberto && (
        <div className="bg-surface border border-border p-4 rounded-[10px] space-y-3">
          <div>
            <label className="block text-sm font-medium text-secondary mb-1.5">Mês</label>
            <CampoData tipo="mes"
              value={formDe}
              onChange={(e) => setFormDe(e.target.value)}
              className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] mt-1"
            />
          </div>
          {formModo !== 'terminar' && (
            <div>
              <label className="block text-sm font-medium text-secondary mb-1.5">Valor (€){sufixo}</label>
              <input
                type="number"
                step="0.01"
                value={formValor}
                onChange={(e) => setFormValor(e.target.value)}
                placeholder="0.00"
                className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] mt-1"
              />
            </div>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onConfirmar}
              disabled={salvando}
              className="flex-1 min-h-11 bg-accent hover:bg-accent-hover text-on-accent text-sm font-medium rounded-lg disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              {salvando ? <Loader2 className="animate-spin" size={14} /> : <Save size={14} />}
              {formModo === 'terminar' ? 'Terminar' : 'Guardar'}
            </button>
            <button type="button" onClick={onFechar} disabled={salvando} className="px-4 min-h-11 text-sm font-medium text-secondary hover:text-primary">
              Cancelar
            </button>
          </div>
        </div>
      )}

      {temHistorico && (
        <div className="space-y-1.5 pt-3 border-t border-border">
          <p className="font-serif font-semibold text-[18px]">Histórico</p>
          {[...periodos]
            .sort((a, b) => b.de.localeCompare(a.de))
            .map((p, i) => (
              <div key={i} className="flex items-center justify-between text-[13px] border-b border-divider py-2">
                <span className="text-secondary font-semibold">
                  {formatarMesAno(p.de)} — {p.ate ? formatarMesAno(p.ate) : 'em aberto'}
                </span>
                <span className="tabular-nums font-semibold text-primary">{formatarMoeda(p.valor)}</span>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

export default function AdminTeam() {
  const { toast, showError, showSuccess } = useStatusToast();
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [team, setTeam] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Formulário
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('professor');
  const [password, setPassword] = useState(''); // ESTADO MOVIDO PARA DENTRO

  // Repor palavra-passe de um professor/secretaria (nunca admin) — mesmo
  // padrão de "mostrar uma só vez" já usado para alunos em alunos/editar.
  const [resetLoadingId, setResetLoadingId] = useState<string | null>(null);
  const [resetResultado, setResetResultado] = useState<{ member: any; password: string } | null>(null);
  const [mostrarResetResultado, setMostrarResetResultado] = useState(false);

  // Tipo de remuneração atual (implícito, por mês) de cada professor — para
  // a etiqueta na lista e para excluir professores de salário do aviso de
  // "tarifa não definida" (nunca precisam de tarifa).
  const [tipoAtualPorProfessor, setTipoAtualPorProfessor] = useState<Record<string, TipoRemuneracaoMes>>({});

  // Tarifa do professor (modal "Remuneração de {nome}")
  const [tarifaModalMember, setTarifaModalMember] = useState<any | null>(null);
  const [tarifaTipo, setTarifaTipo] = useState('');
  const [tarifaValor, setTarifaValor] = useState('');
  const [tarifaEscalaAluno, setTarifaEscalaAluno] = useState(false);
  const [savingTarifa, setSavingTarifa] = useState(false);

  // Tipo de remuneração selecionado DENTRO do modal (só decide que secção
  // mostrar — a mudança de tipo real só acontece ao definir/terminar um
  // período, nunca aqui).
  const [tipoRemuneracaoSelecionado, setTipoRemuneracaoSelecionado] = useState<TipoRemuneracaoMes>('variavel');
  const [periodosSalario, setPeriodosSalario] = useState<PeriodoCustoFixo[]>([]);
  const [periodosValorHora, setPeriodosValorHora] = useState<PeriodoCustoFixo[]>([]);
  const [loadingPeriodos, setLoadingPeriodos] = useState(false);
  const [periodoFormAberto, setPeriodoFormAberto] = useState<FormPeriodoAberto>(null);
  const [periodoFormDe, setPeriodoFormDe] = useState('');
  const [periodoFormValor, setPeriodoFormValor] = useState('');
  const [salvandoPeriodo, setSalvandoPeriodo] = useState(false);

  // Sessões já dadas por professores sem tarifa definida — aviso, não bloqueio
  // (ver /admin/explicacoes: dado=true sem tarifa grava valor_calculado=0€ em silêncio).
  // Um professor de salário nunca entra aqui: não precisa de tarifa nenhuma.
  const [sessoesSemTarifaCount, setSessoesSemTarifaCount] = useState<Record<string, number>>({});

  // Exceções de tarifa por disciplina/ano (tarifas_professor_disciplina)
  const [subjects, setSubjects] = useState<any[]>([]);
  const [excecoes, setExcecoes] = useState<any[]>([]);
  const [loadingExcecoes, setLoadingExcecoes] = useState(false);
  const [excecaoEditandoId, setExcecaoEditandoId] = useState<string | null>(null); // null = formulário fechado, 'novo' = a criar
  const [excecaoDisciplinaId, setExcecaoDisciplinaId] = useState('');
  const [excecaoAno, setExcecaoAno] = useState(''); // '' = todos os anos
  const [excecaoTipo, setExcecaoTipo] = useState('');
  const [excecaoValor, setExcecaoValor] = useState('');
  const [excecaoEscalaAluno, setExcecaoEscalaAluno] = useState(false);
  const [savingExcecao, setSavingExcecao] = useState(false);

  const mesAtual = getHojeLisboa().slice(0, 7);

  const fetchTeam = async () => {
    const { data } = await supabase.from('staff').select('id, name, email, role, tambem_professor').order('name');
    const membros = data || [];

    const professorIds = membros.filter((m) => m.role?.toLowerCase() === 'professor').map((m) => m.id);

    // Tarifa variável vive em staff_remuneracao (só admin lê/escreve) — um
    // professor sem linha ali fica com tarifa vazia, como antes em staff.
    let tarifaPorProfessor: Record<string, { tarifa_tipo: string | null; tarifa_valor: number | null; tarifa_escala_aluno: boolean }> = {};
    if (professorIds.length > 0) {
      const { data: remuneracaoData } = await supabase
        .from('staff_remuneracao')
        .select('staff_id, tarifa_tipo, tarifa_valor, tarifa_escala_aluno')
        .in('staff_id', professorIds);
      (remuneracaoData || []).forEach((r: any) => {
        tarifaPorProfessor[r.staff_id] = {
          tarifa_tipo: r.tarifa_tipo,
          tarifa_valor: r.tarifa_valor,
          tarifa_escala_aluno: r.tarifa_escala_aluno,
        };
      });
    }

    const membrosComTarifa = membros.map((m) => ({
      ...m,
      tarifa_tipo: tarifaPorProfessor[m.id]?.tarifa_tipo ?? null,
      tarifa_valor: tarifaPorProfessor[m.id]?.tarifa_valor ?? null,
      tarifa_escala_aluno: tarifaPorProfessor[m.id]?.tarifa_escala_aluno ?? false,
    }));

    setTeam(membrosComTarifa);
    setLoading(false);

    let tiposPorProfessor: Record<string, TipoRemuneracaoMes> = {};
    if (professorIds.length > 0) {
      const { data: periodosSalarioData } = await supabase
        .from('periodos_valor_professor')
        .select('professor_id, de, ate, valor')
        .eq('tipo', 'salario')
        .in('professor_id', professorIds);

      const porProf: Record<string, PeriodoCustoFixo[]> = {};
      (periodosSalarioData || []).forEach((p: any) => {
        if (!porProf[p.professor_id]) porProf[p.professor_id] = [];
        porProf[p.professor_id].push({ de: p.de, ate: p.ate, valor: Number(p.valor) });
      });
      professorIds.forEach((id) => {
        tiposPorProfessor[id] = tipoNoMes(porProf[id] || [], mesAtual);
      });
    }
    setTipoAtualPorProfessor(tiposPorProfessor);

    const semTarifaIds = membrosComTarifa
      .filter((m) => m.role?.toLowerCase() === 'professor' && !m.tarifa_tipo && tiposPorProfessor[m.id] !== 'salario')
      .map((m) => m.id);

    if (semTarifaIds.length === 0) {
      setSessoesSemTarifaCount({});
      return;
    }

    const { data: sessoesDadas } = await supabase
      .from('explicacoes')
      .select('professor_id')
      .eq('dado', true)
      .in('professor_id', semTarifaIds);

    const contagem: Record<string, number> = {};
    (sessoesDadas || []).forEach((s) => {
      contagem[s.professor_id] = (contagem[s.professor_id] || 0) + 1;
    });
    setSessoesSemTarifaCount(contagem);
  };

  useEffect(() => {
    fetchTeam();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Disciplinas do centro, para o dropdown das exceções.
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      const centro_id = user?.app_metadata?.centro_id;
      if (!centro_id) return;
      supabase
        .from('subjects')
        .select('id, name, anos_aplicaveis')
        .eq('centro_id', centro_id)
        .order('name')
        .then(({ data }) => setSubjects(data || []));
    });
  }, []);

  // Exceções do professor cujo modal de tarifa está aberto.
  useEffect(() => {
    if (!tarifaModalMember) {
      setExcecoes([]);
      fecharFormExcecao();
      return;
    }
    setLoadingExcecoes(true);
    supabase
      .from('tarifas_professor_disciplina')
      .select('*, subjects(name)')
      .eq('professor_id', tarifaModalMember.id)
      .order('ano_escolar', { ascending: true, nullsFirst: true })
      .then(({ data, error }) => {
        setLoadingExcecoes(false);
        if (error) {
          showError('Erro ao carregar exceções: ' + error.message);
          return;
        }
        setExcecoes(data || []);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tarifaModalMember]);

  const anosParaDisciplina = (disciplinaId: string) => {
    const disciplina = subjects.find((s) => String(s.id) === disciplinaId);
    if (!disciplina?.anos_aplicaveis || disciplina.anos_aplicaveis.length === 0) {
      return Array.from({ length: 12 }, (_, i) => i + 1);
    }
    return [...disciplina.anos_aplicaveis].sort((a: number, b: number) => a - b);
  };

  const abrirNovaExcecao = () => {
    setExcecaoEditandoId('novo');
    setExcecaoDisciplinaId('');
    setExcecaoAno('');
    setExcecaoTipo('');
    setExcecaoValor('');
    setExcecaoEscalaAluno(false);
  };

  const editarExcecao = (exc: any) => {
    setExcecaoEditandoId(exc.id);
    setExcecaoDisciplinaId(String(exc.disciplina_id));
    setExcecaoAno(exc.ano_escolar != null ? String(exc.ano_escolar) : '');
    setExcecaoTipo(exc.tarifa_tipo);
    setExcecaoValor(exc.tarifa_valor.toString());
    setExcecaoEscalaAluno(exc.tarifa_escala_aluno || false);
  };

  const fecharFormExcecao = () => {
    setExcecaoEditandoId(null);
    setExcecaoDisciplinaId('');
    setExcecaoAno('');
    setExcecaoTipo('');
    setExcecaoValor('');
    setExcecaoEscalaAluno(false);
  };

  const handleSalvarExcecao = async () => {
    if (!tarifaModalMember) return;
    if (!excecaoDisciplinaId) {
      showError('Escolhe a disciplina.');
      return;
    }
    if (!excecaoTipo) {
      showError('Escolhe o tipo de tarifa.');
      return;
    }
    const valor = parseFloat(excecaoValor);
    if (isNaN(valor) || valor < 0) {
      showError('Indica um valor de tarifa válido.');
      return;
    }

    const ctx = await getAdminContext();
    if (!ctx) return;

    setSavingExcecao(true);
    const payload = {
      professor_id: tarifaModalMember.id,
      disciplina_id: Number(excecaoDisciplinaId),
      ano_escolar: excecaoAno === '' ? null : Number(excecaoAno),
      tarifa_tipo: excecaoTipo,
      tarifa_valor: valor,
      tarifa_escala_aluno: excecaoEscalaAluno,
    };

    const { error } =
      excecaoEditandoId && excecaoEditandoId !== 'novo'
        ? await supabase.from('tarifas_professor_disciplina').update(payload).eq('id', excecaoEditandoId)
        : await supabase.from('tarifas_professor_disciplina').insert(payload);

    setSavingExcecao(false);

    if (error) {
      if (error.code === '23505') {
        showError('Já existe uma exceção para esta disciplina e ano — edita a que já existe em vez de criar outra.');
      } else {
        showError('Erro ao guardar exceção: ' + error.message);
      }
      return;
    }

    showSuccess('Exceção guardada.');
    fecharFormExcecao();
    const { data } = await supabase
      .from('tarifas_professor_disciplina')
      .select('*, subjects(name)')
      .eq('professor_id', tarifaModalMember.id)
      .order('ano_escolar', { ascending: true, nullsFirst: true });
    setExcecoes(data || []);
  };

  const handleApagarExcecao = async (id: string) => {
    if (!await confirmar({ titulo: 'Remover exceção de tarifa', mensagem: 'Remover esta exceção de tarifa?', confirmarTexto: 'Remover', perigo: true })) return;
    const ctx = await getAdminContext();
    if (!ctx) return;
    const { error } = await supabase.from('tarifas_professor_disciplina').delete().eq('id', id);
    if (error) {
      showError('Erro ao remover exceção: ' + error.message);
      return;
    }
    setExcecoes((prev) => prev.filter((e) => e.id !== id));
    showSuccess('Exceção removida.');
  };

  const getAdminContext = async (): Promise<{ centro_id: string } | null> => {
    const { data: { user } } = await supabase.auth.getUser();
    const role_meta = user?.app_metadata?.role;
    const centro_id = user?.app_metadata?.centro_id;

    if (role_meta?.toLowerCase() !== 'admin') {
      setFormError('Sem permissões de administrador para esta ação.');
      return null;
    }
    if (!centro_id) {
      setFormError('Não foi possível obter o centro. Recarrega a página.');
      return null;
    }
    return { centro_id };
  };

  const handleAdd = async (e: any) => {
    e.preventDefault();
    if (!email || !name || !password) return;
    setFormError(null);

    if (password.length < 6) {
      setFormError('A palavra-passe tem de ter pelo menos 6 caracteres.');
      return;
    }

    setSubmitting(true);

    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;

    const res = await fetch('/api/admin/criar-staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.toLowerCase().trim(),
        password,
        name,
        role,
        centro_id,
      }),
    });

    const result = await res.json();

    if (!res.ok) {
      setFormError(result.error || 'Erro ao criar membro da equipa.');
    } else {
      setName('');
      setEmail('');
      setPassword('');
      fetchTeam();
    }
    setSubmitting(false);
  };

  const handleReporPasswordStaff = async (member: any) => {
    if (!await confirmar({ titulo: 'Repor palavra-passe', mensagem: `A palavra-passe atual de ${member.name} deixa de funcionar imediatamente. Vais receber uma nova para lhe entregar pessoalmente. Continuar?`, confirmarTexto: 'Repor palavra-passe', perigo: true })) return;
    setResetLoadingId(member.id);
    try {
      const res = await fetch('/api/admin/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffId: member.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setMostrarResetResultado(false);
        setResetResultado({ member, password: body.password });
      } else {
        showError(body?.error || `Erro ao repor a palavra-passe (${res.status}).`);
      }
    } catch (err: any) {
      showError(err?.message || 'Erro de rede ao repor a palavra-passe.');
    } finally {
      setResetLoadingId(null);
    }
  };

  const fecharResetResultado = () => {
    setResetResultado(null);
    setMostrarResetResultado(false);
  };

  const copiarPasswordReposta = async () => {
    if (!resetResultado) return;
    try {
      await navigator.clipboard.writeText(resetResultado.password);
      showSuccess('Copiado.');
    } catch {
      showError('Não foi possível copiar — copia manualmente.');
    }
  };

  // «Também dá aulas» (só admin; só a direção vê o interruptor — esta página é da direção).
  // Sem tarifas, períodos de valor nem remuneração: a pessoa não entra nas contas dos professores.
  const [aTrocarAulasId, setATrocarAulasId] = useState<string | null>(null);
  const handleTrocarTambemProfessor = async (member: any) => {
    if (aTrocarAulasId) return;
    const novo = !member.tambem_professor;
    setATrocarAulasId(member.id);
    const { error } = await supabase.from('staff').update({ tambem_professor: novo }).eq('id', member.id);
    setATrocarAulasId(null);
    if (error) {
      showError('Não foi possível alterar «Também dá aulas»: ' + error.message);
      return;
    }
    setTeam((prev) => prev.map((m) => (m.id === member.id ? { ...m, tambem_professor: novo } : m)));
    window.dispatchEvent(new Event(EVENTO_TAMBEM_PROFESSOR));
    showSuccess(novo ? `${member.name} passa a dar aulas.` : `${member.name} deixa de dar aulas.`);
  };

  const handleDelete = async (id: string) => {
    if (!await confirmar({ titulo: 'Remover membro da equipa', mensagem: 'Remover este membro da equipa? Ele deixará de ter acesso ao Admin.', confirmarTexto: 'Remover membro', perigo: true })) return;
    setFormError(null);

    const ctx = await getAdminContext();
    if (!ctx) return;

    await supabase.from('staff').delete().eq('id', id);
    fetchTeam();
  };

  const abrirTarifaModal = async (member: any) => {
    setTarifaModalMember(member);
    setTarifaTipo(member.tarifa_tipo || '');
    setTarifaValor(member.tarifa_valor?.toString() || '');
    setTarifaEscalaAluno(member.tarifa_escala_aluno || false);
    setTipoRemuneracaoSelecionado(tipoAtualPorProfessor[member.id] || 'variavel');
    setPeriodoFormAberto(null);

    setLoadingPeriodos(true);
    try {
      const { salario, valorHora } = await obterPeriodosDoProfessor(member.id);
      setPeriodosSalario(salario);
      setPeriodosValorHora(valorHora);
    } catch (e: any) {
      showError('Erro ao carregar períodos de remuneração: ' + e.message);
    } finally {
      setLoadingPeriodos(false);
    }
  };

  const fecharTarifaModal = () => {
    setTarifaModalMember(null);
    setPeriodosSalario([]);
    setPeriodosValorHora([]);
    setPeriodoFormAberto(null);
    setPeriodoFormDe('');
    setPeriodoFormValor('');
  };

  const handleSaveTarifa = async () => {
    if (!tarifaModalMember) return;

    // Tipo e valor vazios ao mesmo tempo = limpar a tarifa (sem tarifa_tipo
    // escolhido, sem o professor a ter escrito um valor).
    const valorBruto = tarifaValor.trim();
    const semTarifa = !tarifaTipo && valorBruto === '';

    let valor: number | null = null;
    if (!semTarifa) {
      if (!tarifaTipo) {
        showError('Escolhe o tipo de tarifa.');
        return;
      }
      valor = parseFloat(valorBruto);
      if (isNaN(valor) || valor < 0) {
        showError('Indica um valor de tarifa válido (não negativo).');
        return;
      }
    }

    const ctx = await getAdminContext();
    if (!ctx) return;

    setSavingTarifa(true);
    const { error } = await supabase
      .from('staff_remuneracao')
      .upsert(
        {
          staff_id: tarifaModalMember.id,
          centro_id: ctx.centro_id,
          tarifa_tipo: semTarifa ? null : tarifaTipo,
          tarifa_valor: semTarifa ? null : valor,
          tarifa_escala_aluno: semTarifa ? false : tarifaEscalaAluno,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'staff_id' }
      );
    setSavingTarifa(false);

    if (error) {
      showError('Erro ao guardar tarifa: ' + error.message);
      return;
    }
    showSuccess('Tarifa atualizada com sucesso.');
  };

  // --- Períodos de remuneração (salário mensal / valor por dia) ---

  const abrirPeriodoFormValor = (tipo: 'salario' | 'valor_hora') => {
    const periodos = tipo === 'salario' ? periodosSalario : periodosValorHora;
    const estado = estadoCustoFixoNoMes(periodos, mesAtual);
    setPeriodoFormDe(mesAtual);
    setPeriodoFormValor(estado.estado === 'ativo' && estado.valor != null ? String(estado.valor) : '');
    setPeriodoFormAberto({ tipo, modo: 'valor' });
  };

  const abrirPeriodoFormTerminar = (tipo: 'salario' | 'valor_hora') => {
    setPeriodoFormDe(mesAtual);
    setPeriodoFormValor('');
    setPeriodoFormAberto({ tipo, modo: 'terminar' });
  };

  const fecharPeriodoForm = () => {
    setPeriodoFormAberto(null);
    setPeriodoFormDe('');
    setPeriodoFormValor('');
  };

  const recarregarPeriodos = async () => {
    if (!tarifaModalMember) return;
    const { salario, valorHora } = await obterPeriodosDoProfessor(tarifaModalMember.id);
    setPeriodosSalario(salario);
    setPeriodosValorHora(valorHora);
    fetchTeam();
  };

  const handleConfirmarPeriodo = async () => {
    if (!tarifaModalMember || !periodoFormAberto) return;
    if (!periodoFormDe) {
      showError('Escolhe o mês.');
      return;
    }
    const { tipo, modo } = periodoFormAberto;

    setSalvandoPeriodo(true);
    try {
      if (modo === 'terminar') {
        const { error } = await supabase.rpc('terminar_periodo_professor', {
          p_professor: tarifaModalMember.id,
          p_tipo: tipo,
          p_a_partir_de: mesParaData(periodoFormDe),
        });
        if (error) throw error;
        showSuccess('Período terminado.');
      } else {
        const valor = parseFloat(periodoFormValor);
        if (isNaN(valor) || valor <= 0) {
          showError('Indica um valor válido.');
          setSalvandoPeriodo(false);
          return;
        }
        const { error } = await supabase.rpc('definir_periodo_professor', {
          p_professor: tarifaModalMember.id,
          p_tipo: tipo,
          p_de: mesParaData(periodoFormDe),
          p_valor: valor,
        });
        if (error) throw error;
        showSuccess('Valor atualizado.');
      }
      fecharPeriodoForm();
      await recarregarPeriodos();
    } catch (e: any) {
      showError(mensagemErroCusto(e));
    } finally {
      setSalvandoPeriodo(false);
    }
  };

  const handleEscolherTipoRemuneracao = (tipo: TipoRemuneracaoMes) => {
    setTipoRemuneracaoSelecionado(tipo);
    fecharPeriodoForm();
    // Primeira vez (sem histórico nenhum de salário): o formulário já abre
    // pedido logo o valor e o mês de início, sem passo extra.
    if (tipo === 'salario' && periodosSalario.length === 0) {
      abrirPeriodoFormValor('salario');
    }
  };

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" aria-label="A carregar" /></div>;

  const estadoSalarioAtual = tarifaModalMember ? estadoCustoFixoNoMes(periodosSalario, mesAtual) : null;
  const estadoValorHoraAtual = tarifaModalMember ? estadoCustoFixoNoMes(periodosValorHora, mesAtual) : null;

  const classeCampoEquipa = 'w-full min-h-11 bg-surface border border-field-border text-primary pl-10 pr-3 rounded-lg text-[15px] transition-colors duration-150 placeholder:text-secondary';
  const classeRotuloEquipa = 'block text-sm font-medium text-secondary mb-1.5';
  const nProfessores = team.filter((m) => m.role?.toLowerCase() === 'professor').length;
  const classeSecundarioEquipa = 'min-h-11 flex items-center gap-2 bg-surface border border-field-border px-4 rounded-lg text-sm font-medium text-primary hover:bg-raised transition-colors duration-150';

  return (
    <main className="min-h-screen bg-page text-primary p-5 md:px-12 md:py-10 max-w-5xl mx-auto">

      <header className="flex flex-wrap items-end justify-between gap-4 mb-8">
        <div>
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Equipa</h1>
          <p className="text-secondary text-sm mt-1.5">{team.length} {team.length === 1 ? 'pessoa' : 'pessoas'} com acesso · {nProfessores} {nProfessores === 1 ? 'professor' : 'professores'}</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <Link href="/admin/perfil" className={classeSecundarioEquipa}>
            <UserCog size={16} aria-hidden="true" /> O meu perfil
          </Link>
          <Link href="/admin/equipa/horas-trabalho" className={classeSecundarioEquipa}>
            <CalendarClock size={16} aria-hidden="true" /> Horas de trabalho
          </Link>
        </div>
      </header>

      <div className="grid md:grid-cols-3 gap-8">

        <section className="md:col-span-1 bg-surface border border-border p-5 md:p-6 rounded-[10px] h-fit">
          <h2 className="mb-4 text-primary font-serif font-semibold text-[21px]">Novo membro</h2>

          <form onSubmit={handleAdd} className="space-y-4">
            <div>
              <label htmlFor="equipa-nome" className={classeRotuloEquipa}>Nome</label>
              <div className="relative">
                <User className="absolute left-3 top-3.5 text-secondary" size={16} aria-hidden="true" />
                <input
                    id="equipa-nome"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex: Maria Santos"
                    className={classeCampoEquipa}
                    required
                />
              </div>
            </div>

            <div>
              <label htmlFor="equipa-email" className={classeRotuloEquipa}>Email de acesso</label>
              <div className="relative">
                <Mail className="absolute left-3 top-3.5 text-secondary" size={16} aria-hidden="true" />
                <input
                    id="equipa-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="email@gmail.com"
                    className={classeCampoEquipa}
                    required
                />
              </div>
            </div>

            <div>
              <label htmlFor="equipa-password" className={classeRotuloEquipa}>Palavra-passe provisória</label>
              <div className="relative">
                <Lock className="absolute left-3 top-3.5 text-secondary" size={16} aria-hidden="true" />
                <input
                    id="equipa-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    className={classeCampoEquipa}
                    required
                />
              </div>
            </div>

            <div>
              <label htmlFor="equipa-cargo" className={classeRotuloEquipa}>Cargo</label>
              <select
                id="equipa-cargo"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="w-full min-h-11 bg-surface border border-field-border text-primary px-3 rounded-lg text-[15px]"
              >
                <option value="professor">Professor</option>
                <option value="Secretaria">Secretaria</option>
                <option value="Admin">Admin</option>
              </select>
            </div>

            {formError && (
              <p className="text-danger text-[13px]">{formError}</p>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-11 bg-accent hover:bg-accent-hover text-on-accent font-medium rounded-lg transition-colors duration-150 flex items-center justify-center gap-2 mt-2 disabled:opacity-60"
            >
              {submitting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <><Save size={16} aria-hidden="true" /> Dar acesso</>}
            </button>
          </form>
        </section>

        <section className="md:col-span-2">
          <h2 className="font-serif font-semibold text-[21px] mb-3">Equipa ativa ({team.length})</h2>

          {team.length === 0 ? (
            <div className="bg-surface border border-border rounded-[10px] py-12 px-6 text-center">
              <p className="text-secondary text-sm">Ainda não há ninguém na equipa. Preenche «Novo membro» para dar o primeiro acesso.</p>
            </div>
          ) : (
          <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
          {team.map((member) => {
            const isProfessor = member.role?.toLowerCase() === 'professor';
            const isAdminMember = member.role?.toLowerCase() === 'admin';
            const tipoAtual = tipoAtualPorProfessor[member.id];
            const itensMembro: ItemMenu[] = [];
            if (!isAdminMember) {
              itensMembro.push({ chave: 'repor', rotulo: 'Repor palavra-passe', icone: <KeyRound size={16} aria-hidden="true" className="text-secondary" />, onClick: () => handleReporPasswordStaff(member), testId: `repor-password-${member.id}` });
            }
            itensMembro.push({ chave: 'remover', rotulo: 'Remover da equipa', icone: <Trash2 size={16} aria-hidden="true" className="text-danger" />, onClick: () => handleDelete(member.id), testId: `remover-membro-${member.id}` });
            return (
              <li key={member.id} data-testid={`membro-${member.id}`} className="px-4 md:px-6 py-3.5 flex flex-wrap md:flex-nowrap items-center gap-x-4 gap-y-2">
                <div className="w-10 h-10 shrink-0 rounded-full bg-raised flex items-center justify-center text-sm font-semibold text-secondary" aria-hidden="true">
                  {member.name.charAt(0)}
                </div>
                <div className="min-w-0 flex-1 basis-[calc(100%-120px)] md:basis-auto">
                  <h3 className="font-semibold text-[15px] leading-snug text-primary break-words">{member.name}</h3>
                  <p className="text-[13px] text-secondary break-all">{member.email}</p>
                  <p className="text-[13px] text-secondary flex flex-wrap items-center gap-x-2">
                    <span>{member.role}</span>
                    {isProfessor && tipoAtual && (
                      <span className="flex items-center gap-1.5">
                        <span aria-hidden="true" className={`w-[7px] h-[7px] rounded-full ${tipoAtual === 'salario' ? 'bg-info' : 'bg-muted'}`} />
                        {tipoAtual === 'salario' ? 'Salário' : 'Variável'}
                      </span>
                    )}
                  </p>
                  {isProfessor && tipoAtual === 'variavel' && member.tarifa_tipo && (
                    <p className="text-[13px] text-accent mt-0.5 tabular-nums">
                      {member.tarifa_tipo === 'fixo'
                        ? `${formatarMoeda(member.tarifa_valor)} fixo por sessão`
                        : `${formatarMoeda(member.tarifa_valor)} por hora`}
                      {member.tarifa_escala_aluno ? ' · escala por aluno' : ''}
                    </p>
                  )}
                  {isProfessor && tipoAtual === 'variavel' && !member.tarifa_tipo && sessoesSemTarifaCount[member.id] > 0 && (
                    <p className="text-[13px] text-warning mt-0.5 flex items-start gap-1.5">
                      <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                      Tarifa não definida: {sessoesSemTarifaCount[member.id]} {sessoesSemTarifaCount[member.id] === 1 ? 'sessão dada' : 'sessões dadas'} sem valor
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0 ml-auto">
                  {isAdminMember && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={member.tambem_professor === true}
                      aria-label={`Também dá aulas: ${member.name}`}
                      data-testid={`tambem-professor-${member.id}`}
                      disabled={aTrocarAulasId === member.id}
                      onClick={() => handleTrocarTambemProfessor(member)}
                      className="min-h-11 px-3 flex items-center gap-2.5 rounded-lg border border-field-border bg-surface text-sm font-medium text-primary hover:bg-raised transition-colors duration-150 disabled:opacity-60"
                    >
                      <span aria-hidden="true" className={`relative inline-block w-9 h-5 rounded-full transition-colors duration-150 ${member.tambem_professor ? 'bg-accent' : 'bg-field-border'}`}>
                        <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-surface transition-transform duration-150 ${member.tambem_professor ? 'translate-x-4' : ''}`} />
                      </span>
                      Também dá aulas
                    </button>
                  )}
                  {isProfessor && (
                    <button
                      onClick={() => abrirTarifaModal(member)}
                      className="min-h-11 px-4 rounded-lg border border-field-border bg-surface text-sm font-medium text-primary hover:bg-raised transition-colors duration-150"
                    >
                      Remuneração
                    </button>
                  )}
                  <MenuAcoes
                    ariaLabel={`Mais ações para ${member.name}`}
                    botao={resetLoadingId === member.id ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <MoreHorizontal size={18} aria-hidden="true" />}
                    classeBotao="min-h-11 min-w-11 rounded-lg border border-field-border bg-surface text-secondary flex items-center justify-center hover:bg-raised transition-colors duration-150"
                    itens={itensMembro}
                  />
                </div>
              </li>
            );
          })}
          </ul>
          )}
        </section>
      </div>

      {tarifaModalMember && (
        <div
          className="fixed inset-0 bg-primary/40 z-50 flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) fecharTarifaModal(); }}
        >
          <div className="bg-surface border border-border w-full max-w-md rounded-[10px] shadow-[0_8px_24px_rgba(36,31,24,0.12)] p-6 md:p-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-primary font-serif font-semibold text-[21px]">Remuneração de {tarifaModalMember.name}</h2>
              <button onClick={fecharTarifaModal} aria-label="Fechar" className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-primary transition-colors duration-150">
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            {/* SELETOR DE TIPO — só decide que secção ver; a mudança real só
                acontece ao definir/terminar um período (ver handleConfirmarPeriodo). */}
            <div className="flex items-center bg-page border border-border rounded-[10px] overflow-hidden p-1 mb-6">
              <button
                type="button"
                onClick={() => handleEscolherTipoRemuneracao('salario')}
                className={`flex-1 px-4 py-2 text-sm font-medium rounded-lg transition-colors duration-150 ${
                  tipoRemuneracaoSelecionado === 'salario' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'
                }`}
              >
                Salário mensal
              </button>
              <button
                type="button"
                onClick={() => handleEscolherTipoRemuneracao('variavel')}
                className={`flex-1 px-4 py-2 text-sm font-medium rounded-lg transition-colors duration-150 ${
                  tipoRemuneracaoSelecionado === 'variavel' ? 'bg-accent text-on-accent' : 'text-secondary hover:text-primary'
                }`}
              >
                Variável
              </button>
            </div>

            {loadingPeriodos ? (
              <Loader2 className="animate-spin text-accent mx-auto my-8" size={24} />
            ) : tipoRemuneracaoSelecionado === 'salario' ? (
              <BlocoPeriodoRemuneracao
                periodos={periodosSalario}
                mesAtual={mesAtual}
                sufixo="/mês"
                formAberto={periodoFormAberto?.tipo === 'salario'}
                formModo={periodoFormAberto?.tipo === 'salario' ? periodoFormAberto.modo : undefined}
                onAbrirValor={() => abrirPeriodoFormValor('salario')}
                onAbrirTerminar={() => abrirPeriodoFormTerminar('salario')}
                onFechar={fecharPeriodoForm}
                formDe={periodoFormDe}
                setFormDe={setPeriodoFormDe}
                formValor={periodoFormValor}
                setFormValor={setPeriodoFormValor}
                onConfirmar={handleConfirmarPeriodo}
                salvando={salvandoPeriodo}
                notaBloqueio={
                  estadoValorHoraAtual?.estado === 'ativo'
                    ? `Este professor tem valor por hora ativo em ${formatarMesAno(mesAtual)} — termina-o primeiro para definir salário.`
                    : undefined
                }
              />
            ) : (
              <div className="space-y-6">
                <div>
                  <label className="block text-sm font-medium text-secondary mb-1.5">Tipo de tarifa</label>
                  <select
                    value={tarifaTipo}
                    onChange={(e) => setTarifaTipo(e.target.value)}
                    className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] mt-1"
                  >
                    <option value="">Selecionar...</option>
                    <option value="fixo">Fixo por sessão</option>
                    <option value="por_hora">Por hora</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-secondary mb-1.5">Valor (€)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={tarifaValor}
                    onChange={(e) => setTarifaValor(e.target.value)}
                    placeholder="0.00"
                    className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] mt-1"
                  />
                </div>

                <label className="flex items-center gap-3 bg-page p-4 rounded-[10px] border border-border cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tarifaEscalaAluno}
                    onChange={(e) => setTarifaEscalaAluno(e.target.checked)}
                    className="w-4 h-4 accent-accent"
                  />
                  <span className="text-sm font-semibold text-primary">Multiplica pelo nº de alunos presentes na sessão</span>
                </label>

                <button
                  onClick={handleSaveTarifa}
                  disabled={savingTarifa}
                  className="w-full bg-accent hover:bg-accent-hover text-on-accent p-4 rounded-lg font-medium flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-50"
                >
                  {savingTarifa ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />}
                  Guardar tarifa
                </button>

                {/* EXCEÇÕES POR DISCIPLINA/ANO — vencem sobre a tarifa geral acima */}
                <div className="pt-6 border-t border-border">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="font-serif font-semibold text-[18px]">Exceções por disciplina</h3>
                    {excecaoEditandoId === null && (
                      <button
                        type="button"
                        onClick={abrirNovaExcecao}
                        className="min-h-11 text-sm font-medium text-accent hover:text-accent-hover flex items-center gap-1"
                      >
                        <Plus size={12} /> Adicionar exceção
                      </button>
                    )}
                  </div>

                  {loadingExcecoes ? (
                    <Loader2 className="animate-spin text-accent mx-auto my-4" size={18} />
                  ) : (
                    <div className="space-y-2 mb-3">
                      {excecoes.length === 0 && excecaoEditandoId === null && (
                        <p className="text-[13px] text-secondary">Sem exceções — usa sempre a tarifa geral acima.</p>
                      )}
                      {excecoes.map((exc) => (
                        <div key={exc.id} className="border-b border-divider py-3 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-primary truncate">
                              {exc.subjects?.name}{' '}
                              <span className="text-secondary font-normal">
                                · {exc.ano_escolar != null ? `${exc.ano_escolar}.º ano` : 'Todos os anos'}
                              </span>
                            </p>
                            <p className="text-[13px] text-accent">
                              {exc.tarifa_tipo === 'fixo'
                                ? `${formatarMoeda(exc.tarifa_valor)} fixo`
                                : `${formatarMoeda(exc.tarifa_valor)}/hora`}
                              {exc.tarifa_escala_aluno ? ' · escala por aluno' : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button type="button" onClick={() => editarExcecao(exc)} aria-label="Editar exceção" className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-accent transition-colors duration-150">
                              <Pencil size={14} />
                            </button>
                            <button type="button" onClick={() => handleApagarExcecao(exc.id)} aria-label="Apagar exceção" className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-danger transition-colors duration-150">
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {excecaoEditandoId !== null && (
                    <div className="border-t border-divider pt-4 space-y-3">
                      <select
                        value={excecaoDisciplinaId}
                        onChange={(e) => { setExcecaoDisciplinaId(e.target.value); setExcecaoAno(''); }}
                        className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px]"
                      >
                        <option value="">Disciplina...</option>
                        {subjects.map((s: any) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>

                      <select
                        value={excecaoAno}
                        onChange={(e) => setExcecaoAno(e.target.value)}
                        disabled={!excecaoDisciplinaId}
                        className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px] disabled:opacity-50"
                      >
                        <option value="">Todos os anos</option>
                        {anosParaDisciplina(excecaoDisciplinaId).map((ano) => (
                          <option key={ano} value={ano}>{ano}.º ano</option>
                        ))}
                      </select>

                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={excecaoTipo}
                          onChange={(e) => setExcecaoTipo(e.target.value)}
                          className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px]"
                        >
                          <option value="">Tipo...</option>
                          <option value="fixo">Fixo por sessão</option>
                          <option value="por_hora">Por hora</option>
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          value={excecaoValor}
                          onChange={(e) => setExcecaoValor(e.target.value)}
                          placeholder="0.00€"
                          className="w-full bg-surface border border-field-border text-primary min-h-11 px-3 rounded-lg text-[15px]"
                        />
                      </div>

                      <label className="flex items-center gap-2 text-[13px] font-medium text-primary cursor-pointer">
                        <input
                          type="checkbox"
                          checked={excecaoEscalaAluno}
                          onChange={(e) => setExcecaoEscalaAluno(e.target.checked)}
                          className="w-4 h-4 accent-accent"
                        />
                        Multiplica pelo nº de alunos
                      </label>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={handleSalvarExcecao}
                          disabled={savingExcecao}
                          className="flex-1 min-h-11 bg-accent hover:bg-accent-hover text-on-accent text-sm font-medium rounded-lg disabled:opacity-50 flex items-center justify-center gap-1.5"
                        >
                          {savingExcecao ? <Loader2 className="animate-spin" size={14} /> : <Save size={14} />} Guardar
                        </button>
                        <button
                          type="button"
                          onClick={fecharFormExcecao}
                          disabled={savingExcecao}
                          className="px-4 min-h-11 text-sm font-medium text-secondary hover:text-primary"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* VALOR POR HORA DE TRABALHO — mesmo editor de período, tipo valor_hora */}
                <div className="pt-6 border-t border-border">
                  <h3 className="font-serif font-semibold text-[18px] mb-3">Valor por hora de trabalho</h3>
                  <BlocoPeriodoRemuneracao
                    periodos={periodosValorHora}
                    mesAtual={mesAtual}
                    sufixo="/hora"
                    formAberto={periodoFormAberto?.tipo === 'valor_hora'}
                    formModo={periodoFormAberto?.tipo === 'valor_hora' ? periodoFormAberto.modo : undefined}
                    onAbrirValor={() => abrirPeriodoFormValor('valor_hora')}
                    onAbrirTerminar={() => abrirPeriodoFormTerminar('valor_hora')}
                    onFechar={fecharPeriodoForm}
                    formDe={periodoFormDe}
                    setFormDe={setPeriodoFormDe}
                    formValor={periodoFormValor}
                    setFormValor={setPeriodoFormValor}
                    onConfirmar={handleConfirmarPeriodo}
                    salvando={salvandoPeriodo}
                    notaBloqueio={
                      estadoSalarioAtual?.estado === 'ativo'
                        ? `Este professor está de salário em ${formatarMesAno(mesAtual)} — termina o salário primeiro para definir valor por hora.`
                        : undefined
                    }
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {resetResultado && (
        <div
          className="fixed inset-0 bg-primary/40 z-50 flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) fecharResetResultado(); }}
        >
          <div className="bg-surface border border-border w-full max-w-md rounded-[10px] shadow-[0_8px_24px_rgba(36,31,24,0.12)] p-8">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-primary font-serif font-semibold text-[21px]">Palavra-Passe de {resetResultado.member.name}</h2>
              <button onClick={fecharResetResultado} aria-label="Fechar" className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-primary transition-colors duration-150">
                <X size={20} />
              </button>
            </div>

            <p className="text-[13px] text-warning bg-warning-bg rounded-lg px-4 py-3 mb-4">
              Mostrada uma só vez. Entregue-a pessoalmente.
            </p>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={mostrarResetResultado ? 'text' : 'password'}
                  readOnly
                  value={resetResultado.password}
                  className="w-full bg-surface border border-field-border min-h-11 px-3 pr-12 rounded-lg tabular-nums text-[15px] text-primary"
                />
                <button
                  type="button"
                  onClick={() => setMostrarResetResultado((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-primary transition-colors duration-150"
                >
                  {mostrarResetResultado ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <button
                type="button"
                onClick={copiarPasswordReposta}
                title="Copiar"
                className="px-4 bg-surface hover:bg-border border border-field-border rounded-lg transition-colors duration-150 text-secondary hover:text-primary shrink-0"
              >
                <Copy size={16} />
              </button>
            </div>

            <button
              type="button"
              onClick={fecharResetResultado}
              className="w-full mt-6 min-h-11 bg-accent hover:bg-accent-hover text-on-accent rounded-lg font-medium text-sm transition-colors duration-150"
            >
              Concluído
            </button>
          </div>
        </div>
      )}

      {dialogoConfirmar}
      <StatusToast toast={toast} />
    </main>
  );
}
