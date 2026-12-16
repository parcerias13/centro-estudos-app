'use client';

import { useState } from 'react';
import { Loader2, CheckCircle2, Send } from 'lucide-react';
import CampoData from '@/lib/CampoData';

type Props = { token: string; centro: string; primeiroNome: string };

const CAMPO = 'w-full min-h-12 bg-surface border border-field-border px-3 rounded-lg text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
const ROTULO = 'block text-sm font-medium text-primary mb-1.5';

function Erro({ msg }: { msg?: string }) {
  return msg ? <p className="text-danger text-[13px] mt-1.5" role="alert">{msg}</p> : null;
}

export default function FichaForm({ token, centro, primeiroNome }: Props) {
  const [v, setV] = useState({
    email_encarregado: '', telemovel_encarregado: '', telefone_encarregado: '', nif_encarregado: '',
    morada_encarregado: '', data_nascimento: '', escola: '', turma: '',
  });
  const [saida, setSaida] = useState<'' | 'sim' | 'nao'>('');
  const [politica, setPolitica] = useState(false);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [aEnviar, setAEnviar] = useState(false);
  const [enviado, setEnviado] = useState(false);

  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErros({});
    setErroGeral(null);
    setAEnviar(true);
    try {
      const res = await fetch('/api/ficha/enviar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token, ...v,
          saida_autorizada: saida === '' ? null : saida === 'sim',
          politica_aceite: politica,
        }),
      });
      const corpo = await res.json().catch(() => ({}));
      if (res.ok) { setEnviado(true); return; }
      if (corpo?.fieldErrors) setErros(corpo.fieldErrors);
      setErroGeral(corpo?.error || 'Não foi possível enviar. Tente de novo.');
    } catch {
      setErroGeral('Sem ligação. Verifique a internet e tente de novo.');
    } finally {
      setAEnviar(false);
    }
  }

  if (enviado) {
    return (
      <main className="min-h-screen bg-page text-primary flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-surface border border-border rounded-[10px] p-8 text-center">
          <CheckCircle2 className="mx-auto mb-4 text-accent" size={40} />
          <h1 className="mb-2 font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Obrigado!</h1>
          <p className="text-secondary text-base">O centro vai rever os dados.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-page text-primary p-4 sm:p-6">
      <div className="max-w-xl mx-auto">
        <header className="mb-6 pt-2">
          <p className="text-[13px] font-normal text-secondary">{centro}</p>
          <h1 className="mt-1 font-serif font-semibold text-[30px] md:text-4xl tracking-[-0.015em] leading-[1.1]">Ficha de {primeiroNome}</h1>
          <p className="text-secondary text-sm mt-2">Preencha os dados abaixo. O centro vai rever a informação antes de a guardar.</p>
        </header>

        <form onSubmit={enviar} noValidate className="bg-surface border border-border rounded-[10px] p-5 sm:p-7 space-y-5">
          <div>
            <label htmlFor="f-email" className={ROTULO}>Email do encarregado *</label>
            <input id="f-email" type="email" inputMode="email" autoComplete="email" maxLength={254} value={v.email_encarregado} onChange={set('email_encarregado')} className={CAMPO} />
            <Erro msg={erros.email_encarregado} />
          </div>
          <div>
            <label htmlFor="f-telemovel" className={ROTULO}>Telemóvel do encarregado *</label>
            <input id="f-telemovel" type="tel" inputMode="tel" autoComplete="tel" maxLength={30} value={v.telemovel_encarregado} onChange={set('telemovel_encarregado')} className={CAMPO} />
            <Erro msg={erros.telemovel_encarregado} />
          </div>
          <div>
            <label htmlFor="f-telefone" className={ROTULO}>Outro telefone</label>
            <input id="f-telefone" type="tel" inputMode="tel" maxLength={30} value={v.telefone_encarregado} onChange={set('telefone_encarregado')} className={CAMPO} />
            <Erro msg={erros.telefone_encarregado} />
          </div>
          <div>
            <label htmlFor="f-nif" className={ROTULO}>NIF do encarregado</label>
            <input id="f-nif" type="text" inputMode="numeric" maxLength={20} value={v.nif_encarregado} onChange={set('nif_encarregado')} className={CAMPO} />
            <Erro msg={erros.nif_encarregado} />
          </div>
          <div>
            <label htmlFor="f-morada" className={ROTULO}>Morada para faturação</label>
            <input id="f-morada" type="text" autoComplete="street-address" maxLength={200} value={v.morada_encarregado} onChange={set('morada_encarregado')} className={CAMPO} />
            <Erro msg={erros.morada_encarregado} />
          </div>
          <div>
            <label htmlFor="f-nasc" className={ROTULO}>Data de nascimento do aluno</label>
            <CampoData id="f-nasc" value={v.data_nascimento} onChange={set('data_nascimento')} className={CAMPO} />
            <Erro msg={erros.data_nascimento} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            <div className="sm:col-span-2">
              <label htmlFor="f-escola" className={ROTULO}>Escola</label>
              <input id="f-escola" type="text" maxLength={120} value={v.escola} onChange={set('escola')} className={CAMPO} />
              <Erro msg={erros.escola} />
            </div>
            <div>
              <label htmlFor="f-turma" className={ROTULO}>Turma</label>
              <input id="f-turma" type="text" maxLength={20} value={v.turma} onChange={set('turma')} className={CAMPO} />
              <Erro msg={erros.turma} />
            </div>
          </div>

          <fieldset>
            <legend className={ROTULO}>O aluno pode sair sozinho do centro?</legend>
            <div className="flex gap-3">
              {([['sim', 'Sim'], ['nao', 'Não']] as const).map(([val, rot]) => (
                <label key={val} className={`flex-1 min-h-11 flex items-center justify-center gap-2 border rounded-lg cursor-pointer text-base font-medium ${saida === val ? 'border-accent bg-accent-soft' : 'border-field-border'}`}>
                  <input type="radio" name="saida" value={val} checked={saida === val} onChange={() => setSaida(val)} className="accent-accent" />
                  {rot}
                </label>
              ))}
            </div>
            <Erro msg={erros.saida_autorizada} />
          </fieldset>

          <div>
            <label className="flex items-start gap-3 min-h-11 cursor-pointer">
              <input type="checkbox" checked={politica} onChange={(e) => setPolitica(e.target.checked)} className="mt-1 h-5 w-5 accent-accent shrink-0" />
              <span className="text-sm">
                Li a política de privacidade do centro. *
                <span className="block text-[13px] text-secondary mt-1">O centro trata estes dados para gerir a frequência e a faturação do aluno.</span>
              </span>
            </label>
            <Erro msg={erros.politica_aceite} />
          </div>

          {erroGeral && <p className="text-danger text-sm font-medium" role="alert">{erroGeral}</p>}

          <button type="submit" disabled={aEnviar} className="w-full min-h-12 bg-accent hover:bg-accent-hover text-on-accent rounded-lg font-medium text-sm flex items-center justify-center gap-2 disabled:opacity-60">
            {aEnviar ? <Loader2 className="animate-spin" size={18} /> : <Send size={18} />}
            Enviar
          </button>
        </form>
      </div>
    </main>
  );
}
