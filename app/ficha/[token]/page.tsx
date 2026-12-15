import type { Metadata } from 'next';
import { adminDb, conviteValidoPorToken } from '@/lib/ficha/convite';
import FichaForm from './FichaForm';

// Página PÚBLICA (sem sessão, sem menu). O token vai no URL: nada de cache,
// nada de indexação, nada de Referer para outros sites.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Completar a ficha',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function PaginaFicha({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const convite = await conviteValidoPorToken(adminDb(), token);

  if (!convite) {
    return (
      <main className="min-h-screen bg-page text-primary flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-surface border border-border rounded-[10px] p-8 text-center">
          <h1 className="mb-3 font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Link inválido</h1>
          <p className="text-secondary text-base">Este link já não é válido. Peça um novo ao centro.</p>
        </div>
      </main>
    );
  }

  // Só o nome do centro e o primeiro nome do aluno: nunca dados já guardados.
  return <FichaForm token={token} centro={convite.nome_centro} primeiroNome={convite.primeiro_nome} />;
}
