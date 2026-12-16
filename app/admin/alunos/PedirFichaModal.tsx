'use client';

import { useEffect, useState } from 'react';
import { X, Loader2, Link2, MessageCircle, Mail, Copy } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { dataLisboaDe } from '@/lib/dataLisboa';

interface Props {
  aluno: { id: string; nome: string };
  onClose: () => void;
  onConcluido?: () => void;
  onErro: (mensagem: string) => void;
  onSucesso: (mensagem: string) => void;
}

type Gerado = {
  link: string;
  token: string;
  expira_em: string;
  substituiu_anterior: boolean;
  whatsapp_url: string | null;
  tem_email: boolean;
};

const fmt = (iso: string) => dataLisboaDe(iso).split('-').reverse().join('/');

// Gera o link pessoal da ficha (só direção e secretaria). O link só aparece uma vez.
export default function PedirFichaModal({ aluno, onClose, onConcluido, onErro, onSucesso }: Props) {
  const [temAtivo, setTemAtivo] = useState<boolean | null>(null);
  const [aGerar, setAGerar] = useState(false);
  const [gerado, setGerado] = useState<Gerado | null>(null);
  const [aEnviarEmail, setAEnviarEmail] = useState(false);

  useEffect(() => {
    let ativo = true;
    supabase.from('fichas_convites').select('id')
      .eq('aluno_id', aluno.id).is('usado_em', null).is('cancelado_em', null).limit(1)
      .then(({ data }) => { if (ativo) setTemAtivo((data ?? []).length > 0); });
    return () => { ativo = false; };
  }, [aluno.id]);

  const gerar = async () => {
    setAGerar(true);
    try {
      const res = await fetch('/api/admin/fichas/convite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aluno_id: aluno.id }),
      });
      const corpo = await res.json().catch(() => ({}));
      if (!res.ok) { onErro(corpo?.error || `Erro ao gerar o link (${res.status}).`); return; }
      setGerado(corpo as Gerado);
      onConcluido?.();
    } catch {
      onErro('Erro de rede ao gerar o link.');
    } finally {
      setAGerar(false);
    }
  };

  const copiar = async () => {
    if (!gerado) return;
    try {
      await navigator.clipboard.writeText(gerado.link);
      onSucesso('Link copiado.');
    } catch {
      onErro('Não foi possível copiar. Seleciona o link e copia à mão.');
    }
  };

  const enviarEmail = async () => {
    if (!gerado) return;
    setAEnviarEmail(true);
    try {
      const res = await fetch('/api/admin/fichas/convite/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aluno_id: aluno.id, token: gerado.token }),
      });
      const corpo = await res.json().catch(() => ({}));
      if (res.ok) onSucesso('Email enviado ao encarregado.');
      else onErro(corpo?.error || `Erro ao enviar o email (${res.status}).`);
    } catch {
      onErro('Erro de rede ao enviar o email.');
    } finally {
      setAEnviarEmail(false);
    }
  };

  const BTN = 'min-h-11 px-4 rounded-md font-medium text-xs flex items-center justify-center gap-2 border border-border bg-raised text-primary hover:border-accent disabled:opacity-60';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-primary/40" role="dialog" aria-modal="true" aria-labelledby="pedir-ficha-titulo">
      <div className="bg-surface border border-border rounded-[10px] p-6 w-full max-w-md shadow-[0_8px_24px_rgba(36,31,24,0.12)]">
        <div className="flex items-start justify-between gap-3 mb-4">
          <h2 id="pedir-ficha-titulo" className="text-base font-semibold text-primary">Pedir aos pais para completar a ficha</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="p-2 -m-2 text-secondary"><X size={20} /></button>
        </div>
        <p className="text-sm text-secondary mb-4">Aluno: <strong>{aluno.nome}</strong></p>

        {!gerado ? (
          <>
            <p className="text-xs text-secondary mb-4">
              Cria um link pessoal que expira em 30 dias. Os pais preenchem os dados e tu revês antes de passarem para a ficha.
            </p>
            {temAtivo && (
              <p className="text-xs font-semibold text-warning mb-4">Já existe um link ativo para este aluno. Ao gerar um novo, o anterior deixa de funcionar.</p>
            )}
            <button type="button" onClick={gerar} disabled={aGerar || temAtivo === null} className="w-full min-h-11 bg-accent hover:bg-accent-hover text-on-accent rounded-lg font-medium text-xs flex items-center justify-center gap-2 disabled:opacity-60">
              {aGerar ? <Loader2 className="animate-spin" size={16} /> : <Link2 size={16} />}
              Gerar link
            </button>
          </>
        ) : (
          <div className="space-y-4">
            {gerado.substituiu_anterior && (
              <p className="text-xs font-semibold text-warning">O link anterior foi cancelado e substituído por este.</p>
            )}
            <p className="text-xs text-secondary">Expira em {fmt(gerado.expira_em)}. Este link só aparece agora: envia-o ou copia-o antes de fechar.</p>
            <input readOnly value={gerado.link} onFocus={(e) => e.currentTarget.select()} aria-label="Link da ficha" className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] text-xs tabular-nums" />
            <div className="grid grid-cols-1 gap-2">
              {gerado.whatsapp_url ? (
                <a href={gerado.whatsapp_url} target="_blank" rel="noopener noreferrer" className={BTN}><MessageCircle size={16} /> Enviar por WhatsApp</a>
              ) : (
                <p className="text-xs text-secondary">Sem telefone do encarregado na ficha: o WhatsApp não está disponível.</p>
              )}
              {gerado.tem_email ? (
                <button type="button" onClick={enviarEmail} disabled={aEnviarEmail} className={BTN}>
                  {aEnviarEmail ? <Loader2 className="animate-spin" size={16} /> : <Mail size={16} />} Enviar por email
                </button>
              ) : (
                <p className="text-xs text-secondary">Sem email do encarregado na ficha: o envio por email não está disponível.</p>
              )}
              <button type="button" onClick={copiar} className={BTN}><Copy size={16} /> Copiar link</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
