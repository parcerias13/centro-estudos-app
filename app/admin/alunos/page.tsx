'use client';

import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { UserPlus, Search, FileBarChart, Edit, ClipboardList, ShieldCheck, ShieldAlert, Loader2, ArrowLeft, Users, Filter, FileText, FileSpreadsheet, UploadCloud, Receipt, KeyRound, Link2 } from 'lucide-react';
import { CABECALHOS, LINHA_EXEMPLO } from './importAlunosConfig';
import GerarCodigosModal from './GerarCodigosModal';
import { AvatarAluno, useAvataresAssinados } from '@/lib/useAvataresAssinados';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import { estadoDoAluno, type RespostaEstado } from '@/lib/estadoAluno';
import EtiquetaEstado from './EtiquetaEstado';
import EstadoAlunoModal from './EstadoAlunoModal';
import PedirFichaModal from './PedirFichaModal';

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
  const [loading, setLoading] = useState(true);
  const [ficheiroImportacao, setFicheiroImportacao] = useState<File | null>(null);
  const inputImportacaoRef = useRef<HTMLInputElement>(null);
  const [mostrarExportarFaturacao, setMostrarExportarFaturacao] = useState(false);
  const [mostrarGerarCodigos, setMostrarGerarCodigos] = useState(false);
  const [role, setRole] = useState<string | null>(null);
  const [avisoFaturacao, setAvisoFaturacao] = useState<string | null>(null);

  useEffect(() => {
    fetchAlunos();
    supabase.auth.getUser().then(({ data: { user } }) => setRole(user?.app_metadata?.role?.toLowerCase() ?? null));
  }, []);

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
        .gte('created_at', inicioSemana.toISOString())
        .lte('created_at', fimSemana.toISOString())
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

  return (
    <div className="min-h-screen bg-page p-6 text-primary font-sans">
      
      <header className="mb-10 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="flex items-center gap-4">
          <Link href="/admin" className="bg-surface p-3 rounded-xl hover:bg-raised transition-colors border border-border">
            <ArrowLeft size={20} className="text-secondary" />
          </Link>
          <div>
            <h1 className="text-3xl font-black tracking-tight flex items-center gap-2 italic uppercase">
                <Users className="text-accent" size={28} /> Gerir Alunos
            </h1>
            <p className="text-muted text-xs font-black uppercase tracking-widest">{totalAtivos} Matrículas Ativas</p>
          </div>
        </div>
        
        <div className="flex flex-wrap items-center gap-3">
          {role !== 'professor' && (
            <>
              <button
                onClick={handleDownloadTemplate}
                className="bg-surface hover:bg-raised text-secondary px-5 py-3 rounded-2xl font-black flex items-center gap-2 border border-border transition-all active:scale-95"
              >
                <FileSpreadsheet size={18} /> TEMPLATE
              </button>

              <button
                onClick={() => inputImportacaoRef.current?.click()}
                className="bg-surface hover:bg-raised text-secondary px-5 py-3 rounded-2xl font-black flex items-center gap-2 border border-border transition-all active:scale-95"
              >
                <UploadCloud size={18} /> IMPORTAR EXCEL
              </button>
              <input
                ref={inputImportacaoRef}
                type="file"
                accept=".xlsx,.xls"
                onChange={handleFileSelecionado}
                className="hidden"
              />

              <button
                onClick={() => setMostrarExportarFaturacao(true)}
                className="bg-surface hover:bg-raised text-secondary px-5 py-3 rounded-2xl font-black flex items-center gap-2 border border-border transition-all active:scale-95"
              >
                <Receipt size={18} /> EXPORTAR FATURAÇÃO
              </button>
            </>
          )}

          {role === 'admin' && (
            <button
              onClick={() => setMostrarGerarCodigos(true)}
              className="bg-surface hover:bg-raised text-secondary px-5 py-3 rounded-2xl font-black flex items-center gap-2 border border-border transition-all active:scale-95"
            >
              <KeyRound size={18} /> CÓDIGOS DOS ENCARREGADOS
            </button>
          )}

          <Link href="/admin/alunos/novo" className="bg-accent hover:bg-accent-hover text-on-accent px-6 py-3 rounded-2xl font-black flex items-center gap-2 shadow-lg shadow-accent/20 transition-all active:scale-95">
            <UserPlus size={20} /> NOVA MATRÍCULA
          </Link>
        </div>
      </header>

      {avisoFaturacao && (
        <div className="bg-danger-bg border border-danger/30 p-4 rounded-xl flex items-start gap-3 text-danger mb-8">
          <ShieldAlert size={20} className="shrink-0" />
          <p className="text-sm font-bold">{avisoFaturacao}</p>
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
          onClose={() => setMostrarGerarCodigos(false)}
        />
      )}

      <div className="flex flex-col md:flex-row flex-wrap gap-4 mb-8">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" size={20} />
          <input
            type="text"
            placeholder="Pesquisar por nome do aluno..."
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            className="w-full bg-surface/50 border border-border p-5 pl-14 rounded-2xl outline-none focus:border-accent transition-all text-lg font-medium placeholder:text-muted"
          />
        </div>

        <div className="relative w-full md:w-64">
          <Filter className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" size={20} />
          <select
            value={filtroAno}
            onChange={(e) => setFiltroAno(e.target.value)}
            className="w-full bg-surface/50 border border-border p-5 pl-14 rounded-2xl outline-none focus:border-accent transition-all text-lg font-medium appearance-none cursor-pointer text-secondary"
          >
            <option value="">Todos os Anos</option>
            {[...Array(12)].map((_, i) => (
              <option key={i + 1} value={i + 1}>{i + 1}º Ano</option>
            ))}
          </select>
        </div>

        <div className="relative w-full md:w-64">
          <Filter className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" size={20} />
          <select
            value={filtroEstado}
            onChange={(e) => setFiltroEstado(e.target.value as typeof filtroEstado)}
            aria-label="Estado"
            className="w-full bg-surface/50 border border-border p-5 pl-14 rounded-2xl outline-none focus:border-accent transition-all text-lg font-medium appearance-none cursor-pointer text-secondary"
          >
            <option value="ativos">Ativos ({totalAtivos})</option>
            <option value="inativos">Inativos ({alunos.length - totalAtivos})</option>
            <option value="todos">Todos os estados ({alunos.length})</option>
            {role === 'admin' && <option value="apagados">Apagados ({apagados.length})</option>}
          </select>
        </div>

        <div className="relative w-full md:w-64">
          <Filter className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" size={20} />
          <select
            value={filtroModalidade}
            onChange={(e) => setFiltroModalidade(e.target.value as typeof filtroModalidade)}
            className="w-full bg-surface/50 border border-border p-5 pl-14 rounded-2xl outline-none focus:border-accent transition-all text-lg font-medium appearance-none cursor-pointer text-secondary"
          >
            <option value="todos">Todos ({alunos.length})</option>
            <option value="sala_estudo">Sala de Estudo ({contagemModalidade.sala_estudo})</option>
            <option value="so_explicacoes">Só Explicações ({contagemModalidade.so_explicacoes})</option>
            <option value="ambos">Ambos ({contagemModalidade.ambos})</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {alunosFiltrados.length === 0 ? (
          <div className="col-span-full text-center py-20 bg-surface/70 border-2 border-dashed border-border rounded-3xl">
            <p className="text-muted font-medium italic">Nenhum aluno encontrado.</p>
          </div>
        ) : (
          alunosFiltrados.map((aluno) => (
            <div key={aluno.id} data-testid="cartao-aluno" className={`${estadoDoAluno(aluno) === 'ativo' ? '' : 'opacity-70 '}bg-surface border border-border/60 hover:border-border p-5 rounded-3xl flex flex-col ${aluno.apagado_em ? '' : 'sm:flex-row sm:items-center sm:justify-between'} group transition-all shadow-sm`}>
              <div className="flex items-center gap-5 flex-1 min-w-0">
                <div className="w-14 h-14 shrink-0 bg-raised rounded-2xl flex items-center justify-center text-xl font-black text-muted group-hover:bg-accent group-hover:text-on-accent transition-all overflow-hidden border border-border/50 shadow-inner">
                  <AvatarAluno valor={aluno.avatar_url} nome={aluno.nome} urls={avatares.urls} className="w-full h-full object-cover" />
                </div>

                <div className="flex-1 min-w-0">
                  <h3 className="text-lg font-bold text-primary leading-tight truncate uppercase italic">{aluno.nome}</h3>
                  <div className="mt-1"><EtiquetaEstado aluno={aluno} comData /></div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
                    <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-raised text-secondary rounded-md border border-border">
                      {aluno.ano_escolar}º ANO
                    </span>
                    <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md flex items-center gap-1 ${aluno.saida_autorizada ? 'bg-success-bg text-success border border-success/20' : 'bg-danger-bg text-danger border border-danger/20'}`}>
                      {aluno.saida_autorizada ? <ShieldCheck size={10} /> : <ShieldAlert size={10} />}
                      {aluno.saida_autorizada ? 'Autónomo' : 'Restrito'}
                    </span>
                    {(aluno.sala_estudo ?? true) && (
                      <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-success-bg text-success border border-success/20 rounded-md">
                        Sala de Estudo
                      </span>
                    )}
                    {aluno.faz_explicacoes && (
                      <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-violet-500/10 text-violet-500 border border-violet-500/20 rounded-md">
                        Explicações
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className={`flex items-center gap-2 mt-3 shrink-0 flex-wrap ${aluno.apagado_em ? '' : 'sm:mt-0 sm:ml-4'}`}>
                {/* BOTÃO DO EXTRATO INDIVIDUAL (DOSSIER) — mensalidade/preços, nunca para o professor */}
                {role !== 'professor' && (
                  <Link
                    href={`/admin/alunos/extrato?id=${aluno.id}`}
                    className="p-3 bg-raised text-accent hover:bg-accent hover:text-on-accent rounded-xl transition-all border border-border hover:border-accent shadow-xl"
                    title="Extrato Detalhado por Dia"
                  >
                    <FileText size={20} />
                  </Link>
                )}

                <Link
                  href={`/admin/relatorio?id=${aluno.id}`}
                  className="p-3 bg-raised text-secondary hover:bg-accent hover:text-on-accent rounded-xl transition-all border border-border hover:border-accent shadow-xl"
                  title="Ver Relatório de Performance"
                >
                  <FileBarChart size={20} />
                </Link>

                {(role === 'admin' || role === 'secretaria') && !aluno.apagado_em && (
                  <button
                    type="button"
                    onClick={() => setPedirFicha({ id: aluno.id, nome: aluno.nome })}
                    className="p-3 min-h-11 min-w-11 bg-raised text-secondary hover:bg-accent hover:text-on-accent rounded-xl transition-all border border-border hover:border-accent shadow-xl"
                    title="Pedir aos pais para completar a ficha"
                    aria-label="Pedir aos pais para completar a ficha"
                    data-testid="pedir-ficha"
                  >
                    <Link2 size={20} />
                  </button>
                )}

                {aluno.apagado_em ? (
                  role === 'admin' && (
                    <>
                      <button type="button" onClick={() => setAcaoApagado({ aluno: { id: aluno.id, nome: aluno.nome }, acao: 'recuperar' })} className="px-4 py-3 min-h-11 bg-raised text-secondary rounded-xl border border-border font-black text-xs uppercase tracking-widest">Recuperar</button>
                      <button type="button" onClick={() => setAcaoApagado({ aluno: { id: aluno.id, nome: aluno.nome }, acao: 'limpar' })} className="px-4 py-3 min-h-11 bg-page text-danger rounded-xl border border-danger/30 font-black text-xs uppercase tracking-widest">Limpar dados</button>
                    </>
                  )
                ) : (
                  <Link
                    href={`/admin/alunos/editar?id=${aluno.id}`}
                    className="p-3 bg-raised text-secondary hover:bg-accent hover:text-on-accent rounded-xl transition-all border border-border hover:border-accent shadow-xl"
                    title="Editar Aluno"
                  >
                    <Edit size={20} />
                  </Link>
                )}

                <Link
                  href={`/admin/alunos/ficha?id=${aluno.id}`}
                  className="p-3 bg-raised text-secondary hover:bg-accent hover:text-on-accent rounded-xl transition-all border border-border hover:border-accent shadow-xl"
                  title="Ver Notas"
                >
                  <ClipboardList size={20} />
                </Link>
              </div>
            </div>
          ))
        )}
      </div>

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