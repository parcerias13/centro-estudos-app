/** Singular ou plural conforme a quantidade: pl(1, 'aluno', 'alunos') → «aluno». */
export const pl = (n: number, singular: string, plural: string): string => (n === 1 ? singular : plural);
