// «Dá aulas» = professor, OU admin com a opção «Também dá aulas» (staff.tambem_professor).
// Critério único para as listas de professores (mesmo texto que staff_da_aulas() na base de dados).

/** Filtro PostgREST (`.or(...)`) sobre `staff` para listar quem dá aulas. */
export const FILTRO_STAFF_AULAS = 'role.eq.professor,and(role.eq.admin,tambem_professor.eq.true)';

/** Mesmo critério sobre uma linha de staff já carregada. */
export function staffDaAulas(m: { role?: string | null; tambem_professor?: boolean | null }): boolean {
  const r = m.role?.toLowerCase();
  return r === 'professor' || (r === 'admin' && m.tambem_professor === true);
}

/** Evento para o menu e as páginas relerem a opção quando a direção a muda. */
export const EVENTO_TAMBEM_PROFESSOR = 'studycloud:tambem-professor';
