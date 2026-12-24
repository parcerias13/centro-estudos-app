'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { EVENTO_TAMBEM_PROFESSOR } from '@/lib/staffAulas';

export interface EstadoSouProfessor {
  carregado: boolean;
  userId: string | null;
  role: string | null;
  /** staff.tambem_professor da própria pessoa (só faz sentido para admin). */
  tambemProfessor: boolean;
  /** Professor, ou admin com «Também dá aulas». */
  souProfessor: boolean;
}

/**
 * Quem sou eu para efeitos de aulas. O papel vem do JWT (como em todo o lado) e a opção
 * «Também dá aulas» vem da própria linha de staff (política «Staff can read own data»),
 * nunca do JWT: vale logo que a direção a liga, sem novo login.
 */
export function useSouProfessor(): EstadoSouProfessor {
  const [estado, setEstado] = useState<EstadoSouProfessor>({
    carregado: false, userId: null, role: null, tambemProfessor: false, souProfessor: false,
  });

  useEffect(() => {
    let ativo = true;
    const carregar = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      const role = user?.app_metadata?.role?.toLowerCase() ?? null;
      let tambem = false;
      if (user && role === 'admin') {
        const { data } = await supabase.from('staff').select('tambem_professor').eq('id', user.id).maybeSingle();
        tambem = data?.tambem_professor === true;
      }
      if (!ativo) return;
      setEstado({
        carregado: true,
        userId: user?.id ?? null,
        role,
        tambemProfessor: tambem,
        souProfessor: role === 'professor' || (role === 'admin' && tambem),
      });
    };
    (async () => { await carregar(); })();
    const aoMudar = () => { void carregar(); };
    window.addEventListener(EVENTO_TAMBEM_PROFESSOR, aoMudar);
    return () => { ativo = false; window.removeEventListener(EVENTO_TAMBEM_PROFESSOR, aoMudar); };
  }, []);

  return estado;
}
