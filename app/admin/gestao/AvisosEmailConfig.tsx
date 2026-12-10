'use client';

import { useEffect, useRef, useState } from 'react';
import { Mail, Save, Loader2, Send } from 'lucide-react';

type Props = {
  showError: (msg: string) => void;
  showSuccess: (msg: string) => void;
};

// Avisos por email às famílias (config_centro: email_resposta, aviso_resumo_mes,
// aviso_lembrete_pagamento, lembrete_dias_antes). O envio corre no servidor.
export default function AvisosEmailConfig({ showError, showSuccess }: Props) {
  const [carregado, setCarregado] = useState(false);
  const [resumoMes, setResumoMes] = useState(false);
  const [lembrete, setLembrete] = useState(false);
  const [diasAntesTexto, setDiasAntesTexto] = useState('3');
  const [emailResposta, setEmailResposta] = useState('');
  const [diaLimite, setDiaLimite] = useState(8);
  const [salvando, setSalvando] = useState(false);
  const [enviandoTeste, setEnviandoTeste] = useState(false);
  const [erroCampos, setErroCampos] = useState<{ dias?: string; email?: string }>({});

  // showError muda de identidade a cada render do hook: guarda-se num ref.
  const erroRef = useRef(showError);
  useEffect(() => { erroRef.current = showError; });

  useEffect(() => {
    const carregar = async () => {
    try {
      const res = await fetch('/api/config-centro');
      if (!res.ok) {
        erroRef.current('Não foi possível carregar os avisos por email.');
        return;
      }
      const c = await res.json();
      setResumoMes(!!c.aviso_resumo_mes);
      setLembrete(!!c.aviso_lembrete_pagamento);
      setDiasAntesTexto(Number.isInteger(c.lembrete_dias_antes) ? String(c.lembrete_dias_antes) : '3');
      setEmailResposta(c.email_resposta || '');
      setDiaLimite(Number.isInteger(c.dia_limite_mensalidade) ? c.dia_limite_mensalidade : 8);
      setCarregado(true);
    } catch {
      erroRef.current('Não foi possível carregar os avisos por email.');
    }
    };
    carregar();
  }, []);

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroCampos({});
    const dias = Number(diasAntesTexto.trim());
    if (!Number.isInteger(dias) || dias < 1 || dias > 15) {
      setErroCampos({ dias: 'Indica um número de dias entre 1 e 15.' });
      return;
    }
    setSalvando(true);
    try {
      const res = await fetch('/api/config-centro', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aviso_resumo_mes: resumoMes,
          aviso_lembrete_pagamento: lembrete,
          lembrete_dias_antes: dias,
          email_resposta: emailResposta,
        }),
      });
      if (res.ok) {
        showSuccess('Avisos por email guardados.');
      } else {
        const body = await res.json().catch(() => ({}));
        setErroCampos({ dias: body?.fieldErrors?.lembrete_dias_antes, email: body?.fieldErrors?.email_resposta });
        if (!body?.fieldErrors) showError(body?.error || `Erro ao guardar (${res.status}).`);
      }
    } catch {
      showError('Erro de rede ao guardar os avisos.');
    } finally {
      setSalvando(false);
    }
  };

  const enviarTeste = async () => {
    setEnviandoTeste(true);
    try {
      const res = await fetch('/api/admin/email-teste', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (res.ok) showSuccess('Email de teste enviado para a tua conta.');
      else showError(body?.error || `Erro ao enviar o teste (${res.status}).`);
    } catch {
      showError('Erro de rede ao enviar o teste.');
    } finally {
      setEnviandoTeste(false);
    }
  };

  const dias = Number(diasAntesTexto);
  const diaEnvio = Number.isInteger(dias) ? diaLimite - dias : NaN;
  const lembreteSemDia = lembrete && Number.isFinite(diaEnvio) && diaEnvio < 1;

  return (
    <section className="bg-surface border border-border/60 p-6 md:p-8 rounded-2xl shadow-sm backdrop-blur-sm">
      <div className="flex items-center gap-3 mb-6">
        <div className="p-3 bg-accent-soft rounded-2xl text-accent">
          <Mail size={24} />
        </div>
        <h3 className="text-primary font-bold text-base">Avisos por email</h3>
      </div>

      {!carregado ? (
        <Loader2 className="animate-spin text-muted" size={20} />
      ) : (
        <form onSubmit={guardar} className="space-y-5">
          <p className="text-[11px] text-muted">
            Os emails vão para o email do encarregado indicado na ficha do aluno. Levam só o primeiro nome do aluno, o mês e um link para a área dos encarregados; nunca valores.
          </p>

          <label className="flex items-start gap-3 min-h-11 cursor-pointer">
            <input type="checkbox" checked={resumoMes} onChange={(e) => setResumoMes(e.target.checked)} className="mt-1 h-5 w-5 accent-accent" />
            <span>
              <span className="block text-sm font-bold text-primary">Resumo do mês</span>
              <span className="block text-[11px] text-muted">No dia 1, avisa que o resumo do mês anterior já está disponível.</span>
            </span>
          </label>

          <label className="flex items-start gap-3 min-h-11 cursor-pointer">
            <input type="checkbox" checked={lembrete} onChange={(e) => setLembrete(e.target.checked)} className="mt-1 h-5 w-5 accent-accent" />
            <span>
              <span className="block text-sm font-bold text-primary">Lembrete de pagamento</span>
              <span className="block text-[11px] text-muted">Só é enviado às famílias que ainda têm algo por pagar nesse mês.</span>
            </span>
          </label>

          <div className="space-y-1 max-w-xs">
            <label htmlFor="lembrete-dias" className="text-[10px] font-black text-muted uppercase ml-1">Dias antes do dia limite</label>
            <input
              id="lembrete-dias"
              type="number"
              min={1}
              max={15}
              value={diasAntesTexto}
              onChange={(e) => setDiasAntesTexto(e.target.value)}
              className="w-full bg-page/50 border border-border p-3 rounded-2xl font-bold text-sm focus:border-accent outline-none transition-all"
            />
            <p className="text-[10px] text-muted">
              Dia limite atual: {diaLimite}.
              {Number.isFinite(diaEnvio) && diaEnvio >= 1 ? ` O lembrete sai no dia ${diaEnvio} de cada mês.` : ''}
            </p>
            {lembreteSemDia && (
              <p className="text-warning text-[11px] font-bold">Com estes valores o lembrete cairia antes do dia 1 e não seria enviado. Diminui os dias.</p>
            )}
            {erroCampos.dias && <p className="text-danger text-[11px] font-bold">{erroCampos.dias}</p>}
          </div>

          <div className="space-y-1">
            <label htmlFor="email-resposta" className="text-[10px] font-black text-muted uppercase ml-1">Email de resposta do centro</label>
            <input
              id="email-resposta"
              type="email"
              value={emailResposta}
              onChange={(e) => setEmailResposta(e.target.value)}
              placeholder="secretaria@centro.pt"
              className="w-full bg-page/50 border border-border p-3 rounded-2xl font-bold text-sm focus:border-accent outline-none transition-all"
            />
            <p className="text-[10px] text-muted">Quando a família responde ao email, a resposta chega aqui. Vazio = sem resposta possível.</p>
            {erroCampos.email && <p className="text-danger text-[11px] font-bold">{erroCampos.email}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={salvando}
              className="shrink-0 min-h-11 px-5 rounded-xl font-black text-xs flex items-center justify-center gap-2 transition-all active:scale-95 bg-accent hover:bg-accent-hover text-on-accent disabled:opacity-60"
            >
              {salvando ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />}
              Guardar
            </button>
            <button
              type="button"
              onClick={enviarTeste}
              disabled={enviandoTeste}
              className="shrink-0 min-h-11 px-5 rounded-xl font-black text-xs flex items-center justify-center gap-2 transition-all active:scale-95 border border-border text-primary hover:bg-page/50 disabled:opacity-60"
            >
              {enviandoTeste ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />}
              Enviar email de teste para mim
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
