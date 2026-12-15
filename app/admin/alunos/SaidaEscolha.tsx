'use client';

type Props = {
  valor: boolean | null;
  onChange: (valor: boolean) => void;
  erro?: boolean;
};

/**
 * Escolha obrigatória da saída do aluno: duas opções, nenhuma marcada à partida.
 * true = «Pode sair sozinho»; false = «Só sai acompanhado».
 */
export default function SaidaEscolha({ valor, onChange, erro }: Props) {
  const opcoes: { v: boolean; rotulo: string }[] = [
    { v: true, rotulo: 'Pode sair sozinho' },
    { v: false, rotulo: 'Só sai acompanhado' },
  ];
  return (
    <fieldset className={`bg-page p-5 rounded-[10px] border ${erro ? 'border-danger' : 'border-border'}`} data-testid="saida-escolha">
      <legend className="sr-only">Saída do aluno</legend>
      <p className="font-semibold text-sm">Saída do aluno <span className="text-danger" aria-hidden="true">*</span></p>
      <p className="text-[13px] text-secondary mb-3">Escolhe uma das opções para poderes gravar.</p>
      <div className="flex flex-col sm:flex-row gap-3" role="radiogroup" aria-required="true">
        {opcoes.map((o) => (
          <label
            key={String(o.v)}
            className={`flex-1 min-h-11 px-4 flex items-center gap-2.5 border rounded-lg cursor-pointer text-sm font-medium transition-colors duration-150 ${
              valor === o.v ? 'border-accent bg-accent-soft text-accent' : 'border-field-border bg-surface text-primary hover:bg-raised'
            }`}
          >
            <input
              type="radio"
              name="saida-aluno"
              checked={valor === o.v}
              onChange={() => onChange(o.v)}
              className="accent-accent"
            />
            {o.rotulo}
          </label>
        ))}
      </div>
      {erro && <p role="alert" className="text-danger text-sm font-medium mt-2">Escolhe se o aluno pode sair sozinho ou só acompanhado.</p>}
    </fieldset>
  );
}
