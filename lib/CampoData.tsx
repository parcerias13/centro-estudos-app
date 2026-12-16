'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Campo de data da app: mostra e aceita dd/mm/aaaa (ou mm/aaaa com tipo="mes"),
 * igual em Safari, Chrome, telemóvel e computador. O valor que sai (onChange) e
 * que entra (value/defaultValue/min/max) continua em ISO: «yyyy-MM-dd» ou «yyyy-MM».
 * Aceita também ISO escrito à mão. Tem um calendário em português ao lado; ao tocar
 * no mês e ano do calendário abre-se a lista de anos e depois a de meses (datas de nascimento).
 *
 * Substituto direto de <input type="date"|"month">: `onChange` recebe `{ target: { value } }`.
 * Só emite quando a data está completa e é válida (ou quando o campo é limpo → '').
 */
type Tipo = 'dia' | 'mes';

export interface CampoDataProps {
  tipo?: Tipo;
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  className?: string;
  onChange?: (e: { target: { value: string } }) => void;
  'aria-label'?: string;
  'data-testid'?: string;
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MESES_CURTOS = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];
const DIAS_SEMANA = ['seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.', 'dom.'];

const p2 = (n: number) => String(n).padStart(2, '0');
const diasNoMes = (a: number, m: number) => new Date(Date.UTC(a, m, 0)).getUTCDate();

/** ISO → texto mostrado. */
export function isoParaTexto(iso: string, tipo: Tipo = 'dia'): string {
  if (tipo === 'mes') {
    const m = /^(\d{4})-(\d{2})/.exec(iso || '');
    return m ? `${m[2]}/${m[1]}` : '';
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Texto escrito → ISO, ou null se incompleto/inválido. */
export function textoParaIso(texto: string, tipo: Tipo = 'dia'): string | null {
  const t = texto.trim();
  if (tipo === 'mes') {
    let a: number, m: number;
    let r = /^(\d{4})-(\d{2})$/.exec(t);
    if (r) { a = +r[1]; m = +r[2]; }
    else if ((r = /^(\d{1,2})\/(\d{4})$/.exec(t))) { m = +r[1]; a = +r[2]; }
    else return null;
    return m >= 1 && m <= 12 && a >= 1900 && a <= 2200 ? `${a}-${p2(m)}` : null;
  }
  let a: number, m: number, d: number;
  let r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (r) { a = +r[1]; m = +r[2]; d = +r[3]; }
  else if ((r = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t))) { d = +r[1]; m = +r[2]; a = +r[3]; }
  else return null;
  if (m < 1 || m > 12 || a < 1900 || a > 2200 || d < 1 || d > diasNoMes(a, m)) return null;
  return `${a}-${p2(m)}-${p2(d)}`;
}

/** Máscara enquanto escreve: só dígitos, com as barras postas. */
function mascara(bruto: string, tipo: Tipo): string {
  if (/^\d{4}-/.test(bruto.trim())) return bruto.trim().slice(0, tipo === 'mes' ? 7 : 10); // ISO escrito/colado
  const d = bruto.replace(/\D/g, '').slice(0, tipo === 'mes' ? 6 : 8);
  if (tipo === 'mes') return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
  if (d.length > 4) return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
  if (d.length > 2) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return d;
}

export default function CampoData({
  tipo = 'dia', id, name, value, defaultValue, min, max, disabled, required, autoFocus, className = '', onChange,
  'aria-label': ariaLabel, 'data-testid': testId,
}: CampoDataProps) {
  const controlado = value !== undefined;
  const [interno, setInterno] = useState(defaultValue ?? '');
  const iso = controlado ? (value as string) : interno;
  const [texto, setTexto] = useState(isoParaTexto(iso, tipo));
  const [aberto, setAberto] = useState(false);
  const [alinharDireita, setAlinharDireita] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);
  const botaoRef = useRef<HTMLButtonElement>(null);
  const idDialogo = useId();

  // valor de fora mudou (e não é o que o texto já representa) → atualiza o texto
  useEffect(() => {
    if (textoParaIso(texto, tipo) !== iso) setTexto(isoParaTexto(iso, tipo));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iso, tipo]);

  // data completa escrita mas recusada por quem usa o campo (o valor não mudou): volta ao valor que ficou
  useEffect(() => {
    const t = textoParaIso(texto, tipo);
    if (t !== null && t !== iso) setTexto(isoParaTexto(iso, tipo));
  }, [texto, iso, tipo]);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent | TouchEvent) => {
      if (raiz.current && !raiz.current.contains(e.target as Node)) setAberto(false);
    };
    document.addEventListener('mousedown', fora);
    document.addEventListener('touchstart', fora);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('touchstart', fora); };
  }, [aberto]);

  const emitir = (novo: string) => {
    if (!controlado) setInterno(novo);
    onChange?.({ target: { value: novo } });
  };

  const aoEscrever = (bruto: string) => {
    const t = mascara(bruto, tipo);
    setTexto(t);
    if (t === '') { if (iso !== '') emitir(''); return; }
    const novo = textoParaIso(t, tipo);
    if (novo && novo !== iso) emitir(novo);
  };

  const aoSair = () => {
    // incompleto/inválido: volta ao último valor bom
    if (texto !== '' && textoParaIso(texto, tipo) === null) setTexto(isoParaTexto(iso, tipo));
  };

  const abrir = () => {
    if (disabled) return;
    const r = raiz.current?.getBoundingClientRect();
    setAlinharDireita(!!r && r.left + 296 > window.innerWidth - 8);
    setAberto((a) => !a);
  };

  const escolher = (novo: string) => {
    setTexto(isoParaTexto(novo, tipo));
    if (novo !== iso) emitir(novo);
    setAberto(false);
    botaoRef.current?.focus();
  };

  const invalido = texto !== '' && textoParaIso(texto, tipo) === null && texto.length >= (tipo === 'mes' ? 7 : 10);

  return (
    <div
      ref={raiz}
      className="relative"
      onKeyDown={(e) => { if (e.key === 'Escape' && aberto) { e.stopPropagation(); setAberto(false); botaoRef.current?.focus(); } }}
    >
      <input
        id={id}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={tipo === 'mes' ? 'mm/aaaa' : 'dd/mm/aaaa'}
        maxLength={10}
        value={texto}
        disabled={disabled}
        required={required}
        autoFocus={autoFocus}
        aria-label={ariaLabel}
        aria-invalid={invalido || undefined}
        data-testid={testId}
        data-valor-iso={iso}
        min={min}
        max={max}
        onChange={(e) => aoEscrever(e.target.value)}
        onBlur={aoSair}
        className={`${className} pr-12 tabular-nums`}
      />
      <button
        ref={botaoRef}
        type="button"
        disabled={disabled}
        onClick={abrir}
        aria-label={tipo === 'mes' ? 'Escolher o mês no calendário' : 'Escolher a data no calendário'}
        aria-haspopup="dialog"
        aria-expanded={aberto}
        className="absolute right-0 top-0 h-full min-w-11 flex items-center justify-center text-secondary rounded-lg transition-colors duration-150 hover:text-primary disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <CalendarDays size={18} />
      </button>
      {aberto && (
        <Calendario
          id={idDialogo}
          tipo={tipo}
          iso={iso}
          min={min}
          max={max}
          alinharDireita={alinharDireita}
          onEscolher={escolher}
          onLimpar={required ? undefined : () => { setTexto(''); if (iso !== '') emitir(''); setAberto(false); }}
        />
      )}
    </div>
  );
}

function Calendario({
  id, tipo, iso, min, max, alinharDireita, onEscolher, onLimpar,
}: {
  id: string; tipo: Tipo; iso: string; min?: string; max?: string; alinharDireita: boolean;
  onEscolher: (iso: string) => void; onLimpar?: () => void;
}) {
  const hojeIso = (() => {
    const partes = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const g = (t: string) => partes.find((p) => p.type === t)?.value ?? '';
    return `${g('year')}-${g('month')}-${g('day')}`;
  })();
  const base = /^\d{4}-\d{2}/.test(iso) ? iso : hojeIso;
  const [ano, setAno] = useState(+base.slice(0, 4));
  const [mes, setMes] = useState(+base.slice(5, 7)); // 1..12
  // 'normal' = dias (ou meses, em tipo="mes"); 'anos' = lista de anos; 'meses' = escolher o mês do ano escolhido
  const [vista, setVista] = useState<'normal' | 'anos' | 'meses'>('normal');
  const anoAtualRef = useRef<HTMLButtonElement>(null);
  const listaAnosRef = useRef<HTMLDivElement>(null);
  const anoMin = min && /^\d{4}/.test(min) ? +min.slice(0, 4) : 1900;
  const anoMax = max && /^\d{4}/.test(max) ? +max.slice(0, 4) : Math.max(+hojeIso.slice(0, 4) + 10, ano);
  const anos = Array.from({ length: Math.max(anoMax - anoMin + 1, 1) }, (_, i) => anoMin + i);

  // ao abrir a lista de anos, deixa o ano atual visível (sem mexer na página)
  useEffect(() => {
    if (vista !== 'anos') return;
    const lista = listaAnosRef.current;
    const botao = anoAtualRef.current;
    if (lista && botao) lista.scrollTop = Math.max(0, botao.offsetTop - lista.clientHeight / 2 + botao.clientHeight / 2);
  }, [vista]);

  const fora = (s: string) => (min ? s < min.slice(0, s.length) : false) || (max ? s > max.slice(0, s.length) : false);
  const classeNav = 'min-w-11 min-h-11 flex items-center justify-center rounded-lg text-secondary hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

  const irMes = (delta: number) => {
    const n = ano * 12 + (mes - 1) + delta;
    setAno(Math.floor(n / 12));
    setMes((n % 12) + 1);
  };

  // dias do mês, a semana começa à segunda
  const primeiro = new Date(Date.UTC(ano, mes - 1, 1)).getUTCDay(); // 0=dom
  const vazios = (primeiro + 6) % 7;
  const total = diasNoMes(ano, mes);
  const celulas: (number | null)[] = [...Array(vazios).fill(null), ...Array.from({ length: total }, (_, i) => i + 1)];

  return (
    <div
      id={id}
      role="dialog"
      aria-label={tipo === 'mes' ? 'Escolher o mês' : 'Escolher a data'}
      data-testid="campo-data-calendario"
      className={`absolute z-[70] top-full mt-2 w-[288px] max-w-[calc(100vw-16px)] bg-surface border border-border rounded-[10px] p-3 shadow-[0_8px_24px_rgba(36,31,24,0.12)] ${alinharDireita ? 'right-0' : 'left-0'}`}
    >
      <div className="flex items-center justify-between mb-2">
        <button type="button" onClick={() => (tipo === 'mes' || vista !== 'normal' ? setAno(ano - 1) : irMes(-1))} aria-label={tipo === 'mes' || vista !== 'normal' ? 'Ano anterior' : 'Mês anterior'} className={classeNav}><ChevronLeft size={18} /></button>
        <button
          type="button"
          onClick={() => setVista((v) => (v === 'normal' ? 'anos' : 'normal'))}
          aria-expanded={vista !== 'normal'}
          aria-label={vista === 'normal' ? 'Escolher o mês e o ano' : 'Voltar ao calendário'}
          data-testid="campo-data-titulo"
          className="min-h-11 px-3 flex items-center gap-1 rounded-lg font-serif font-semibold text-[16px] text-primary hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span aria-live="polite">
            {vista === 'anos' ? 'Escolhe o ano' : vista === 'meses' ? `Escolhe o mês de ${ano}` : tipo === 'mes' ? ano : `${MESES[mes - 1].charAt(0).toUpperCase()}${MESES[mes - 1].slice(1)} de ${ano}`}
          </span>
          <ChevronDown size={16} aria-hidden="true" className={vista === 'normal' ? '' : 'rotate-180'} />
        </button>
        <button type="button" onClick={() => (tipo === 'mes' || vista !== 'normal' ? setAno(ano + 1) : irMes(1))} aria-label={tipo === 'mes' || vista !== 'normal' ? 'Ano seguinte' : 'Mês seguinte'} className={classeNav}><ChevronRight size={18} /></button>
      </div>

      {vista === 'anos' ? (
        <div ref={listaAnosRef} data-testid="campo-data-anos" className="relative max-h-[232px] overflow-y-auto grid grid-cols-3 gap-1" role="listbox" aria-label="Anos">
          {anos.map((a) => {
            const atual = a === ano;
            const indisponivel = (min ? a < +min.slice(0, 4) : false) || (max ? a > +max.slice(0, 4) : false);
            return (
              <button
                key={a}
                ref={atual ? anoAtualRef : undefined}
                type="button"
                role="option"
                aria-selected={atual}
                disabled={indisponivel}
                onClick={() => { setAno(a); setVista(tipo === 'mes' ? 'normal' : 'meses'); }}
                className={`min-h-11 rounded-lg text-[14px] tabular-nums transition-colors duration-150 disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${atual ? 'bg-accent text-on-accent font-medium' : 'text-primary hover:bg-raised'}`}
              >
                {a}
              </button>
            );
          })}
        </div>
      ) : vista === 'meses' ? (
        <div className="grid grid-cols-3 gap-1" data-testid="campo-data-meses">
          {MESES_CURTOS.map((nome, i) => {
            const s = `${ano}-${p2(i + 1)}`;
            return (
              <button
                key={s}
                type="button"
                disabled={fora(s)}
                onClick={() => { setMes(i + 1); setVista('normal'); }}
                className={`min-h-11 rounded-lg text-[14px] transition-colors duration-150 disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${i + 1 === mes ? 'bg-accent text-on-accent font-medium' : 'text-primary hover:bg-raised'}`}
              >
                {nome}
              </button>
            );
          })}
        </div>
      ) : tipo === 'mes' ? (
        <div className="grid grid-cols-3 gap-1">
          {MESES_CURTOS.map((nome, i) => {
            const s = `${ano}-${p2(i + 1)}`;
            const sel = s === iso.slice(0, 7);
            return (
              <button
                key={s}
                type="button"
                disabled={fora(s)}
                onClick={() => onEscolher(s)}
                className={`min-h-11 rounded-lg text-[14px] transition-colors duration-150 disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${sel ? 'bg-accent text-on-accent font-medium' : 'text-primary hover:bg-raised'}`}
              >
                {nome}
              </button>
            );
          })}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-7 text-center text-[12px] text-secondary mb-1" aria-hidden="true">
            {DIAS_SEMANA.map((d) => <span key={d}>{d}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-y-0.5 text-center">
            {celulas.map((d, i) => {
              if (d === null) return <span key={`v${i}`} />;
              const s = `${ano}-${p2(mes)}-${p2(d)}`;
              const sel = s === iso;
              return (
                <button
                  key={s}
                  type="button"
                  disabled={fora(s)}
                  aria-pressed={sel}
                  aria-label={`${d} de ${MESES[mes - 1]} de ${ano}`}
                  onClick={() => onEscolher(s)}
                  className={`min-h-10 rounded-lg text-[14px] tabular-nums transition-colors duration-150 disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    sel ? 'bg-accent text-on-accent font-medium' : s === hojeIso ? 'bg-raised text-primary font-medium' : 'text-primary hover:bg-raised'
                  }`}
                >
                  {d}
                </button>
              );
            })}
          </div>
        </>
      )}

      <div className="mt-2 flex items-center justify-between">
        <button
          type="button"
          disabled={fora(tipo === 'mes' ? hojeIso.slice(0, 7) : hojeIso)}
          onClick={() => onEscolher(tipo === 'mes' ? hojeIso.slice(0, 7) : hojeIso)}
          className="min-h-11 px-3 text-[14px] text-accent font-medium rounded-lg hover:bg-raised disabled:opacity-30 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {tipo === 'mes' ? 'Este mês' : 'Hoje'}
        </button>
        {onLimpar && (
          <button type="button" onClick={onLimpar} className="min-h-11 px-3 text-[14px] text-secondary rounded-lg hover:bg-raised transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            Limpar
          </button>
        )}
      </div>
    </div>
  );
}
