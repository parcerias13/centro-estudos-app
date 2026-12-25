'use client';

import { useState } from 'react';
import { X, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatarEuro } from '@/lib/ajusteMensalidade';
import { lerValorDigitado, valorParaCampo } from '@/lib/moeda';

interface Props {
  mensalidadeId: string;
  /** Por defeito ajusta a mensalidade; 'ajustar_joia' ajusta uma jóia (mesma janela). */
  funcao?: 'ajustar_mensalidade' | 'ajustar_joia';
  nome: string;
  valorAtual: number;
  valorFicha: number | null;
  onClose: () => void;
  onConcluido: (r: { valor_antes: number; valor_depois: number }) => void;
}

// Janela dentro da app (sem prompt/confirm). As mensagens de erro vêm da
// função ajustar_mensalidade já em português e mostram-se tal como vêm.
export default function AjustarMensalidadeModal({ mensalidadeId, funcao = 'ajustar_mensalidade', nome, valorAtual, valorFicha, onClose, onConcluido }: Props) {
  const [valor, setValor] = useState('');
  const [motivo, setMotivo] = useState('');
  const [aEnviar, setAEnviar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const confirmar = async () => {
    setErro(null);
    const numero = lerValorDigitado(valor);
    if (numero === null || Number.isNaN(numero)) {
      setErro('Indica o novo valor da mensalidade.');
      return;
    }
    setAEnviar(true);
    const parametros = funcao === 'ajustar_joia'
      ? { p_joia: mensalidadeId, p_valor: numero, p_motivo: motivo }
      : { p_mensalidade: mensalidadeId, p_valor: numero, p_motivo: motivo };
    const { data, error } = await supabase.rpc(funcao, parametros);
    setAEnviar(false);
    if (error) {
      setErro(error.message);
      return;
    }
    const r = data as { valor_antes: number; valor_depois: number };
    onConcluido({ valor_antes: Number(r.valor_antes), valor_depois: Number(r.valor_depois) });
  };

  return (
    <div className="fixed inset-0 bg-primary/40 z-[100] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={funcao === 'ajustar_joia' ? 'Ajustar jóia' : 'Ajustar mensalidade'}>
      <div className="bg-surface border border-border rounded-[10px] p-6 w-full max-w-md space-y-5 shadow-[0_8px_24px_rgba(36,31,24,0.12)]">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-serif font-semibold text-[21px]">{funcao === 'ajustar_joia' ? 'Ajustar jóia de inscrição' : 'Ajustar mensalidade'}: {nome}</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="p-2 -m-2 text-secondary hover:text-primary min-h-11 min-w-11 flex items-center justify-center"><X size={18} /></button>
        </div>

        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div className="bg-page border border-border rounded-[10px] p-3">
            <dt className="text-[13px] font-normal text-secondary">Valor atual do mês</dt>
            <dd data-testid="ajuste-valor-atual" className="tabular-nums font-semibold text-primary">{formatarEuro(valorAtual)}</dd>
          </div>
          <div className="bg-page border border-border rounded-[10px] p-3">
            <dt className="text-[13px] font-normal text-secondary">{funcao === 'ajustar_joia' ? 'Valor do centro' : 'Valor da ficha'}</dt>
            <dd data-testid="ajuste-valor-ficha" className="tabular-nums font-semibold text-primary">{valorFicha === null ? '—' : formatarEuro(valorFicha)}</dd>
          </div>
        </dl>
        <p className="text-xs text-secondary">
          {funcao === 'ajustar_joia' ? 'Põe 0 para isentar o aluno da jóia.' : 'O ajuste muda só este mês. Os meses seguintes continuam a sair com o valor da ficha.'}
        </p>

        <div className="space-y-2">
          <label htmlFor="ajuste-valor" className="text-[13px] font-normal text-secondary">Novo valor (€)</label>
          <input id="ajuste-valor" type="text" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)}
            onBlur={() => { const v = lerValorDigitado(valor); if (v !== null && !Number.isNaN(v)) setValor(valorParaCampo(v)); }} placeholder={valorParaCampo(valorAtual) || '0,00'}
            className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent tabular-nums" />
        </div>
        <div className="space-y-2">
          <label htmlFor="ajuste-motivo" className="text-[13px] font-normal text-secondary">Motivo (obrigatório)</label>
          <textarea id="ajuste-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} maxLength={400}
            className="w-full bg-surface border border-field-border p-3 rounded-lg focus:border-accent" />
        </div>

        {erro && <p role="alert" data-testid="ajuste-erro" className="text-sm font-semibold text-danger bg-danger-bg border border-danger/30 rounded-[10px] px-3 py-2">{erro}</p>}

        <div className="flex gap-3 justify-end">
          <button type="button" onClick={onClose} className="px-5 py-3 min-h-11 rounded-lg border border-field-border text-secondary font-medium text-sm">Cancelar</button>
          <button type="button" onClick={confirmar} disabled={aEnviar} className="px-5 py-3 min-h-11 rounded-lg bg-accent text-on-accent font-medium text-sm flex items-center gap-2 disabled:opacity-50">
            {aEnviar && <Loader2 size={16} className="animate-spin" />}
            Guardar ajuste
          </button>
        </div>
      </div>
    </div>
  );
}
