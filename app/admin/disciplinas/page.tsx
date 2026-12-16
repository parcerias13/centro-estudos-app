'use client';

import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { useStatusToast, StatusToast } from '@/lib/statusToast';
import {
  BUCKET_MATERIAIS, ACCEPT_MATERIAL_DISCIPLINA, validarFicheiroMaterialDisciplina,
  construirCaminhoMaterialDisciplina, type TipoPermitidoMaterialDisciplina,
} from '@/lib/materiaisDisciplina';
import {
  BookOpen, Plus, Trash2, Loader2, Library, ChevronDown, ChevronRight,
  FileText, Youtube, Link as LinkIcon, Download, Upload, X, AlertCircle,
} from 'lucide-react';
import { useConfirmar } from '@/lib/ConfirmDialog';

type Resource = {
  id: string;
  title: string;
  url: string;
  type: string;
  subject_id: string;
  ano_escolar: number;
  centro_id: string;
  created_at: string;
};

type Subject = {
  id: string;
  name: string;
  centro_id: string;
  anos_aplicaveis?: number[] | null;
};

const ANOS = Array.from({ length: 12 }, (_, i) => i + 1);

// Atalhos por ciclo — marcam/desmarcam o grupo inteiro de uma vez, sem
// substituir os botões individuais 1º-12º (continuam a ter a palavra final).
const CICLOS = [
  { label: '1º ciclo', anos: [1, 2, 3, 4] },
  { label: '2º ciclo', anos: [5, 6] },
  { label: '3º ciclo', anos: [7, 8, 9] },
  { label: 'Secundário', anos: [10, 11, 12] },
];

// Se o ciclo já está todo marcado, desmarca-o; caso contrário marca os anos
// em falta, sem mexer no resto da seleção.
function proximoEstadoCiclo(selecionados: number[], anosDoCiclo: number[]): number[] {
  const todosMarcados = anosDoCiclo.every((a) => selecionados.includes(a));
  if (todosMarcados) return selecionados.filter((a) => !anosDoCiclo.includes(a));
  return [...new Set([...selecionados, ...anosDoCiclo])];
}

// Editor inline (no painel expandido) para restringir uma disciplina a anos
// escolares específicos. Nenhum ano marcado = aparece para todos os anos.
function AnosAplicaveisEditor({
  subject,
  onSaved,
  showError,
}: {
  subject: Subject;
  onSaved: () => void;
  showError: (m: string) => void;
}) {
  const [sel, setSel] = useState<number[]>(subject.anos_aplicaveis || []);
  const [saving, setSaving] = useState(false);
  const [editando, setEditando] = useState(false);

  const norm = (arr: number[]) => [...arr].sort((a, b) => a - b);
  const dirty = JSON.stringify(norm(sel)) !== JSON.stringify(norm(subject.anos_aplicaveis || []));

  const toggle = (ano: number) =>
    setSel((prev) => (prev.includes(ano) ? prev.filter((a) => a !== ano) : [...prev, ano]));

  const cancelar = () => {
    setSel(subject.anos_aplicaveis || []);
    setEditando(false);
  };

  const guardar = async () => {
    setSaving(true);
    const { error } = await supabase
      .from('subjects')
      .update({ anos_aplicaveis: sel.length ? norm(sel) : null })
      .eq('id', subject.id);
    setSaving(false);
    if (error) {
      showError('Erro ao guardar anos: ' + error.message);
      return;
    }
    setEditando(false);
    onSaved();
  };

  const resumo =
    subject.anos_aplicaveis && subject.anos_aplicaveis.length > 0
      ? norm(subject.anos_aplicaveis).map((a) => `${a}º`).join(', ')
      : 'Todos';

  return (
    <div className="pb-4 mb-4 border-b border-divider">
      {!editando ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-primary">
            <span className="text-[13px] text-secondary">Anos aplicáveis:</span>{' '}
            {resumo}
          </p>
          <button
            type="button"
            onClick={() => setEditando(true)}
            className="min-h-11 px-2 text-sm font-medium text-accent hover:underline shrink-0"
          >
            Editar
          </button>
        </div>
      ) : (
        <>
          <p className="text-sm font-medium text-secondary">Anos aplicáveis</p>
          <p className="text-[13px] text-secondary mb-2">Nenhum ano marcado = aparece para todos os anos.</p>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {CICLOS.map((ciclo) => (
              <button
                key={ciclo.label}
                type="button"
                onClick={() => setSel((prev) => proximoEstadoCiclo(prev, ciclo.anos))}
                className={`min-h-11 min-w-11 px-3 rounded-lg text-sm font-medium border transition-colors duration-150 ${
                  ciclo.anos.every((a) => sel.includes(a))
                    ? 'bg-accent-soft border-accent text-accent'
                    : 'bg-surface border-field-border text-secondary hover:bg-raised'
                }`}
              >
                {ciclo.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ANOS.map((ano) => (
              <button
                key={ano}
                type="button"
                onClick={() => toggle(ano)}
                className={`min-h-11 min-w-11 px-3 rounded-lg text-sm font-medium border transition-colors duration-150 ${
                  sel.includes(ano)
                    ? 'bg-accent border-accent text-on-accent'
                    : 'bg-surface border-field-border text-secondary hover:bg-raised'
                }`}
              >
                {ano}º
              </button>
            ))}
          </div>
          <div className="flex items-center gap-4 mt-3">
            <button
              type="button"
              onClick={guardar}
              disabled={saving || !dirty}
              className="min-h-11 flex items-center gap-2 text-sm font-medium text-accent hover:underline disabled:opacity-50"
            >
              {saving ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />} Guardar
            </button>
            <button
              type="button"
              onClick={cancelar}
              disabled={saving}
              className="min-h-11 text-sm font-medium text-secondary hover:text-primary disabled:opacity-50"
            >
              Cancelar
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default function DisciplinasEMateriais() {
  const { toast, showError } = useStatusToast();
  const { confirmar, dialogoConfirmar } = useConfirmar();
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Modal "Adicionar Disciplina"
  const [showAddSubject, setShowAddSubject] = useState(false);
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectYears, setNewSubjectYears] = useState<number[]>([]);
  const [creatingSubject, setCreatingSubject] = useState(false);
  const [subjectError, setSubjectError] = useState<string | null>(null);

  // Form inline "Adicionar Material" (por disciplina)
  const [addingMaterialFor, setAddingMaterialFor] = useState<string | null>(null);
  const [matTitle, setMatTitle] = useState('');
  const [matType, setMatType] = useState('pdf');
  const [matUrl, setMatUrl] = useState('');
  const [matAno, setMatAno] = useState('10');
  const [matFile, setMatFile] = useState<File | null>(null);
  const [uploadingMat, setUploadingMat] = useState(false);
  const [matError, setMatError] = useState<string | null>(null);

  const fetchAll = async () => {
    const [{ data: subjs }, { data: res }] = await Promise.all([
      supabase.from('subjects').select('*').order('name'),
      supabase.from('resources').select('*').order('created_at', { ascending: false }),
    ]);
    if (subjs) setSubjects(subjs);
    if (res) setResources(res);
    setLoading(false);
  };

  useEffect(() => {
    fetchAll();
  }, []);

  const getSubjectResources = (subjectId: string) =>
    resources.filter((r) => r.subject_id === subjectId);

  const getSubjectYears = (subjectId: string) => {
    const years = [
      ...new Set(getSubjectResources(subjectId).map((r) => r.ano_escolar)),
    ].sort((a, b) => a - b);
    return years.length > 0 ? years.map((y) => `${y}º`).join(', ') : null;
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newSubjectName.trim();
    if (!name) return;
    setSubjectError(null);
    setCreatingSubject(true);

    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) {
      setSubjectError('Não foi possível obter o centro. Recarrega a página.');
      setCreatingSubject(false);
      return;
    }

    const anos_aplicaveis = newSubjectYears.length ? [...newSubjectYears].sort((a, b) => a - b) : null;
    const { error } = await supabase.from('subjects').insert({ name, centro_id, anos_aplicaveis });
    if (error) {
      if (error.code === '23505') {
        setSubjectError('Já existe uma disciplina com este nome neste centro.');
      } else {
        setSubjectError(error.message);
      }
    } else {
      setNewSubjectName('');
      setNewSubjectYears([]);
      setShowAddSubject(false);
      fetchAll();
    }
    setCreatingSubject(false);
  };

  const handleDeleteSubject = async (id: string, name: string) => {
    if (!await confirmar({ titulo: 'Apagar disciplina', mensagem: `Tens a certeza que queres apagar "${name}"?\nIsto não apaga o histórico, mas os alunos deixarão de a ver.`, confirmarTexto: 'Apagar disciplina', perigo: true })) return;
    const { error } = await supabase.from('subjects').delete().eq('id', id);
    if (!error) fetchAll();
    else showError('Erro ao eliminar: ' + error.message);
  };

  const handleAddMaterial = async (e: React.FormEvent, subjectId: string) => {
    e.preventDefault();
    if (!matTitle || !matAno) return;
    setMatError(null);
    setUploadingMat(true);

    const { data: { user } } = await supabase.auth.getUser();
    const centro_id = user?.app_metadata?.centro_id;
    if (!centro_id) {
      setMatError('Não foi possível obter o centro.');
      setUploadingMat(false);
      return;
    }

    let finalUrl = matUrl;

    if (matType === 'pdf' && matFile) {
      const erroValidacao = validarFicheiroMaterialDisciplina(matFile);
      if (erroValidacao) {
        setMatError(erroValidacao);
        setUploadingMat(false);
        return;
      }
      const tipo = matFile.type as TipoPermitidoMaterialDisciplina;
      const filePath = construirCaminhoMaterialDisciplina(centro_id, tipo);
      const { error: uploadError } = await supabase.storage
        .from(BUCKET_MATERIAIS)
        .upload(filePath, matFile, { contentType: tipo });
      if (uploadError) {
        setMatError('Erro no upload: ' + uploadError.message);
        setUploadingMat(false);
        return;
      }
      finalUrl = supabase.storage.from(BUCKET_MATERIAIS).getPublicUrl(filePath).data.publicUrl;
    }

    const { error } = await supabase.from('resources').insert({
      title: matTitle,
      url: finalUrl,
      type: matType,
      subject_id: subjectId,
      ano_escolar: parseInt(matAno),
      centro_id,
    });

    if (error) {
      setMatError('Erro ao guardar: ' + error.message);
    } else {
      setMatTitle('');
      setMatUrl('');
      setMatFile(null);
      setMatAno('10');
      setAddingMaterialFor(null);
      fetchAll();
    }
    setUploadingMat(false);
  };

  const handleDeleteMaterial = async (id: string, url: string) => {
    if (!await confirmar({ titulo: 'Apagar material', mensagem: 'Apagar este material permanentemente?', confirmarTexto: 'Apagar material', perigo: true })) return;
    if (url.includes(BUCKET_MATERIAIS)) {
      const path = url.split(`${BUCKET_MATERIAIS}/`).pop();
      if (path) await supabase.storage.from(BUCKET_MATERIAIS).remove([path]);
    }
    await supabase.from('resources').delete().eq('id', id);
    fetchAll();
  };

  const openAddMaterial = (subjectId: string) => {
    setAddingMaterialFor(subjectId);
    setMatTitle('');
    setMatUrl('');
    setMatFile(null);
    setMatType('pdf');
    setMatAno('10');
    setMatError(null);
  };

  const getTypeIcon = (type: string) => {
    if (type === 'pdf') return <FileText size={16} className="text-danger" />;
    if (type === 'video') return <Youtube size={16} className="text-danger" />;
    return <LinkIcon size={16} className="text-accent" />;
  };

  if (loading) return (
    <div className="min-h-screen bg-page flex items-center justify-center">
      <Loader2 className="animate-spin text-accent" size={32} />
    </div>
  );

  return (
    <main className="min-h-screen bg-page p-5 md:px-12 md:py-10 text-primary font-sans">
      <div className="max-w-4xl mx-auto">

        {/* CABEÇALHO */}
        <header className="mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-primary font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">
              Disciplinas e materiais
            </h1>
            <p className="text-secondary text-sm mt-1.5">
              {subjects.length} {subjects.length === 1 ? 'disciplina' : 'disciplinas'} · {resources.length} {resources.length === 1 ? 'material publicado' : 'materiais publicados'}
            </p>
          </div>
          <button
            onClick={() => { setShowAddSubject(true); setNewSubjectName(''); setSubjectError(null); }}
            className="min-h-11 flex items-center justify-center gap-2 bg-accent hover:bg-accent-hover text-on-accent font-medium px-5 rounded-lg transition-colors duration-150 text-sm shrink-0"
          >
            <Plus size={16} aria-hidden="true" /> Adicionar disciplina
          </button>
        </header>

        {/* LISTA DE DISCIPLINAS */}
        <div className="bg-surface border border-border rounded-[10px] divide-y divide-divider">
          {subjects.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-secondary text-sm">Ainda não há disciplinas. Usa «Adicionar disciplina» para criar a primeira.</p>
            </div>
          ) : (
            subjects.map((subj) => {
              const subjResources = getSubjectResources(subj.id);
              const years = getSubjectYears(subj.id);
              const isExpanded = expandedId === subj.id;

              return (
                <div key={subj.id}>

                  {/* ROW CLICÁVEL */}
                  <div
                    className="flex items-center justify-between gap-3 px-4 md:px-6 py-3.5 cursor-pointer hover:bg-raised/60 transition-colors duration-150"
                    onClick={() => setExpandedId(isExpanded ? null : subj.id)}
                  >
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={(e) => { e.stopPropagation(); setExpandedId(isExpanded ? null : subj.id); }}
                      className="min-w-0 flex-1 min-h-11 text-left"
                    >
                      <span className="font-semibold text-[15px] leading-snug text-primary break-words block">{subj.name}</span>
                      <span className="text-[13px] text-secondary">
                        {years ? `${years} · ` : ''}{subjResources.length}{' '}
                        {subjResources.length === 1 ? 'material' : 'materiais'}
                      </span>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={(e) => { e.stopPropagation(); handleDeleteSubject(subj.id, subj.name); }}
                        className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-danger hover:bg-danger-bg rounded-lg transition-colors duration-150"
                        title="Eliminar disciplina"
                        aria-label={`Eliminar ${subj.name}`}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                      {isExpanded
                        ? <ChevronDown size={18} className="text-secondary" aria-hidden="true" />
                        : <ChevronRight size={18} className="text-secondary" aria-hidden="true" />
                      }
                    </div>
                  </div>

                  {/* PAINEL EXPANDIDO */}
                  {isExpanded && (
                    <div className="border-t border-divider bg-page/60 px-4 md:px-6 pb-5 pt-4">

                      {/* RESTRIÇÃO DE ANOS */}
                      <AnosAplicaveisEditor subject={subj} onSaved={fetchAll} showError={showError} />

                      {/* LISTA DE MATERIAIS */}
                      {subjResources.length === 0 ? (
                        <p className="text-secondary text-sm py-3 text-center">
                          Sem materiais publicados nesta disciplina. Usa «Adicionar material» para publicar o primeiro.
                        </p>
                      ) : (
                        <div className="divide-y divide-divider border-y border-divider mb-4">
                          {subjResources.map((res) => (
                            <div
                              key={res.id}
                              className="flex items-center justify-between py-3"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                {getTypeIcon(res.type)}
                                <div className="min-w-0">
                                  <p className="font-semibold text-[15px] text-primary break-words">{res.title}</p>
                                  <p className="text-[13px] text-secondary">
                                    {res.ano_escolar}.º ano · {new Date(res.created_at).toLocaleDateString('pt-PT')}
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 ml-4 shrink-0">
                                <a
                                  href={res.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-accent hover:bg-accent-soft rounded-lg transition-colors duration-150"
                                  title="Download / abrir"
                                  aria-label={`Abrir ${res.title}`}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <Download size={16} aria-hidden="true" />
                                </a>
                                <button
                                  onClick={() => handleDeleteMaterial(res.id, res.url)}
                                  className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-danger hover:bg-danger-bg rounded-lg transition-colors duration-150"
                                  title="Remover material"
                                  aria-label={`Remover ${res.title}`}
                                >
                                  <Trash2 size={16} aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* FORM INLINE ADICIONAR MATERIAL */}
                      {addingMaterialFor === subj.id ? (
                        <form
                          onSubmit={(e) => handleAddMaterial(e, subj.id)}
                          className="space-y-4 mt-2"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-serif font-semibold text-[18px]">
                              Novo material
                            </span>
                            <button
                              type="button"
                              onClick={() => setAddingMaterialFor(null)}
                              aria-label="Fechar formulário"
                              className="min-h-11 min-w-11 flex items-center justify-center text-secondary hover:text-primary transition-colors duration-150"
                            >
                              <X size={16} aria-hidden="true" />
                            </button>
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block text-sm font-medium text-secondary mb-1.5">
                                Título
                              </label>
                              <input
                                type="text"
                                required
                                autoFocus
                                value={matTitle}
                                onChange={(e) => setMatTitle(e.target.value)}
                                placeholder="Ex: Resumo Cap. 1"
                                className="w-full min-h-11 bg-surface border border-field-border px-3 rounded-lg text-primary text-[15px] placeholder:text-secondary"
                              />
                            </div>
                            <div>
                              <label className="block text-sm font-medium text-secondary mb-1.5">
                                Ano escolar
                              </label>
                              <select
                                value={matAno}
                                onChange={(e) => setMatAno(e.target.value)}
                                className="w-full min-h-11 bg-surface border border-field-border text-primary px-3 rounded-lg text-[15px]"
                              >
                                {Array.from({ length: 12 }, (_, i) => i + 1).map((ano) => (
                                  <option key={ano} value={ano}>{ano}.º ano</option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div>
                            <label className="block text-sm font-medium text-secondary mb-1.5">
                              Tipo
                            </label>
                            <div className="flex gap-2">
                              {['pdf', 'link', 'video'].map((t) => (
                                <button
                                  key={t}
                                  type="button"
                                  onClick={() => { setMatType(t); setMatFile(null); setMatUrl(''); }}
                                  className={`min-h-11 px-4 rounded-lg text-sm font-medium border transition-colors duration-150 ${
                                    matType === t
                                      ? 'bg-accent border-accent text-on-accent'
                                      : 'bg-surface border-field-border text-secondary hover:bg-raised'
                                  }`}
                                >
                                  {t}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="bg-surface border border-field-border px-3 min-h-11 flex items-center rounded-lg">
                            {matType === 'pdf' ? (
                              <label className="cursor-pointer flex items-center gap-3">
                                <Upload size={18} aria-hidden="true" className={matFile ? 'text-success' : 'text-secondary'} />
                                <span className="text-sm text-secondary">
                                  {matFile ? matFile.name : 'Selecionar PDF'}
                                </span>
                                <input
                                  type="file"
                                  accept={ACCEPT_MATERIAL_DISCIPLINA}
                                  className="hidden"
                                  onChange={(e) => setMatFile(e.target.files?.[0] || null)}
                                />
                              </label>
                            ) : (
                              <input
                                type="url"
                                required
                                value={matUrl}
                                onChange={(e) => setMatUrl(e.target.value)}
                                placeholder={matType === 'video' ? 'Link do YouTube...' : 'https://...'}
                                className="w-full bg-transparent text-primary text-[15px] placeholder:text-secondary"
                              />
                            )}
                          </div>

                          {matError && (
                            <p className="text-danger text-[13px]">{matError}</p>
                          )}

                          <button
                            type="submit"
                            disabled={uploadingMat}
                            className="w-full min-h-11 bg-accent hover:bg-accent-hover disabled:opacity-50 text-on-accent font-medium rounded-lg transition-colors duration-150 flex items-center justify-center gap-2 text-sm"
                          >
                            {uploadingMat
                              ? <><Loader2 className="animate-spin" size={16} /> A publicar...</>
                              : <><Plus size={16} /> Publicar material</>
                            }
                          </button>
                        </form>
                      ) : (
                        <button
                          onClick={() => openAddMaterial(subj.id)}
                          className="min-h-11 flex items-center gap-2 text-sm font-medium text-accent hover:underline mt-1"
                        >
                          <Plus size={16} aria-hidden="true" /> Adicionar material
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* MODAL: ADICIONAR DISCIPLINA */}
      {showAddSubject && (
        <div className="fixed inset-0 bg-primary/40 z-50 flex items-center justify-center p-4">
          <div className="bg-surface border border-border rounded-[10px] p-6 md:p-8 w-full max-w-md shadow-[0_8px_24px_rgba(36,31,24,0.12)]">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-primary font-serif font-semibold text-[21px]">Nova disciplina</h2>
              <button
                onClick={() => { setShowAddSubject(false); setNewSubjectName(''); setNewSubjectYears([]); setSubjectError(null); }}
                className="text-secondary hover:text-primary transition-colors"
              >
                <X size={22} />
              </button>
            </div>
            <form onSubmit={handleAddSubject} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-secondary mb-1.5">
                  Nome da disciplina
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  placeholder="Ex: Biologia"
                  className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent text-primary font-semibold mt-2 placeholder:text-secondary"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-secondary mb-1.5">
                  Anos aplicáveis
                </label>
                <p className="text-[13px] text-secondary mt-1">Nenhum marcado = aparece para todos os anos.</p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {CICLOS.map((ciclo) => (
                    <button
                      key={ciclo.label}
                      type="button"
                      onClick={() => setNewSubjectYears((prev) => proximoEstadoCiclo(prev, ciclo.anos))}
                      className={`min-h-11 min-w-11 px-3 rounded-lg text-sm font-medium border transition-colors duration-150 ${
                        ciclo.anos.every((a) => newSubjectYears.includes(a))
                          ? 'bg-accent-soft border-accent text-accent'
                          : 'bg-surface border-field-border text-secondary hover:bg-raised'
                      }`}
                    >
                      {ciclo.label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {ANOS.map((ano) => (
                    <button
                      key={ano}
                      type="button"
                      onClick={() => setNewSubjectYears((prev) => prev.includes(ano) ? prev.filter((a) => a !== ano) : [...prev, ano])}
                      className={`min-h-11 min-w-11 px-3 rounded-lg text-sm font-medium border transition-colors duration-150 ${
                        newSubjectYears.includes(ano)
                          ? 'bg-accent border-accent text-on-accent'
                          : 'bg-surface border-field-border text-secondary hover:bg-raised'
                      }`}
                    >
                      {ano}º
                    </button>
                  ))}
                </div>
              </div>
              {subjectError && (
                <p className="text-danger text-[13px]">{subjectError}</p>
              )}
              <button
                disabled={creatingSubject || !newSubjectName.trim()}
                className="w-full bg-accent hover:bg-accent-hover disabled:opacity-50 text-on-accent font-medium py-4 rounded-lg transition-colors duration-150 flex items-center justify-center gap-2"
              >
                {creatingSubject
                  ? <><Loader2 className="animate-spin" size={18} /> A criar...</>
                  : <><Plus size={18} /> Criar disciplina</>
                }
              </button>
            </form>
          </div>
        </div>
      )}

      {dialogoConfirmar}
      <StatusToast toast={toast} />
    </main>
  );
}
