'use client';

import { pl } from '@/lib/plural';
import { useEffect, useState } from 'react';
import { X, Loader2, AlertTriangle } from 'lucide-react';
import { chamarEstadoAluno, type AcaoEstadoAluno, type PrevisaoEstado, type RespostaEstado } from '@/lib/estadoAluno';
import { formatarMoeda } from '@/lib/moeda';

const NOMES_MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

type AcaoModal = Exclude<AcaoEstadoAluno, 'previsao'>;

interface Props {
  aluno: { id: string; nome: string };
  acao: AcaoModal;
  role: string | null;
  onClose: () => void;
  onConcluido: (resposta: RespostaEstado, acao: AcaoModal) => void;
  onErro: (mensagem: string) => void;
}

const TITULOS: Record<AcaoModal, string> = {
  desativar: 'Desativar aluno',
  reativar: 'Reativar aluno',
  apagar: 'Apagar aluno',
  recuperar: 'Recuperar aluno',
  limpar: 'Limpar dados do aluno',
};

// Confirmação dentro da app (sem confirm() nativo) para todas as mudanças de
// estado. Desativar/apagar mostram a previsão do servidor (mensalidade por
// pagar, séries, sessões futuras); limpar pede o nome escrito.
export default function EstadoAlunoModal({ aluno, acao, role, onClose, onConcluido, onErro }: Props) {
  const [previsao, setPrevisao] = useState<PrevisaoEstado | null>(null);
  const [carregando, setCarregando] = useState(acao === 'desativar' || acao === 'apagar');
  const [mensalidade, setMensalidade] = useState<'anular' | 'manter'>('manter');
  const [nomeEscrito, setNomeEscrito] = useState('');
  const [aEnviar, setAEnviar] = useState(false);

  useEffect(() => {
    if (acao !== 'desativar' && acao !== 'apagar') return;
    let ativo = true;
    chamarEstadoAluno('previsao', aluno.id).then((r) => {
      if (!ativo) return;
      if (r.error) onErro(r.error);
      setPrevisao(r.previsao ?? null);
      setCarregando(false);
    });
    return () => { ativo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pend = previsao?.mensalidadePendente ?? null;
  const podeEscolherMensalidade = role !== 'professor' && !!pend;
  const confirmarDesativado = acao === 'limpar' && nomeEscrito.trim() !== aluno.nome.trim();

  const confirmar = async () => {
    setAEnviar(true);
    const resposta = await chamarEstadoAluno(acao, aluno.id, {
      ...(podeEscolherMensalidade ? { mensalidade } : {}),
      ...(acao === 'limpar' ? { confirmarNome: nomeEscrito } : {}),
    });
    setAEnviar(false);
    if (resposta.error) {
      onErro(resposta.error);
      return;
    }
    onConcluido(resposta, acao);
  };

  return (
    <div className="fixed inset-0 bg-primary/40 z-[100] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={TITULOS[acao]}>
      <div className="bg-surface border border-border rounded-[10px] p-6 w-full max-w-md space-y-5 shadow-[0_8px_24px_rgba(36,31,24,0.12)]">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-serif font-semibold text-[21px]">{TITULOS[acao]}: {aluno.nome}</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="p-2 -m-2 text-secondary hover:text-primary min-h-11 min-w-11 flex items-center justify-center"><X size={18} /></button>
        </div>

        {carregando ? (
          <div className="flex justify-center py-6"><Loader2 className="animate-spin text-accent" /></div>
        ) : (
          <div className="space-y-4 text-sm text-secondary">
            {acao === 'desativar' && <p>O aluno deixa de entrar na app (e a família também). O histórico fica guardado e pode ser reativado mais tarde.</p>}
            {acao === 'apagar' && <p>O aluno deixa de aparecer em listas e pesquisas e deixa de entrar na app. O histórico fica guardado e a direção pode recuperá-lo.</p>}
            {acao === 'reativar' && <p>O aluno volta a poder entrar na app. As explicações fixas que foram retiradas ao desativar <strong>não</strong> são repostas.</p>}
            {acao === 'recuperar' && <p>O aluno volta à lista como <strong>inativo</strong>. Depois podes reativá-lo.</p>}
            {acao === 'limpar' && (
              <div className="space-y-3">
                <p>Isto é <strong>definitivo</strong>. Sem histórico, o aluno é apagado por completo (ficha, conta de login, fotografia e ficheiros). Com histórico, apaga-se a conta de login, o código dos encarregados, a fotografia e os ficheiros; ficam o nome, a faturação e o histórico.</p>
                <label className="block text-[13px] font-normal text-secondary">Escreve o nome do aluno para confirmar</label>
                <input
                  type="text"
                  value={nomeEscrito}
                  onChange={(e) => setNomeEscrito(e.target.value)}
                  placeholder={aluno.nome}
                  aria-label="Nome do aluno para confirmar"
                  className="w-full bg-surface border border-field-border min-h-11 px-3 rounded-lg text-[15px] focus:border-accent"
                />
              </div>
            )}

            {(acao === 'desativar' || acao === 'apagar') && previsao && (previsao.seriesAfetadas > 0 || previsao.sessoesFuturas > 0) && (
              <p className="flex items-start gap-2 bg-warning-bg border border-warning/20 rounded-[10px] px-3 py-2 text-warning font-semibold">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                Sai de {previsao.seriesAfetadas} {pl(previsao.seriesAfetadas, 'explicação fixa', 'explicações fixas')} e de {previsao.sessoesFuturas} {pl(previsao.sessoesFuturas, 'sessão futura', 'sessões futuras')}. Sessões já dadas ficam.
              </p>
            )}

            {podeEscolherMensalidade && pend && (
              <fieldset className="space-y-2">
                <legend className="font-semibold text-primary mb-1">
                  Anular a mensalidade de {NOMES_MESES[pend.mes - 1]} ({formatarMoeda(pend.valor)})?
                </legend>
                <label className="flex items-center gap-2 min-h-11 cursor-pointer">
                  <input type="radio" name="mensalidade" checked={mensalidade === 'anular'} onChange={() => setMensalidade('anular')} />
                  Anular (apaga a linha por pagar)
                </label>
                <label className="flex items-center gap-2 min-h-11 cursor-pointer">
                  <input type="radio" name="mensalidade" checked={mensalidade === 'manter'} onChange={() => setMensalidade('manter')} />
                  Manter por cobrar
                </label>
              </fieldset>
            )}
          </div>
        )}

        <div className="flex gap-3 justify-end">
          <button type="button" onClick={onClose} className="px-5 py-3 min-h-11 rounded-lg border border-field-border text-secondary font-medium text-sm">Cancelar</button>
          <button
            type="button"
            onClick={confirmar}
            disabled={carregando || aEnviar || confirmarDesativado}
            className={`px-5 py-3 min-h-11 rounded-lg font-medium text-sm flex items-center gap-2 disabled:opacity-50 ${acao === 'apagar' || acao === 'limpar' ? 'bg-danger text-on-danger' : 'bg-accent text-on-accent'}`}
          >
            {aEnviar && <Loader2 size={16} className="animate-spin" />}
            Confirmar
          </button>
        </div>
      </div>
    </div>
  );
}
