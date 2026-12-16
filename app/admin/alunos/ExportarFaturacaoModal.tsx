'use client';

import { pl } from '@/lib/plural';
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { X, Receipt, Users, UserCheck, Loader2 } from 'lucide-react';
import { obterFeriasMes } from '@/lib/ferias';
import { calcularResumoExtrato } from '@/lib/extrato';
import EtiquetaEstado from './EtiquetaEstado';
import { valorMensalidadeDoMes } from '@/lib/ajusteMensalidade';

const NOMES_MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const CABECALHOS = [
  'Nome do Aluno',
  'NIF Encarregado',
  'Morada Encarregado',
  'Email Encarregado',
  'Telefone Encarregado',
  'Mensalidade',
  'Extras',
  'Explicações',
  'Jóia de inscrição',
  'Férias',
  'Total',
  'Aviso',
  'Mês de Referência',
];

interface Props {
  alunos: any[];
  onClose: () => void;
}

type Modo = 'todos' | 'selecionar';

function normalizarNomeFicheiro(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

export default function ExportarFaturacaoModal({ alunos, onClose }: Props) {
  const [modo, setModo] = useState<Modo>('todos');
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [mes, setMes] = useState(new Date().getMonth() + 1);
  const [ano, setAno] = useState(new Date().getFullYear());
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // Inativos só entram se ainda tiverem mensalidade por pagar no mês escolhido
  // (os apagados já nem chegam a este modal).
  const [comPendente, setComPendente] = useState<Set<string>>(new Set());
  // Mensalidade de cada aluno NESSE mês (valor_esperado da linha, que pode ter
  // sido ajustado pela direção); sem linha, usa-se o valor da ficha.
  const [linhasDoMes, setLinhasDoMes] = useState<Record<string, number>>({});
  // Mês cujas linhas já chegaram — o Excel só se gera com as linhas do mês escolhido.
  const [mesCarregado, setMesCarregado] = useState('');
  useEffect(() => {
    let ativo = true;
    supabase.from('mensalidades').select('aluno_id, valor_esperado, pago').eq('ano', ano).eq('mes', mes).then(({ data }) => {
      if (!ativo) return;
      setComPendente(new Set((data || []).filter((l) => !l.pago).map((l) => l.aluno_id as string)));
      setLinhasDoMes(Object.fromEntries((data || []).map((l) => [l.aluno_id as string, Number(l.valor_esperado) || 0])));
      setMesCarregado(`${ano}-${mes}`);
    });
    return () => { ativo = false; };
  }, [ano, mes]);

  const alunosOrdenados = useMemo(
    () => alunos.filter((a) => a.ativo !== false || comPendente.has(a.id)).sort((a, b) => (a.nome || '').localeCompare(b.nome || '')),
    [alunos, comPendente]
  );

  const toggleSelecionado = (id: string) => {
    setSelecionados((prev) => {
      const novo = new Set(prev);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
  };

  const selecionarTodos = () => setSelecionados(new Set(alunosOrdenados.map((a) => a.id)));
  const limparSelecao = () => setSelecionados(new Set());

  const alunosAlvo = modo === 'todos' ? alunosOrdenados : alunosOrdenados.filter((a) => selecionados.has(a.id));

  const podeGerar = alunosAlvo.length > 0 && !gerando && mesCarregado === `${ano}-${mes}`;

  const handleGerarExcel = async () => {
    if (alunosAlvo.length === 0) return;
    setGerando(true);
    setErro(null);

    try {
      const primeiroDia = `${ano}-${String(mes).padStart(2, '0')}-01`;
      const ultimoDiaNum = new Date(ano, mes, 0).getDate();
      const ultimoDia = `${ano}-${String(mes).padStart(2, '0')}-${String(ultimoDiaNum).padStart(2, '0')}`;

      const idsAlvo = alunosAlvo.map((a) => a.id);

      const [{ data: consumos, error: consumosError }, { data: explicacoes, error: explicacoesError }, { data: joiasMes, error: joiasError }] = await Promise.all([
        supabase
          .from('consumos_diarios')
          .select('aluno_id, preco_aplicado')
          .in('aluno_id', idsAlvo)
          .gte('data_consumo', primeiroDia)
          .lte('data_consumo', ultimoDia),
        // Mesmo filtro do extrato individual (explicações.dado = true, dentro
        // do mês) — nunca 0€ em silêncio: valor_cobrado_familia nulo conta
        // para o aviso, não para o total.
        supabase
          .from('explicacoes_alunos')
          .select('aluno_id, valor_cobrado_familia, explicacoes!inner(data, dado)')
          .in('aluno_id', idsAlvo)
          .eq('explicacoes.dado', true)
          .gte('explicacoes.data', primeiroDia)
          .lte('explicacoes.data', ultimoDia),
        // Jóia de inscrição do mês (soma por aluno).
        supabase.from('joias').select('aluno_id, valor').in('aluno_id', idsAlvo).eq('ano', ano).eq('mes', mes),
      ]);
      if (joiasError) throw joiasError;
      // Férias do mês por aluno (ferias_mes_centro); falhar é erro visível, nunca 0 € em silêncio.
      const feriasPorAluno = await obterFeriasMes(ano, mes);

      if (consumosError) throw consumosError;
      if (explicacoesError) throw explicacoesError;

      const extrasPorAluno: Record<string, { preco_aplicado: number | string | null }[]> = {};
      consumos?.forEach((c) => {
        (extrasPorAluno[c.aluno_id] ??= []).push({ preco_aplicado: c.preco_aplicado });
      });

      const explicacoesPorAluno: Record<string, { valor_cobrado_familia: number | string | null }[]> = {};
      explicacoes?.forEach((e) => {
        (explicacoesPorAluno[e.aluno_id] ??= []).push({ valor_cobrado_familia: e.valor_cobrado_familia });
      });

      const joiaPorAluno: Record<string, number> = {};
      joiasMes?.forEach((j) => { joiaPorAluno[j.aluno_id] = (joiaPorAluno[j.aluno_id] || 0) + (Number(j.valor) || 0); });

      const mesReferencia = `${NOMES_MESES[mes - 1]} ${ano}`;

      const { default: ExcelJS } = await import('exceljs');

      const linhas = alunosAlvo.map((a) => {
        const resumo = calcularResumoExtrato(
          valorMensalidadeDoMes(a.id in linhasDoMes ? { valor_esperado: linhasDoMes[a.id] } : null, a.mensalidade_base), extrasPorAluno[a.id] || [], explicacoesPorAluno[a.id] || [], joiaPorAluno[a.id] || 0, feriasPorAluno[a.id]?.valor ?? 0);
        const avisoPreco = resumo.explicacoesSemPreco > 0
          ? `${resumo.explicacoesSemPreco} ${pl(resumo.explicacoesSemPreco, 'sessão sem preço', 'sessões sem preço')}`
          : '';
        const aviso = [a.ativo === false ? 'Inativo' : '', avisoPreco].filter(Boolean).join(' · ');
        return [
          a.nome || '',
          a.nif_encarregado || '',
          a.morada_encarregado || '',
          a.email_encarregado || '',
          a.telefone_encarregado || '',
          resumo.mensalidadeFixa,
          resumo.totalExtras,
          resumo.totalExplicacoes,
          resumo.totalJoia,
          resumo.totalFerias,
          resumo.totalGeral,
          aviso,
          mesReferencia,
        ];
      });

      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Faturação');

      sheet.addRow(CABECALHOS);
      linhas.forEach((linha) => sheet.addRow(linha));

      sheet.getRow(1).eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
      });

      for (let i = 2; i <= linhas.length + 1; i++) {
        const row = sheet.getRow(i);
        if (i % 2 === 0) {
          row.eachCell({ includeEmpty: true }, (cell) => {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
          });
        }
        row.getCell(6).numFmt = '0.00'; // Mensalidade
        row.getCell(7).numFmt = '0.00'; // Extras
        row.getCell(8).numFmt = '0.00'; // Explicações
        row.getCell(9).numFmt = '0.00'; // Jóia de inscrição
        row.getCell(10).numFmt = '0.00'; // Férias
        row.getCell(11).numFmt = '0.00'; // Total
        row.getCell(11).font = { bold: true };
      }

      sheet.columns.forEach((coluna, i) => {
        const valores = [CABECALHOS[i], ...linhas.map((linha) => String(linha[i] ?? ''))];
        coluna.width = Math.max(...valores.map((v) => v.length)) + 2;
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `faturacao_${normalizarNomeFicheiro(NOMES_MESES[mes - 1])}_${ano}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);

      onClose();
    } catch (err: any) {
      setErro('Erro ao gerar o Excel: ' + err.message);
    } finally {
      setGerando(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-primary/40 z-[100] flex items-center justify-center p-4">
      <div className="bg-surface border border-border rounded-[10px] shadow-[0_8px_24px_rgba(36,31,24,0.12)] w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <div className="flex items-center gap-3">
            <Receipt className="text-accent" size={22} />
            <h2 className="text-primary font-serif font-semibold text-[21px]">Exportar faturação</h2>
          </div>
          <button onClick={onClose} className="text-secondary hover:text-primary transition-colors">
            <X size={22} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {erro && (
            <div className="bg-danger-bg border border-danger/30 p-4 rounded-[10px] text-danger text-sm font-semibold">
              {erro}
            </div>
          )}

          <div>
            <p className="text-[13px] font-normal text-secondary mb-3">Alunos a incluir</p>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => setModo('todos')}
                className={`p-4 rounded-lg border flex items-center gap-3 transition-colors duration-150 ${modo === 'todos' ? 'bg-accent-soft border-accent text-primary' : 'bg-surface border-field-border text-secondary'}`}
              >
                <Users size={20} />
                <div className="text-left">
                  <p className="font-semibold text-sm">Todos os alunos</p>
                  <p className="text-[13px] font-normal text-secondary">{alunosOrdenados.length} no total</p>
                </div>
              </button>
              <button
                onClick={() => setModo('selecionar')}
                className={`p-4 rounded-lg border flex items-center gap-3 transition-colors duration-150 ${modo === 'selecionar' ? 'bg-accent-soft border-accent text-primary' : 'bg-surface border-field-border text-secondary'}`}
              >
                <UserCheck size={20} />
                <div className="text-left">
                  <p className="font-semibold text-sm">Selecionar alunos</p>
                  <p className="text-[13px] font-normal text-secondary">{selecionados.size} {pl(selecionados.size, 'selecionado', 'selecionados')}</p>
                </div>
              </button>
            </div>
          </div>

          {modo === 'selecionar' && (
            <div>
              <div className="flex justify-between items-center mb-2">
                <p className="text-[13px] font-normal text-secondary">Lista de alunos</p>
                <div className="flex gap-3">
                  <button onClick={selecionarTodos} className="text-sm font-medium text-accent hover:text-accent">Selecionar todos</button>
                  <button onClick={limparSelecao} className="text-sm font-medium text-secondary hover:text-primary">Limpar</button>
                </div>
              </div>
              <div className="bg-page border border-border rounded-[10px] max-h-56 overflow-y-auto p-2 space-y-1">
                {alunosOrdenados.map((a) => (
                  <label key={a.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-surface cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selecionados.has(a.id)}
                      onChange={() => toggleSelecionado(a.id)}
                      className="accent-accent"
                    />
                    <span className="text-sm text-secondary flex items-center gap-2">{a.nome} <EtiquetaEstado aluno={a} /></span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div>
            <p className="text-[13px] font-normal text-secondary mb-3">Mês de referência</p>
            <div className="grid grid-cols-2 gap-3">
              <select
                value={mes}
                onChange={(e) => setMes(parseInt(e.target.value))}
                className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent transition-colors duration-150 text-primary appearance-none cursor-pointer"
              >
                {NOMES_MESES.map((nome, i) => (
                  <option key={i + 1} value={i + 1}>{nome}</option>
                ))}
              </select>
              <input
                type="number"
                value={ano}
                onChange={(e) => setAno(parseInt(e.target.value) || ano)}
                className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent transition-colors duration-150 text-primary"
              />
            </div>
          </div>
        </div>

        <div className="p-6 border-t border-border flex justify-end gap-3">
          <button onClick={onClose} className="px-6 py-3 rounded-lg font-medium text-secondary hover:text-primary transition-colors">
            Cancelar
          </button>
          <button
            onClick={handleGerarExcel}
            disabled={!podeGerar}
            className="bg-accent hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed text-on-accent px-6 py-3 rounded-lg font-medium flex items-center gap-2 transition-colors duration-150"
          >
            {gerando ? <Loader2 className="animate-spin" size={18} /> : <Receipt size={18} />}
            {gerando ? 'A GERAR...' : 'GERAR EXCEL'}
          </button>
        </div>
      </div>
    </div>
  );
}
