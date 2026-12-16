import { format } from 'date-fns';
import { pt } from 'date-fns/locale';

export const MESES_ABREV_PT = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'] as const;

/**
 * Como `format` do date-fns (em português), mas o token «MMM» sai como
 * «dez.», «jan.»... (minúsculas e com ponto), igual em toda a app.
 */
export function formatAbrev(data: Date, formato: string): string {
  const f = formato.replace('MMM', `'${MESES_ABREV_PT[data.getMonth()]}'`);
  return format(data, f, { locale: pt });
}
