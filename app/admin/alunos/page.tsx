'use client';

import { pl } from '@/lib/plural';
import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { UserPlus, Search, FileBarChart, ClipboardList, ShieldAlert, Loader2, ChevronDown, MoreHorizontal, FileText, FileSpreadsheet, UploadCloud, Receipt, KeyRound, Link2 } from 'lucide-react';
import { CABECALHOS, LINHA_EXEMPLO } from './importAlunosConfig';
import GerarCodigosModal from './GerarCodigosModal';
import { AvatarAluno, useAvataresAssinados } from '@/lib/useAvataresAssinados';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { estadoDoAluno, type RespostaEstado } from '@/lib/estadoAluno';
import EtiquetaEstado from './EtiquetaEstado';
import EstadoAlunoModal from './EstadoAlunoModal';
import PedirFichaModal from './PedirFichaModal';
import MenuAcoes, { type ItemMenu } from './MenuAcoes';

// Carregadas só quando o modal respetivo abre — cada uma arrasta consigo
// xlsx ou exceljs, que só fazem sentido no momento de importar/exportar.
const ImportarAlunosModal = dynamic(() => import('./ImportarAlunosModal'), { ssr: false });
const ExportarFaturacaoModal = dynamic(() => import('./ExportarFaturacaoModal'), { ssr: false });


export default function ListaAlunos() {
  const { toast, showError, showSuccess } = useStatusToast();
  const [alunosTodos, setAlunos] = useState<any[]>([]);
  // Estado: Ativos por defeito. "Apagados" só existe para a direção.
  const [filtroEstado, setFiltroEstado] = useState<'ativos' | 'inativos' | 'todos' | 'apagados'>('ativos');
  const [pedirFicha, setPedirFicha] = useState<{ id: string; nome: string } | null>(null);
  const [acaoApagado, setAcaoApagado] = useState<{ aluno: { id: string; nome: string }; acao: 'recuperar' | 'limpar' } | null>(null);
  const [busca, setBusca] = useState('');
  const [filtroAno, setFiltroAno] = useState('');
  const [filtroModalidade, setFiltroModalidade] = useState<'todos' | 'sala_estudo' | 'so_explicacoes' | 'ambos'>('todos');
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [loading, setLoading] = useState(true);
  const [ficheiroImportacao, setFicheiroImportacao] = useState<File | null>(null);
  const inputImportacaoRef = useRef<HTMLInputElement>(null);
  const [mostrarExportarFaturacao, setMostrarExportarFaturacao] = useState(false);
  const [mostrarGerarCodigos, setMostrarGerarCodigos] = useState(false);
  // Estado dos códigos dos encarregados (só a direção): alimenta a faixa «sem código».
  const [estadoCodigos, setEstadoCodigos] = useState<{ aluno_id: string; tem_codigo: boolean }[]>([]);
  const [role, setRole] = useState<string | null>(null);
  const [avisoFaturacao, setAvisoFaturacao] = useState<string | null>(null);

  useEffect(() => {
    fetchAlunos();
    supabase.auth.getUser().then(({ data: { user } }) => setRole(user?.app_metadata?.role?.toLowerCase() ?? null));
  }, []);

  const carregarEstadoCodigos = async () => {
    const { data, error } = await supabase.rpc('estado_codigos_encarregados');
    // Sem a faixa se falhar: a janela «Gerar códigos» continua a mostrar o erro por si.
    setEstadoCodigos(error ? [] : (data || []));
  };
  useEffect(() => {
    if (role === 'admin') carregarEstadoCodigos();
  }, [role]);

  const fetchAlunos = async () => {
    setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const currentRole = user?.app_metadata?.role?.toLowerCase() ?? null;

      const hoje = new Date();
      const diaDaSemana = hoje.getDay() === 0 ? 6 : hoje.getDay() - 1;
      const inicioSemana = new Date(hoje);
      inicioSemana.setDate(hoje.getDate() - diaDaSemana);
      inicioSemana.setHours(0, 0, 0, 0);

      const fimSemana = new Date(inicioSemana);
      fimSemana.setDate(inicioSemana.getDate() + 6);
      fimSemana.setHours(23, 59, 59, 999);

      // Só a direção vê os apagados; para os outros nem se pedem.
      let consultaAlunos = supabase
        .from('alunos')
        .select('id, nome, avatar_url, ano_escolar, saida_autorizada, sala_estudo, faz_explicacoes, limite_semanal, email_encarregado, telefone_encarregado, ativo, inativo_desde, apagado_em')
        .order('nome', { ascending: true });
      if (currentRole !== 'admin') consultaAlunos = consultaAlunos.is('apagado_em', null);
      const { data: dataAlunos, error: errAlunos } = await consultaAlunos;

      const { data: dataPresencas, error: errPresencas } = await supabase
        .from('diario_bordo')
        .select('aluno_id')
        .gte('entrada', inicioSemana.toISOString())
        .lte('entrada', fimSemana.toISOString())
        .neq('status', 'falta');

      // Mensalidade, NIF e morada do encarregado vivem em alunos_faturacao
      // (só admin/secretaria, por RLS) — nunca pedidos para o professor, que
      // nem vê estes campos na UI desta lista. Sem .in(aluno_id) — a RLS já
      // limita à mesma centro_id da sessão, e com muitos alunos o URL do
      // pedido ficava demasiado longo.
      const faturacaoPorAluno: Record<string, { mensalidade_base: number; nif_encarregado: string | null; morada_encarregado: string | null }> = {};
      setAvisoFaturacao(null);
      if (currentRole !== 'professor') {
        const { data: dataFaturacao, error: errFaturacao } = await supabase
          .from('alunos_faturacao')
          .select('aluno_id, mensalidade_base, nif_encarregado, morada_encarregado');
        if (errFaturacao) {
          setAvisoFaturacao('Não foi possível carregar a mensalidade, o NIF e a morada dos encarregados. Os valores podem estar incompletos — tenta recarregar a página.');
        }
        (dataFaturacao || []).forEach((f) => {
          faturacaoPorAluno[f.aluno_id] = {
            mensalidade_base: Number(f.mensalidade_base) || 0,
            nif_encarregado: f.nif_encarregado,
            morada_encarregado: f.morada_encarregado,
          };
        });
      }

      if (dataAlunos && dataPresencas) {
        const alunosProcessados = dataAlunos.map(aluno => {
          const contagem = dataPresencas.filter(p => p.aluno_id === aluno.id).length;
          return {
            ...aluno,
            ...(currentRole !== 'professor' ? {
              mensalidade_base: faturacaoPorAluno[aluno.id]?.mensalidade_base ?? 0,
              nif_encarregado: faturacaoPorAluno[aluno.id]?.nif_encarregado ?? null,
              morada_encarregado: faturacaoPorAluno[aluno.id]?.morada_encarregado ?? null,
            } : {}),
            consumo_semanal: contagem
          };
        });

        const alunosOrdenados = alunosProcessados.sort((a, b) => {
          const alertaA = (a.consumo_semanal >= a.limite_semanal && a.limite_semanal !== 99) ? 1 : 0;
          const alertaB = (b.consumo_semanal >= b.limite_semanal && b.limite_semanal !== 99) ? 1 : 0;
          
          if (alertaA !== alertaB) return alertaB - alertaA; 
          return a.nome.localeCompare(b.nome); 
        });

        setAlunos(alunosOrdenados);
      } else if (dataAlunos) {
        setAlunos(dataAlunos.map((aluno) => ({
          ...aluno,
          ...(currentRole !== 'professor' ? {
            mensalidade_base: faturacaoPorAluno[aluno.id]?.mensalidade_base ?? 0,
            nif_encarregado: faturacaoPorAluno[aluno.id]?.nif_encarregado ?? null,
            morada_encarregado: faturacaoPorAluno[aluno.id]?.morada_encarregado ?? null,
          } : {}),
        })));
      }
    } catch (error) {
      console.error('Erro ao processar prioridades:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadTemplate = async () => {
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Alunos');

    sheet.addRow([...CABECALHOS]);
    sheet.addRow(LINHA_EXEMPLO);

    sheet.views = [{ state: 'frozen', ySplit: 1 }];

    sheet.getRow(1).eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
    });

    sheet.getRow(2).eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F0F0' } };
    });

    sheet.columns.forEach((coluna, i) => {
      const cabecalho = CABECALHOS[i]?.length ?? 0;
      const exemplo = String(LINHA_EXEMPLO[i] ?? '').length;
      coluna.width = Math.max(18, cabecalho + 2, exemplo + 2);
    });

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'template_importacao_alunos.xlsx';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleFileSelecionado = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) setFicheiroImportacao(file);
    e.target.value = '';
  };

  // sala_estudo vem com default true e faz_explicacoes com default false na
  // BD — ?? aqui é só para o instante entre o primeiro render e o fetch
  // devolver, nunca deve refletir um valor real em falta.
  const modalidadeDoAluno = (a: any): 'sala_estudo' | 'so_explicacoes' | 'ambos' => {
    const salaEstudo = a.sala_estudo ?? true;
    const explicacoes = a.faz_explicacoes ?? false;
    if (salaEstudo && explicacoes) return 'ambos';
    if (explicacoes) return 'so_explicacoes';
    return 'sala_estudo';
  };

  // Apagados nunca entram nas listas normais (nem nos modais); só a direção
  // os vê, na vista "Apagados".
  const alunos = alunosTodos.filter((a) => !a.apagado_em);
  const apagados = alunosTodos.filter((a) => a.apagado_em);
  const totalAtivos = alunos.filter((a) => a.ativo !== false).length;
  const idsAtivos = new Set(alunos.filter((a) => a.ativo !== false).map((a) => a.id));
  const nSemCodigo = estadoCodigos.filter((e) => !e.tem_codigo && idsAtivos.has(e.aluno_id)).length;

  const contagemModalidade = alunos.reduce(
    (acc, a) => {
      acc[modalidadeDoAluno(a)]++;
      return acc;
    },
    { sala_estudo: 0, so_explicacoes: 0, ambos: 0 } as Record<'sala_estudo' | 'so_explicacoes' | 'ambos', number>
  );

  const baseLista = filtroEstado === 'apagados' ? apagados : alunos.filter((a) => (
    filtroEstado === 'todos' || (filtroEstado === 'ativos' ? a.ativo !== false : a.ativo === false)
  ));
  const alunosFiltrados = baseLista.filter(a => {
    const matchesNome = a.nome?.toLowerCase().includes(busca.toLowerCase());
    const matchesAno = filtroAno === '' || String(a.ano_escolar) === filtroAno;
    const matchesModalidade = filtroModalidade === 'todos' || modalidadeDoAluno(a) === filtroModalidade;
    return matchesNome && matchesAno && matchesModalidade;
  });

  const avatares = useAvataresAssinados(alunos.map((a) => a.avatar_url));

  if (loading) return <div className="min-h-screen bg-page flex items-center justify-center"><Loader2 className="animate-spin text-accent" /></div>;

  const itensImportarExportar: ItemMenu[] = [
    { chave: 'template', rotulo: 'Template', icone: <FileSpreadsheet size={16} aria-hidden="true" className="text-secondary" />, onClick: handleDownloadTemplate },
    { chave: 'importar', rotulo: 'Importar Excel', icone: <UploadCloud size={16} aria-hidden="true" className="text-secondary" />, onClick: () => inputImportacaoRef.current?.click() },
    { chave: 'exportar', rotulo: 'Exportar faturação', icone: <Receipt size={16} aria-hidden="true" className="text-secondary" />, onClick: () => setMostrarExportarFaturacao(true) },
  ];

  // Menu «…» do cabeçalho (todos os tamanhos): «Importar e exportar».
  // «Códigos dos encarregados» é a última opção (só direção): mantém a janela acessível com 0 alunos sem código.
  const itensMaisAcoes: ItemMenu[] = [
    ...(role !== 'professor' ? itensImportarExportar : []),
    ...(role === 'admin'
      ? [{ chave: 'codigos', rotulo: 'Códigos dos encarregados', icone: <KeyRound size={16} aria-hidden="true" className="text-secondary" />, onClick: () => setMostrarGerarCodigos(true) } as ItemMenu]
      : []),
  ];
  const filtrosAtivos = (filtroAno !== '' ? 1 : 0) + (filtroEstado !== 'ativos' ? 1 : 0) + (filtroModalidade !== 'todos' ? 1 : 0);

  const itensDoAluno = (aluno: any): ItemMenu[] => {
    const itens: ItemMenu[] = [
      { chave: 'notas', rotulo: 'Notas', icone: <ClipboardList size={16} aria-hidden="true" className="text-secondary" />, href: `/admin/alunos/ficha?id=${aluno.id}` },
    ];
    // Extrato (mensalidade e preços): nunca para o professor.
    if (role !== 'professor') {
      itens.push({ chave: 'extrato', rotulo: 'Extrato detalhado por dia', icone: <FileText size={16} aria-hidden="true" className="text-secondary" />, href: `/admin/alunos/extrato?id=${aluno.id}` });
    }
    itens.push({ chave: 'relatorio', rotulo: 'Relatório de performance', icone: <FileBarChart size={16} aria-hidden="true" className="text-secondary" />, href: `/admin/relatorio?id=${aluno.id}` });
    if ((role === 'admin' || role === 'secretaria') && !aluno.apagado_em) {
      itens.push({ chave: 'pedir-ficha', rotulo: 'Pedir aos pais para completar a ficha', icone: <Link2 size={16} aria-hidden="true" className="text-secondary" />, onClick: () => setPedirFicha({ id: aluno.id, nome: aluno.nome }), testId: 'pedir-ficha' });
    }
    return itens;
  };

  const classeCampo = 'w-full min-h-11 bg-surface border border-field-border px-3 rounded-lg text-[15px] text-primary placeholder:text-secondary';
  const classeRotulo = 'block text-sm font-medium text-secondary mb-1.5';

  return (
    <div className="min-h-screen bg-page p-4 md:p-10 text-primary font-sans">

      <header className="mb-8 flex flex-wrap justify-between items-end gap-x-6 gap-y-4">
        <div className="shrink-0 whitespace-nowrap">
          <h1 className="font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Alunos</h1>
          <p className="text-secondary text-sm mt-1.5">{totalAtivos} {pl(totalAtivos, 'matrícula ativa', 'matrículas ativas')}</p>
        </div>

        {role !== 'professor' && (
          <input
            ref={inputImportacaoRef}
            type="file"
            accept=".xlsx,.xls"
            onChange={handleFileSelecionado}
            className="hidden"
            aria-label="Ficheiro Excel para importar alunos"
          />
        )}

        <div className="flex items-center gap-2 shrink-0">
          <Link href="/admin/alunos/novo" className="min-h-11 justify-center bg-accent hover:bg-accent-hover text-on-accent px-5 rounded-lg text-sm font-semibold flex items-center gap-2 whitespace-nowrap transition-colors duration-150">
            <UserPlus size={16} aria-hidden="true" /> Nova matrícula
          </Link>
          {itensMaisAcoes.length > 0 && (
            <MenuAcoes
              ariaLabel="Importar e exportar"
              botao={<MoreHorizontal size={18} aria-hidden="true" />}
              classeBotao="min-h-11 min-w-11 rounded-lg border border-field-border bg-surface text-secondary flex items-center justify-center hover:bg-raised transition-colors duration-150"
              itens={itensMaisAcoes}
            />
          )}
        </div>
      </header>

      {avisoFaturacao && (
        <div className="bg-danger-bg border border-danger/30 p-4 rounded-[10px] flex items-start gap-3 text-danger mb-8">
          <ShieldAlert size={20} className="shrink-0" aria-hidden="true" />
          <p className="text-sm font-semibold">{avisoFaturacao}</p>
        </div>
      )}

      {ficheiroImportacao && (
        <ImportarAlunosModal
          file={ficheiroImportacao}
          onClose={() => setFicheiroImportacao(null)}
          onImported={fetchAlunos}
        />
      )}

      {mostrarExportarFaturacao && (
        <ExportarFaturacaoModal
          alunos={alunos}
          onClose={() => setMostrarExportarFaturacao(false)}
        />
      )}

      {mostrarGerarCodigos && (
        <GerarCodigosModal
          alunos={alunos}
          onClose={() => { setMostrarGerarCodigos(false); carregarEstadoCodigos(); }}
        />
      )}

      <div className="flex flex-wrap items-end gap-x-4 gap-y-4 mb-6">
        <div className="w-full md:w-auto md:flex-[1_1_14rem] md:min-w-[14rem]">
          <label htmlFor="filtro-pesquisar" className={classeRotulo}>Pesquisar</label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary" size={18} aria-hidden="true" />
            <input
              id="filtro-pesquisar"
              type="text"
              placeholder="Nome do aluno"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              className={`${classeCampo} pl-10`}
            />
          </div>
        </div>

        <div className="w-full md:hidden">
          <button
            type="button"
            onClick={() => setFiltrosAbertos((v) => !v)}
            aria-expanded={filtrosAbertos}
            aria-controls="filtros-extra"
            className="w-full min-h-11 px-4 rounded-lg border border-field-border bg-surface text-primary text-[15px] font-medium flex items-center justify-between gap-2 hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <span>Filtros{filtrosAtivos > 0 ? ` (${filtrosAtivos})` : ''}</span>
            <ChevronDown size={16} aria-hidden="true" className={filtrosAbertos ? 'rotate-180' : ''} />
          </button>
        </div>

        <div id="filtros-extra" className={`w-full md:w-auto flex flex-wrap gap-x-4 gap-y-4 ${filtrosAbertos ? '' : 'max-md:hidden'}`}>
          <div className="w-[calc(50%-0.5rem)] md:w-[9.5rem]">
          <label htmlFor="filtro-ano" className={classeRotulo}>Ano</label>
          <select id="filtro-ano" value={filtroAno} onChange={(e) => setFiltroAno(e.target.value)} className={`${classeCampo} cursor-pointer`}>
            <option value="">Todos os anos</option>
            {[...Array(12)].map((_, i) => (
              <option key={i + 1} value={i + 1}>{i + 1}.º ano</option>
            ))}
          </select>
        </div>

          <div className="w-[calc(50%-0.5rem)] md:w-36">
          <label htmlFor="filtro-estado" className={classeRotulo}>Estado</label>
          <select
            id="filtro-estado"
            value={filtroEstado}
            onChange={(e) => setFiltroEstado(e.target.value as typeof filtroEstado)}
            className={`${classeCampo} cursor-pointer`}
          >
            <option value="ativos">Ativos ({totalAtivos})</option>
            <option value="inativos">Inativos ({alunos.length - totalAtivos})</option>
            <option value="todos">Todos os estados ({alunos.length})</option>
            {role === 'admin' && <option value="apagados">Apagados ({apagados.length})</option>}
          </select>
        </div>

          <div className="w-full md:w-40">
          <label htmlFor="filtro-servico" className={classeRotulo}>Serviço</label>
          <select
            id="filtro-servico"
            value={filtroModalidade}
            onChange={(e) => setFiltroModalidade(e.target.value as typeof filtroModalidade)}
            className={`${classeCampo} cursor-pointer`}
          >
            <option value="todos">Todos ({alunos.length})</option>
            <option value="sala_estudo">Sala de estudo ({contagemModalidade.sala_estudo})</option>
            <option value="so_explicacoes">Só explicações ({contagemModalidade.so_explicacoes})</option>
            <option value="ambos">Ambos ({contagemModalidade.ambos})</option>
          </select>
        </div>
        </div>
      </div>

      {role === 'admin' && nSemCodigo > 0 && (
        <div data-testid="faixa-sem-codigo" className="mb-6 bg-info-bg border border-info/20 rounded-[10px] px-4 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-info">
          <p className="flex items-center gap-2 text-sm font-medium">
            <KeyRound size={16} className="shrink-0" aria-hidden="true" />
            {nSemCodigo} {pl(nSemCodigo, 'aluno sem código dos encarregados', 'alunos sem código dos encarregados')}
          </p>
          <button
            type="button"
            onClick={() => setMostrarGerarCodigos(true)}
            className="min-h-11 px-4 rounded-lg bg-info text-on-info text-sm font-medium flex items-center gap-2 transition-colors duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-info"
          >
            Gerar códigos
          </button>
        </div>
      )}

      {alunosFiltrados.length === 0 ? (
        <div className="bg-surface border border-border rounded-[10px] text-center py-16 px-6">
          <p className="text-secondary text-sm">Nenhum aluno encontrado.</p>
        </div>
      ) : (
        <ul className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
          {alunosFiltrados.map((aluno) => {
            const servicos = [
              (aluno.sala_estudo ?? true) ? 'Sala de estudo' : null,
              aluno.faz_explicacoes ? (aluno.sala_estudo ?? true ? 'explicações' : 'Explicações') : null,
            ].filter(Boolean).join(' e ');
            return (
              <li
                key={aluno.id}
                data-testid="cartao-aluno"
                className={`${estadoDoAluno(aluno) === 'ativo' ? '' : 'opacity-75 '}px-4 min-[1100px]:px-6 py-3.5 flex flex-wrap min-[1100px]:flex-nowrap items-center gap-x-3 gap-y-2 min-[1100px]:gap-4`}
              >
                <div className="w-10 h-10 shrink-0 bg-raised rounded-full flex items-center justify-center text-sm font-semibold text-secondary overflow-hidden">
                  <AvatarAluno valor={aluno.avatar_url} nome={aluno.nome} urls={avatares.urls} className="w-full h-full object-cover" />
                </div>

                <div className="min-w-0 flex-1 min-[1100px]:grid min-[1100px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] min-[1100px]:items-center min-[1100px]:gap-x-6">
                  <div className="min-w-0">
                    <h3 className="text-primary font-semibold text-[15px] leading-snug break-words">{aluno.nome}</h3>
                    <div className="mt-0.5"><EtiquetaEstado aluno={aluno} comData /></div>
                  </div>
                  <div className="hidden min-[1100px]:flex min-w-0 flex-col items-start gap-1">
                    <p className="text-sm text-secondary">{aluno.ano_escolar}.º ano · {servicos}</p>
                    {aluno.saida_autorizada === true && (
                      <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-success-bg text-success">Sai sozinho</span>
                    )}
                    {aluno.saida_autorizada === false && (
                      <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-warning-bg text-warning">Sai só acompanhado</span>
                    )}
                    {(aluno.saida_autorizada === null || aluno.saida_autorizada === undefined) && (
                      <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-info-bg text-info">Saída por confirmar</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {aluno.apagado_em && role === 'admin' && (
                    <>
                      <button type="button" onClick={() => setAcaoApagado({ aluno: { id: aluno.id, nome: aluno.nome }, acao: 'recuperar' })} className="min-h-11 px-3 bg-surface text-secondary rounded-lg border border-field-border font-medium text-sm">Recuperar</button>
                      <button type="button" onClick={() => setAcaoApagado({ aluno: { id: aluno.id, nome: aluno.nome }, acao: 'limpar' })} className="min-h-11 px-3 bg-surface text-danger rounded-lg border border-danger/30 font-medium text-sm">Limpar dados</button>
                    </>
                  )}
                  <Link
                    href={aluno.apagado_em ? `/admin/alunos/ficha?id=${aluno.id}` : `/admin/alunos/editar?id=${aluno.id}`}
                    className="min-h-11 px-4 rounded-lg border border-field-border bg-surface text-primary text-sm font-medium flex items-center hover:bg-raised transition-colors duration-150"
                    aria-label={`Ficha de ${aluno.nome}`}
                  >
                    Ficha
                  </Link>
                  <MenuAcoes
                    ariaLabel={`Mais ações para ${aluno.nome}`}
                    botao={<MoreHorizontal size={18} aria-hidden="true" />}
                    classeBotao="min-h-11 min-w-11 rounded-lg border border-field-border bg-surface text-secondary flex items-center justify-center hover:bg-raised transition-colors duration-150"
                    itens={itensDoAluno(aluno)}
                  />
                </div>
                  <div className="min-[1100px]:hidden basis-full min-w-0 pl-[52px] -mt-1 flex flex-col items-start gap-1">
                  <p className="text-sm text-secondary">{aluno.ano_escolar}.º ano · {servicos}</p>
                  {aluno.saida_autorizada === true && (
                    <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-success-bg text-success">Sai sozinho</span>
                  )}
                  {aluno.saida_autorizada === false && (
                    <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-warning-bg text-warning">Sai só acompanhado</span>
                  )}
                  {(aluno.saida_autorizada === null || aluno.saida_autorizada === undefined) && (
                    <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-info-bg text-info">Saída por confirmar</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {acaoApagado && (
        <EstadoAlunoModal
          aluno={acaoApagado.aluno}
          acao={acaoApagado.acao}
          role={role}
          onClose={() => setAcaoApagado(null)}
          onConcluido={(resposta: RespostaEstado, acao) => {
            setAcaoApagado(null);
            if (resposta.aviso) showError(resposta.aviso);
            else showSuccess(acao === 'limpar' ? 'Dados limpos.' : 'Aluno recuperado como inativo.');
            fetchAlunos();
          }}
          onErro={showError}
        />
      )}
      {pedirFicha && (
        <PedirFichaModal aluno={pedirFicha} onClose={() => setPedirFicha(null)} onErro={showError} onSucesso={showSuccess} />
      )}
      <StatusToast toast={toast} />
    </div>
  );
}