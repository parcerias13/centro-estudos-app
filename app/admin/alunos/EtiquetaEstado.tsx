import { estadoDoAluno, type CamposEstado } from '@/lib/estadoAluno';

// "AAAA-MM-DD" -> "DD/MM/AAAA" (sem passar por Date, para não deslizar de dia).
function formatarDia(iso: string | null | undefined) {
  if (!iso) return '';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

// Etiqueta neutra (token muted) para Inativo e Apagado; Ativo não mostra nada.
export default function EtiquetaEstado({ aluno, comData = false }: { aluno: CamposEstado & { inativo_desde?: string | null }; comData?: boolean }) {
  const estado = estadoDoAluno(aluno);
  if (estado === 'ativo') return null;
  const texto = estado === 'apagado' ? 'Apagado' : comData && aluno.inativo_desde ? `Inativo desde ${formatarDia(aluno.inativo_desde)}` : 'Inativo';
  return (
    <span
      data-testid={`etiqueta-${estado}`}
      className="inline-flex items-center text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-md bg-raised text-muted border border-border whitespace-nowrap"
    >
      {texto}
    </span>
  );
}
