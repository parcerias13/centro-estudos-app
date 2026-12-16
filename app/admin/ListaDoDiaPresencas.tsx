'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getHojeLisboa, diaSemanaLisboa, dataLisboaDe, horaLisboaDe, instanteLisboaParaUTC, janelaLarga } from '@/lib/dataLisboa';
import { urlWhatsApp, marcarMensagemEnviada } from '@/lib/whatsapp';
import { DISCIPLINA_ESTUDO_AUTONOMO } from '@/lib/diarioBordo';
import { alunoForaDoHorarioHoje } from '@/lib/extrasCentro';
import {
  HORA_ENTRADA_PADRAO, HORA_SAIDA_PADRAO, limitesRetro, validarDiaRetro, validarHoras,
  instantesRetro, diaSemanaDeData, mesAfetado,
} from '@/lib/presencasRetro';
import { format } from 'date-fns';
import { pt } from 'date-fns/locale';
import {
  Search, X, Plus, Undo2, MessageCircle, CheckCircle2, Loader2, AlertTriangle, Clock, CalendarDays,
} from 'lucide-react';
import CampoData from '@/lib/CampoData';
import { useConfirmar } from '@/lib/ConfirmDialog';
import { formatarMoeda } from '@/lib/moeda';

// Chegadas marcadas pelo staff (toque ou "+ Aluno fora da lista") nunca
// escolhem disciplina nem sala — ver decisão "SEM SELETOR DE DISCIPLINA".
// O aluno, no seu ecrã (app/page.tsx), escolhe disciplina ou usa o mesmo
// "Estudo autónomo" (botão único), segundo config_centro.checkin_aluno.

type Props = {
  alunos: any[];
  presencasAbertas: any[]; // todas as sessões com saida IS NULL, qualquer dia (= `presencas` do Dashboard)
  diarioHoje: any[]; // todas as linhas de diario_bordo de hoje (Europe/Lisbon), qualquer status/saida
  isSubmitting: boolean;
  fetchDados: () => void;
  showError: (mensagem: string) => void;
  showSuccess: (mensagem: string) => void;
  handleWhatsApp: (presencaId: string, telefone: string, nome: string, tipo: 'entrada' | 'saida') => Promise<void>;
  handleDarSaida: (presencaId: string) => Promise<boolean>;
  handleRejeitarEntrada: (presencaId: string) => Promise<void>;
  valorDiaForaHorario: number; // config_extras_centro() — 0 desliga toda a etiqueta
  papel: string | null; // professor nunca vê o valor, só a etiqueta
  onTotalEsperados?: (resumo: { esperadosHoje: number; naSala: number } | null) => void; // para o resumo «Na sala agora» do ecrã Hoje
};

type DiarioRetro = {
  id: string; aluno_id: string; entrada: string; saida: string | null;
  retroativa?: boolean | null; marcada_por?: string | null; marcada_em?: string | null;
};

type Estado = 'esperado' | 'por_validar' | 'chegou' | 'saiu';

type Linha = {
  aluno: any;
  linhaHoje: any | null;
  antiga: any | null; // sessão aberta de um dia anterior, se existir
  estado: Estado;
  foraDoHorario: boolean; // ver lib/extrasCentro.ts — sala de estudo, ativo, com horário e fora dele hoje
};

const CHAVE_WHATSAPP_AO_TOCAR = 'listaDoDia.whatsappAoTocar';

export default function ListaDoDiaPresencas({
  alunos,
  presencasAbertas,
  diarioHoje,
  isSubmitting,
  fetchDados,
  showError,
  showSuccess,
  handleWhatsApp,
  handleDarSaida,
  handleRejeitarEntrada,
  valorDiaForaHorario,
  papel,
  onTotalEsperados,
}: Props) {
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [whatsappAoTocar, setWhatsappAoTocar] = useState(false);
  const [processando, setProcessando] = useState<Set<string>>(new Set());

  // Dia que está a ser marcado. Por omissão (e sempre que o ecrã abre) é hoje;
  // um dia anterior (até 7 dias) é uma marcação retroativa. Nunca persiste.
  const hoje = getHojeLisboa();
  const [dia, setDia] = useState<string>(hoje);
  const retro = dia !== hoje;
  const [horaEntrada, setHoraEntrada] = useState(HORA_ENTRADA_PADRAO);
  const [horaSaida, setHoraSaida] = useState(HORA_SAIDA_PADRAO);
  const [diarioRetro, setDiarioRetro] = useState<DiarioRetro[]>([]);
  const [marcadores, setMarcadores] = useState<Record<string, string>>({});
  const pedidoRetro = useRef(0);

  const [mostrarForaLista, setMostrarForaLista] = useState(false);
  const [pesquisaForaLista, setPesquisaForaLista] = useState('');

  const [fechandoSessao, setFechandoSessao] = useState<{ presencaId: string; nome: string; entrada: string } | null>(null);
  const [horaFechar, setHoraFechar] = useState('');
  const [erroFechar, setErroFechar] = useState<string | null>(null);
  const [aFecharSessao, setAFecharSessao] = useState(false);

  // Preferências por dispositivo (nunca sincronizadas com a BD) — lidas só no
  // cliente, depois do primeiro render, para não desalinhar com o SSR.
  useEffect(() => {
    try {
      setWhatsappAoTocar(localStorage.getItem(CHAVE_WHATSAPP_AO_TOCAR) === '1');
    } catch { /* localStorage indisponível — fica no valor por omissão */ }
  }, []);

  const alternarWhatsappAoTocar = () => {
    const novoValor = !whatsappAoTocar;
    setWhatsappAoTocar(novoValor);
    try { localStorage.setItem(CHAVE_WHATSAPP_AO_TOCAR, novoValor ? '1' : '0'); } catch { /* ignora */ }
  };

  const diaSemanaHoje = retro ? diaSemanaDeData(dia) : diaSemanaLisboa();
  const limites = limitesRetro(hoje);
  // "sexta, 6 de novembro" — EEEE do date-fns em pt dá "sexta-feira"; para o
  // formato curto pedido, tira o sufixo "-feira" (só existe em 2ª a 6ª feira;
  // sábado/domingo ficam como estão).
  const dataReferencia = new Date(`${dia}T12:00:00`);
  const diaSemanaExtenso = format(dataReferencia, 'EEEE', { locale: pt }).replace('-feira', '');
  const dataExtensa = `${diaSemanaExtenso}, ${format(dataReferencia, "d 'de' MMMM", { locale: pt })}`;

  const diarioHojePorAluno = useMemo(() => {
    const mapa = new Map<string, any>();
    for (const linha of retro ? diarioRetro : diarioHoje) {
      const atual = mapa.get(linha.aluno_id);
      if (!atual || new Date(linha.entrada).getTime() > new Date(atual.entrada).getTime()) {
        mapa.set(linha.aluno_id, linha);
      }
    }
    return mapa;
  }, [diarioHoje, diarioRetro, retro]);

  const sessoesAntigasPorAluno = useMemo(() => {
    const mapa = new Map<string, any>();
    if (retro) return mapa; // num dia retroativo não há "sessões que ficaram abertas": o dia vê-se inteiro
    for (const p of presencasAbertas) {
      if (dataLisboaDe(p.entrada) !== hoje && !mapa.has(p.aluno_id)) {
        mapa.set(p.aluno_id, p);
      }
    }
    return mapa;
  }, [presencasAbertas, hoje, retro]);

  const linhas: Linha[] = useMemo(() => {
    const alunosAtivos = alunos.filter((a) => a.ativo !== false);
    const porId = new Map(alunos.map((a) => [a.id, a]));

    const idsEsperados = new Set(
      alunosAtivos
        .filter((a) => (a.sala_estudo ?? true) && a.aluno_horarios?.some((h: any) => h.dia_semana === diaSemanaHoje))
        .map((a) => a.id)
    );

    const idsUniao = new Set<string>([...idsEsperados, ...diarioHojePorAluno.keys(), ...sessoesAntigasPorAluno.keys()]);

    const resultado: Linha[] = [];
    for (const id of idsUniao) {
      const aluno = porId.get(id);
      if (!aluno) continue; // aluno apagado entretanto — não há ficha para mostrar
      const linhaHoje = diarioHojePorAluno.get(id) || null;
      const antiga = sessoesAntigasPorAluno.get(id) || null;
      const foraDoHorario = valorDiaForaHorario > 0 && alunoForaDoHorarioHoje(aluno, diaSemanaHoje);
      let estado: Estado;
      if (!linhaHoje) estado = 'esperado';
      else if (retro) estado = linhaHoje.saida ? 'saiu' : 'chegou'; // dia passado: ou veio (com saída) ou ficou sem saída
      else if (linhaHoje.saida) estado = 'saiu';
      else if (linhaHoje.status === 'validado') estado = 'chegou';
      else estado = 'por_validar';
      resultado.push({ aluno, linhaHoje, antiga, estado, foraDoHorario });
    }

    const prioridade: Record<Estado, number> = { por_validar: 0, chegou: 1, esperado: 2, saiu: 3 };
    resultado.sort((a, b) => prioridade[a.estado] - prioridade[b.estado] || a.aluno.nome.localeCompare(b.aluno.nome));
    return resultado;
  }, [alunos, diarioHojePorAluno, sessoesAntigasPorAluno, diaSemanaHoje, valorDiaForaHorario, retro]);

  const contagens = useMemo(() => {
    let esperados = 0, naSala = 0, saiu = 0;
    for (const l of linhas) {
      if (l.estado === 'esperado') esperados++;
      else if (l.estado === 'saiu') saiu++;
      else naSala++;
    }
    return { esperados, naSala, saiu };
  }, [linhas]);

  const totalHoje = contagens.esperados + contagens.naSala + contagens.saiu;
  useEffect(() => {
    onTotalEsperados?.(retro ? null : { esperadosHoje: totalHoje, naSala: contagens.naSala });
  }, [onTotalEsperados, retro, totalHoje, contagens.naSala]);

  const carregarRetro = useCallback(async () => {
    if (dia === hoje) return; // o dia de hoje vem do Dashboard (diarioHoje)
    const pedido = ++pedidoRetro.current;
    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) { showError('Não foi possível identificar o centro. Recarrega a página.'); return; }
    const { inicio, fim } = janelaLarga(dia);
    const { data, error } = await supabase
      .from('diario_bordo')
      .select('*')
      .eq('centro_id', centro_id)
      .gte('entrada', inicio)
      .lte('entrada', fim);
    if (pedido !== pedidoRetro.current) return; // entretanto escolheu-se outro dia
    if (error) { showError('Erro ao carregar o dia: ' + error.message); return; }
    const doDia = ((data || []) as DiarioRetro[]).filter((d) => dataLisboaDe(d.entrada) === dia);
    setDiarioRetro(doDia);
    const ids = [...new Set(doDia.map((d) => d.marcada_por).filter((id): id is string => !!id))];
    if (ids.length > 0) {
      const { data: equipa } = await supabase.from('staff').select('id, name').in('id', ids);
      if (pedido !== pedidoRetro.current) return;
      setMarcadores(Object.fromEntries(((equipa || []) as { id: string; name: string }[]).map((m) => [m.id, m.name])));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dia, hoje]);

  // Recarrega ao escolher o dia e quando o painel recebe alterações (tempo real).
  // (carregamento de dados de fora: só atualiza o estado depois do pedido terminar)
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { carregarRetro(); }, [carregarRetro, presencasAbertas]);

  const escolherDia = (novo: string) => {
    if (!novo) return;
    const erro = validarDiaRetro(novo, hoje);
    if (erro) { showError(erro); return; }
    setDiarioRetro([]);
    setMostrarForaLista(false);
    setDia(novo);
  };

  const atualizarDepois = () => { fetchDados(); if (retro) carregarRetro(); };

  const marcar = (id: string) => setProcessando((prev) => new Set(prev).add(id));
  const desmarcar = (id: string) => setProcessando((prev) => { const n = new Set(prev); n.delete(id); return n; });

  // Cria uma chegada por toque (Esperado -&gt; Chegou, ou Saiu -&gt; nova chegada).
  // Devolve o id da linha criada, ou null em erro.
  const criarChegada = async (aluno: any): Promise<string | null> => {
    const erroHoras = retro ? validarHoras(horaEntrada, horaSaida) : null;
    if (erroHoras) { showError(erroHoras); return null; }
    const instantes = retro ? instantesRetro(dia, horaEntrada, horaSaida) : null;
    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id || !user) {
      showError('Não foi possível identificar o centro. Recarrega a página.');
      return null;
    }
    const { data, error } = await supabase
      .from('diario_bordo')
      .insert({
        aluno_id: aluno.id,
        subject_id: null,
        subject_name: DISCIPLINA_ESTUDO_AUTONOMO,
        sala_id: null,
        entrada: instantes ? instantes.entrada : new Date().toISOString(),
        // Dia anterior: nasce já com saída (o fecho das 22:00 fecharia uma
        // sessão aberta com a hora de agora). O gatilho carimba quem e quando.
        ...(instantes ? { saida: instantes.saida } : {}),
        status: 'validado',
        verified_at: new Date().toISOString(),
        verified_by: user.id,
        centro_id,
      })
      .select('id')
      .single();
    if (error) {
      showError(retro ? 'Erro ao marcar a presença: ' + error.message : 'Erro ao marcar chegada: ' + error.message);
      return null;
    }
    return data.id as string;
  };

  // Valida (Por validar -&gt; Chegou) com registo de autor. Usado só aqui — o
  // "Aceitar" do modo individual (handleValidarEntrada) fica intocado.
  const validarComAutor = async (presencaId: string): Promise<boolean> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      showError('Sessão expirada — recarrega a página.');
      return false;
    }
    const { error } = await supabase
      .from('diario_bordo')
      .update({ status: 'validado', verified_at: new Date().toISOString(), verified_by: user.id })
      .eq('id', presencaId);
    if (error) {
      showError('Erro ao validar entrada: ' + error.message);
      return false;
    }
    return true;
  };

  const abrirJanelaSeNecessario = (temTelefone: boolean): Window | null => {
    if (!whatsappAoTocar || !temTelefone) return null;
    return window.open('about:blank', '_blank');
  };

  const concluirWhatsApp = async (win: Window | null, telefone: string | null, nome: string, tipo: 'entrada' | 'saida', presencaId: string | null) => {
    if (!win) return;
    if (!telefone || !presencaId) { win.close(); return; }
    win.location.href = urlWhatsApp(telefone, nome, tipo);
    const erro = await marcarMensagemEnviada(supabase, presencaId, tipo);
    if (erro) showError('Erro ao registar envio de mensagem: ' + erro);
  };

  const marcarPresencaRetro = async (aluno: { id: string; nome: string }) => {
    const novoId = await criarChegada(aluno);
    if (!novoId) return;
    const mes = mesAfetado(dia, hoje);
    showSuccess(`${aluno.nome} — presença de ${dataExtensa} marcada.${mes ? ` Conta para ${mes}, não para o mês corrente.` : ''}`);
    atualizarDepois();
  };

  const handleTocarLinha = async (item: Linha) => {
    if (processando.has(item.aluno.id) || isSubmitting) return;
    const telefone: string | null = item.aluno.telefone_encarregado || null;
    if (retro) {
      // Dia anterior: um toque marca "veio" (entrada e saída já gravadas). Quem já
      // está marcado só se desfaz com o botão — nunca há nova chegada nem WhatsApp.
      if (item.estado !== 'esperado') return;
      marcar(item.aluno.id);
      try { await marcarPresencaRetro(item.aluno); } finally { desmarcar(item.aluno.id); }
      return;
    }
    marcar(item.aluno.id);
    try {
      if (item.estado === 'esperado' || item.estado === 'saiu') {
        if (whatsappAoTocar && !telefone) {
          showError(`${item.aluno.nome} não tem número de encarregado — a chegada fica marcada, sem mensagem.`);
        }
        const win = abrirJanelaSeNecessario(!!telefone);
        const novoId = await criarChegada(item.aluno);
        if (novoId) {
          fetchDados();
          await concluirWhatsApp(win, telefone, item.aluno.nome, 'entrada', novoId);
        } else if (win) {
          win.close();
        }
      } else if (item.estado === 'por_validar' && item.linhaHoje) {
        if (whatsappAoTocar && !telefone) {
          showError(`${item.aluno.nome} não tem número de encarregado — a validação fica feita, sem mensagem.`);
        }
        const win = abrirJanelaSeNecessario(!!telefone);
        const ok = await validarComAutor(item.linhaHoje.id);
        if (ok) {
          fetchDados();
          await concluirWhatsApp(win, telefone, item.aluno.nome, 'entrada', item.linhaHoje.id);
        } else if (win) {
          win.close();
        }
      } else if (item.estado === 'chegou' && item.linhaHoje) {
        const win = abrirJanelaSeNecessario(whatsappAoTocar && !!telefone);
        const ok = await handleDarSaida(item.linhaHoje.id);
        if (ok) {
          await concluirWhatsApp(win, telefone, item.aluno.nome, 'saida', item.linhaHoje.id);
        } else if (win) {
          win.close();
        }
      }
    } finally {
      desmarcar(item.aluno.id);
    }
  };

  const handleDesfazer = async (item: Linha, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!item.linhaHoje) return;
    if (processando.has(item.aluno.id)) return;
    marcar(item.aluno.id);
    try {
      if (retro) {
        // Dia anterior: desfazer apaga a marca (nunca a deixa aberta nem "por validar").
        const { error } = await supabase.from('diario_bordo').delete().eq('id', item.linhaHoje.id);
        if (error) showError('Erro ao desfazer: ' + error.message);
        else atualizarDepois();
      } else if (item.estado === 'chegou') {
        // Distingue quem criou a chegada: se o próprio aluno fez o check-in e
        // o staff só validou mais tarde (verified_at bem depois da entrada),
        // "Desfazer" não pode apagar o check-in do aluno — só desfaz a
        // validação, voltando a "Por validar". Só apaga a linha quando foi
        // mesmo o toque do staff a criá-la (verified_at ~ entrada).
        const entradaMs = new Date(item.linhaHoje.entrada).getTime();
        const verificadoMs = item.linhaHoje.verified_at ? new Date(item.linhaHoje.verified_at).getTime() : null;
        const foiValidacaoDeAutoCheckin = verificadoMs === null || verificadoMs - entradaMs > 30_000;

        if (foiValidacaoDeAutoCheckin) {
          const { error } = await supabase
            .from('diario_bordo')
            .update({ status: 'present', verified_at: null, verified_by: null })
            .eq('id', item.linhaHoje.id);
          if (error) showError('Erro ao desfazer: ' + error.message);
          else fetchDados();
        } else {
          const minutosDesdeEntrada = (Date.now() - entradaMs) / 60_000;
          if (minutosDesdeEntrada >= 3) {
            const minutos = Math.round(minutosDesdeEntrada);
            if (!await confirmar({ titulo: 'Apagar a presença', mensagem: `Apagar a presença de ${item.aluno.nome}? Esta sessão, com ${minutos} min de estudo, deixa de contar nos relatórios.`, confirmarTexto: 'Apagar presença', perigo: true })) {
              return;
            }
          }
          const { error } = await supabase.from('diario_bordo').delete().eq('id', item.linhaHoje.id);
          if (error) showError('Erro ao desfazer: ' + error.message);
          else fetchDados();
        }
      } else if (item.estado === 'saiu') {
        const { error } = await supabase.from('diario_bordo').update({ saida: null }).eq('id', item.linhaHoje.id);
        if (error) showError('Erro ao desfazer: ' + error.message);
        else fetchDados();
      } else if (item.estado === 'por_validar') {
        await handleRejeitarEntrada(item.linhaHoje.id);
      }
    } finally {
      desmarcar(item.aluno.id);
    }
  };

  const abrirFecharSessao = (item: Linha, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!item.antiga) return;
    setFechandoSessao({ presencaId: item.antiga.id, nome: item.aluno.nome, entrada: item.antiga.entrada });
    setHoraFechar('');
    setErroFechar(null);
  };

  const confirmarFecharSessao = async () => {
    if (!fechandoSessao) return;
    if (!horaFechar) { setErroFechar('Escolhe a hora de saída.'); return; }
    const diaEntrada = dataLisboaDe(fechandoSessao.entrada);
    const saidaISO = instanteLisboaParaUTC(diaEntrada, horaFechar);
    if (new Date(saidaISO).getTime() <= new Date(fechandoSessao.entrada).getTime()) {
      setErroFechar('A hora de saída tem de ser depois da hora de entrada.');
      return;
    }
    setAFecharSessao(true);
    const { error } = await supabase.from('diario_bordo').update({ saida: saidaISO }).eq('id', fechandoSessao.presencaId);
    setAFecharSessao(false);
    if (error) {
      setErroFechar('Erro ao fechar sessão: ' + error.message);
      return;
    }
    showSuccess('Sessão fechada.');
    setFechandoSessao(null);
    atualizarDepois();
  };

  const alunosForaLista = useMemo(() => {
    const q = pesquisaForaLista.trim().toLowerCase();
    if (!q) return [];
    return alunos.filter((a) => a.ativo !== false && a.nome.toLowerCase().includes(q)).slice(0, 20);
  }, [alunos, pesquisaForaLista]);

  const handleAdicionarForaLista = async (aluno: any) => {
    if (processando.has(aluno.id)) return;
    marcar(aluno.id);
    try {
      const novoId = await criarChegada(aluno);
      if (novoId) {
        showSuccess(retro ? `${aluno.nome} — presença de ${dataExtensa} marcada.${mesAfetado(dia, hoje) ? ` Conta para ${mesAfetado(dia, hoje)}, não para o mês corrente.` : ''}` : `${aluno.nome} — chegada marcada.`);
        atualizarDepois();
      }
    } finally {
      desmarcar(aluno.id);
    }
  };

  const PONTO: Record<Estado, { ponto: string; texto: string; avatar: string }> = {
    esperado: { ponto: 'bg-muted', texto: 'text-secondary', avatar: 'bg-raised text-secondary border border-dashed border-field-border' },
    por_validar: { ponto: 'bg-warning', texto: 'text-warning', avatar: 'bg-warning-bg text-warning' },
    chegou: { ponto: 'bg-success', texto: 'text-success', avatar: 'bg-success-bg text-success' },
    saiu: { ponto: 'bg-info', texto: 'text-info', avatar: 'bg-info-bg text-info' },
  };

  const textoEstado = (item: Linha): string => {
    const entrada = item.linhaHoje?.entrada ? horaLisboaDe(item.linhaHoje.entrada) : null;
    const saida = item.linhaHoje?.saida ? horaLisboaDe(item.linhaHoje.saida) : null;
    switch (item.estado) {
      case 'por_validar': return entrada ? `Por validar · entrou às ${entrada}` : 'Por validar';
      case 'chegou': return retro
        ? `Veio · sem saída${entrada ? ` · entrou às ${entrada}` : ''}`
        : `Na sala${entrada ? ` · entrou às ${entrada}` : ''}`;
      case 'saiu': return `${retro ? 'Veio' : 'Saiu'}${entrada && saida ? ` · ${entrada} – ${saida}` : ''}`;
      default: return retro ? 'Faltou' : 'Esperado hoje';
    }
  };

  return (
    <div className="space-y-4">
      <section className="bg-surface border border-border rounded-[10px]" aria-labelledby="lista-dia-titulo">
        <div className="p-4 md:p-6 space-y-4 border-b border-divider">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 id="lista-dia-titulo" className="font-serif font-semibold text-[21px] leading-tight text-primary">Lista do dia</h2>
              <p className="text-sm text-secondary tabular-nums" data-testid="lista-dia-resumo">
                {retro ? (
                  <>
                    <span>{contagens.esperados} faltaram</span>
                    <span aria-hidden="true"> · </span>
                    <span>{contagens.naSala + contagens.saiu} vieram</span>
                  </>
                ) : (
                  <>
                    <span>{totalHoje} esperados hoje</span>
                    <span aria-hidden="true"> · </span>
                    <span>{contagens.naSala} na sala</span>
                    <span aria-hidden="true"> · </span>
                    <span>{contagens.esperados} por chegar</span>
                    <span aria-hidden="true"> · </span>
                    <span>{contagens.saiu} já saíram</span>
                  </>
                )}
              </p>
            </div>
            <p className="text-sm text-secondary" data-testid="lista-dia-data">{dataExtensa}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex max-w-full items-center gap-2 min-h-11 px-3 rounded-lg border border-field-border bg-surface text-sm text-secondary">
              <CalendarDays size={16} aria-hidden="true" />
              <span>Dia</span>
              <CampoData
                data-testid="lista-dia-seletor"
                value={dia}
                min={limites.min}
                max={limites.max}
                onChange={(e) => escolherDia(e.target.value)}
                className="bg-transparent text-primary font-medium text-sm w-36 min-w-0"
              />
            </label>
            {retro && (
              <button
                type="button"
                data-testid="lista-dia-voltar-hoje"
                onClick={() => escolherDia(hoje)}
                className="min-h-11 px-4 rounded-lg bg-accent text-on-accent text-sm font-medium"
              >
                Voltar a hoje
              </button>
            )}
            <button
              type="button"
              onClick={() => setMostrarForaLista((v) => !v)}
              className="min-h-11 flex items-center gap-1.5 px-4 bg-accent-soft text-accent rounded-lg text-sm font-medium shrink-0"
            >
              <Plus size={16} aria-hidden="true" /> Aluno fora da lista
            </button>
          </div>

          {retro && (
            <div data-testid="faixa-retro" role="status" className="rounded-[10px] border border-warning bg-warning-bg p-4 space-y-3">
              <div className="flex items-start gap-3">
                <AlertTriangle size={18} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-warning">
                    A marcar presenças de {dataExtensa} — não é hoje
                  </p>
                  <p className="text-sm text-secondary leading-snug mt-1">
                    Toca em quem veio. Quem fica por marcar conta como falta. A marcação fica registada como feita
                    depois do dia, com o teu nome e a hora de agora.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-sm text-secondary">
                  Hora assumida de entrada
                  <input type="time" data-testid="retro-hora-entrada" value={horaEntrada} onChange={(e) => setHoraEntrada(e.target.value)}
                    className="block mt-1 min-h-11 bg-surface border border-field-border px-3 rounded-lg font-medium text-sm text-primary" />
                </label>
                <label className="text-sm text-secondary">
                  Hora assumida de saída
                  <input type="time" data-testid="retro-hora-saida" value={horaSaida} onChange={(e) => setHoraSaida(e.target.value)}
                    className="block mt-1 min-h-11 bg-surface border border-field-border px-3 rounded-lg font-medium text-sm text-primary" />
                </label>
              </div>
            </div>
          )}

          {!retro && (
            <div className="flex items-start gap-3 min-w-0">
              <button
                type="button"
                role="switch"
                aria-checked={whatsappAoTocar}
                aria-label="Abrir o WhatsApp ao tocar"
                onClick={alternarWhatsappAoTocar}
                className="shrink-0 min-h-11 min-w-11 flex items-center justify-center"
              >
                <span className={`relative inline-flex items-center w-11 h-6 rounded-full transition-colors ${whatsappAoTocar ? 'bg-accent' : 'bg-field-border'}`}>
                  <span className={`inline-block w-5 h-5 bg-surface rounded-full transform transition-transform ${whatsappAoTocar ? 'translate-x-5' : 'translate-x-0.5'}`} />
                </span>
              </button>
              <div className="min-w-0 max-w-md pt-2">
                <p className="text-sm font-medium text-primary">Abrir o WhatsApp ao tocar</p>
                <p className="text-sm text-secondary leading-snug mt-0.5">
                  Ao marcar a chegada ou a saída, abre a mensagem pronta para o encarregado. Tu só carregas em enviar.
                </p>
              </div>
            </div>
          )}
        </div>

        {mostrarForaLista && (
          <div className="p-6 space-y-3 border-b border-divider bg-page">
            <div className="relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-secondary" size={18} aria-hidden="true" />
              <input
                autoFocus
                aria-label="Procurar aluno"
                placeholder="Procurar aluno..."
                value={pesquisaForaLista}
                onChange={(e) => setPesquisaForaLista(e.target.value)}
                className="w-full bg-surface border border-field-border min-h-11 p-3 pl-11 rounded-lg text-sm"
              />
            </div>
            <ul className="max-h-56 overflow-y-auto divide-y divide-divider bg-surface border border-border rounded-[10px]">
              {alunosForaLista.map((aluno) => (
                <li key={aluno.id} className="flex items-center gap-3 px-4 py-2.5">
                  <p className="font-semibold text-[15px] flex-1 min-w-0 break-words">{aluno.nome}</p>
                  <button
                    disabled={processando.has(aluno.id)}
                    onClick={() => handleAdicionarForaLista(aluno)}
                    className="min-h-11 px-4 rounded-lg bg-accent-soft text-accent text-sm font-medium disabled:opacity-40"
                  >
                    {processando.has(aluno.id) ? <Loader2 className="animate-spin" size={14} /> : 'Adicionar'}
                  </button>
                </li>
              ))}
            </ul>
            {pesquisaForaLista.trim() && alunosForaLista.length === 0 && (
              <p className="text-sm text-secondary px-1">Nenhum aluno encontrado.</p>
            )}
          </div>
        )}

        {linhas.length === 0 ? (
          <p className="p-10 text-center text-sm text-secondary">
            {retro ? 'Sem alunos esperados nesse dia.' : 'Sem alunos esperados hoje.'}
          </p>
        ) : (
          <div className="divide-y divide-divider">
            {linhas.map((item) => {
              const cor = PONTO[item.estado];
              const aProcessar = processando.has(item.aluno.id);
              const temLinhaHoje = !!item.linhaHoje;
              return (
                <div key={item.aluno.id}>
                  <div
                    role="button"
                    tabIndex={aProcessar || isSubmitting ? -1 : 0}
                    aria-disabled={aProcessar || isSubmitting}
                    onClick={() => { if (!aProcessar && !isSubmitting) handleTocarLinha(item); }}
                    onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !aProcessar && !isSubmitting) { e.preventDefault(); handleTocarLinha(item); } }}
                    className={`min-h-[64px] px-4 md:px-6 py-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 text-left transition-colors duration-150 hover:bg-page cursor-pointer ${aProcessar || isSubmitting ? 'opacity-60 pointer-events-none' : ''}`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0 basis-60 grow">
                      <div className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-sm font-semibold ${cor.avatar}`}>
                        {aProcessar ? <Loader2 className="animate-spin" size={16} /> : item.aluno.nome.charAt(0)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-[15px] leading-snug break-words">{item.aluno.nome}</p>
                          {temLinhaHoje && item.foraDoHorario && (
                            <span className="bg-danger-bg text-danger text-xs px-2 py-0.5 rounded-md font-medium shrink-0">
                              Fora do horário{papel !== 'professor' ? ` · +${formatarMoeda(valorDiaForaHorario)}` : ''}
                            </span>
                          )}
                        </div>
                        <p className={`flex items-center gap-2 text-[13px] mt-0.5 ${cor.texto}`}>
                          <span aria-hidden="true" className={`inline-block w-[7px] h-[7px] rounded-full shrink-0 ${cor.ponto}`} />
                          <span className="tabular-nums">{textoEstado(item)}</span>
                        </p>
                        {temLinhaHoje && item.linhaHoje.retroativa && (
                          <p className="text-xs font-medium text-warning mt-0.5" data-testid="marca-retroativa">
                            Marcada depois do dia
                            {item.linhaHoje.marcada_por && marcadores[item.linhaHoje.marcada_por] ? ` por ${marcadores[item.linhaHoje.marcada_por]}` : ''}
                            {item.linhaHoje.marcada_em ? ` · ${new Date(item.linhaHoje.marcada_em).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap max-w-full">
                      {temLinhaHoje && retro && (
                        <>
                          {!item.linhaHoje.saida && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFechandoSessao({ presencaId: item.linhaHoje.id, nome: item.aluno.nome, entrada: item.linhaHoje.entrada });
                                setHoraFechar('');
                                setErroFechar(null);
                              }}
                              className="min-h-11 px-3 bg-warning-bg text-warning rounded-lg text-sm font-medium flex items-center gap-1.5"
                            >
                              <Clock size={14} aria-hidden="true" /> Fechar sessão
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => handleDesfazer(item, e)}
                            disabled={aProcessar}
                            className="min-h-11 px-3 rounded-lg border border-field-border bg-surface text-secondary text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Undo2 size={14} aria-hidden="true" /> Desfazer
                          </button>
                        </>
                      )}
                      {temLinhaHoje && !retro && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleWhatsApp(item.linhaHoje.id, item.aluno.telefone_encarregado, item.aluno.nome, 'entrada'); }}
                            disabled={isSubmitting}
                            className={`${item.linhaHoje.msg_in_enviada ? 'bg-accent text-on-accent' : 'bg-accent-soft text-accent'} min-h-11 px-3 rounded-lg text-sm font-medium flex items-center gap-1.5 disabled:opacity-50`}
                          >
                            <MessageCircle size={14} aria-hidden="true" /> {item.linhaHoje.msg_in_enviada ? '✓' : 'Avisar entrada'}
                          </button>
                          {item.estado === 'saiu' && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleWhatsApp(item.linhaHoje.id, item.aluno.telefone_encarregado, item.aluno.nome, 'saida'); }}
                            disabled={isSubmitting}
                            className={`${item.linhaHoje.msg_out_enviada ? 'bg-accent text-on-accent' : 'bg-info-bg text-info'} min-h-11 px-3 rounded-lg text-sm font-medium flex items-center gap-1.5 disabled:opacity-50`}
                          >
                            <MessageCircle size={14} aria-hidden="true" /> {item.linhaHoje.msg_out_enviada ? '✓' : 'Avisar saída'}
                          </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => handleDesfazer(item, e)}
                            disabled={aProcessar}
                            className="min-h-11 px-3 rounded-lg border border-field-border bg-surface text-secondary text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Undo2 size={14} aria-hidden="true" /> Desfazer
                          </button>
                        </>
                      )}
                      {!temLinhaHoje && !retro && (
                        <span className="min-h-11 px-3 rounded-lg bg-accent text-on-accent text-sm font-medium flex items-center">Marcar chegada</span>
                      )}
                    </div>
                  </div>

                  {item.antiga && (
                    <div className="mx-6 mb-3 flex items-center gap-3 bg-warning-bg border border-warning/30 rounded-[10px] px-4 py-2.5">
                      <AlertTriangle size={14} className="text-warning shrink-0" aria-hidden="true" />
                      <p className="text-sm font-medium text-warning flex-1">
                        Ficou aberta desde {new Date(item.antiga.entrada).toLocaleDateString('pt-PT')}
                      </p>
                      <button
                        type="button"
                        onClick={(e) => abrirFecharSessao(item, e)}
                        className="shrink-0 min-h-11 px-3 bg-warning text-on-warning rounded-lg text-sm font-medium flex items-center gap-1.5"
                      >
                        <Clock size={14} aria-hidden="true" /> Fechar sessão
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {fechandoSessao && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-page/80">
          <div className="bg-surface border border-border w-full max-w-sm rounded-[10px] shadow-3xl p-6">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-semibold text-[15px]">Fechar sessão</h3>
              <button onClick={() => setFechandoSessao(null)}><X size={20} /></button>
            </div>
            <p className="text-sm text-secondary mb-1">{fechandoSessao.nome}</p>
            <p className="text-[13px] text-secondary font-normal mb-4">
              Entrada: {new Date(fechandoSessao.entrada).toLocaleString('pt-PT')}
            </p>
            <label className="text-[13px] font-normal text-secondary ml-1">Hora de saída</label>
            <input
              type="time"
              value={horaFechar}
              onChange={(e) => setHoraFechar(e.target.value)}
              className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] font-semibold text-primary mt-1 mb-3"
            />
            {erroFechar && <p className="text-danger text-xs font-semibold mb-3">{erroFechar}</p>}
            <button
              onClick={confirmarFecharSessao}
              disabled={aFecharSessao}
              className="w-full bg-warning hover:bg-warning-hover text-on-warning p-4 rounded-lg font-medium flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {aFecharSessao ? <Loader2 className="animate-spin" size={18} /> : <CheckCircle2 size={18} />}
              Confirmar
            </button>
          </div>
        </div>
      )}
      {dialogoConfirmar}
    </div>
  );
}
