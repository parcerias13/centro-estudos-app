import { redirect } from 'next/navigation';

// Caminho antigo: Agenda e Notas vivem agora no mesmo item do menu.
export default function NotasRedirect() {
  redirect('/admin/agenda?separador=notas');
}
