import { test, expect } from '@playwright/test';
import {
  validarPrecoFerias, validarPeriodo, periodosSobrepostos, diaEmFerias, diasDoPeriodo,
  avisoValorMudou, textoDias, textoDiasExtra, totaisFerias,
} from '../lib/feriasLogica';
import { calcularResumoExtrato } from '../lib/extrato';

// Funções puras das férias — sem BD, sem rede, sem depender do dia de hoje.

test.describe('férias — lógica pura', () => {
  test('preço: vazio = sem preço; 0 a 10000 com 2 casas', () => {
    expect(validarPrecoFerias('')).toEqual({ ok: true, valor: null });
    expect(validarPrecoFerias(null)).toEqual({ ok: true, valor: null });
    expect(validarPrecoFerias(0)).toEqual({ ok: true, valor: 0 });
    expect(validarPrecoFerias(20)).toEqual({ ok: true, valor: 20 });
    expect(validarPrecoFerias('15,5')).toEqual({ ok: true, valor: 15.5 });
    expect(validarPrecoFerias(10000)).toEqual({ ok: true, valor: 10000 });
    for (const mau of [-1, 10000.01, 'abc', 1.234, true]) expect(validarPrecoFerias(mau).ok).toBe(false);
  });

  test('período: nome, datas, fim >= início e no máximo 120 dias', () => {
    expect(diasDoPeriodo('2025-12-01', '2025-12-01')).toBe(1);
    expect(diasDoPeriodo('2025-12-20', '2026-01-05')).toBe(17);
    expect(validarPeriodo({ nome: 'Natal', inicio: '2025-12-20', fim: '2026-01-05' })).toBeNull();
    expect(validarPeriodo({ nome: ' ', inicio: '2025-12-20', fim: '2026-01-05' })).toMatch(/nome/i);
    expect(validarPeriodo({ nome: 'X', inicio: '', fim: '2026-01-05' })).toMatch(/início/i);
    expect(validarPeriodo({ nome: 'X', inicio: '2026-01-05', fim: '2026-01-04' })).toMatch(/antes/i);
    expect(validarPeriodo({ nome: 'X', inicio: '2026-01-01', fim: '2026-04-30' })).toBeNull(); // 120 dias
    expect(validarPeriodo({ nome: 'X', inicio: '2026-01-01', fim: '2026-05-01' })).toMatch(/120/);
  });

  test('sobreposição (datas inclusivas) e dia em férias', () => {
    const a = { id: 'a', nome: 'A', inicio: '2026-07-01', fim: '2026-07-10' };
    const b = { id: 'b', nome: 'B', inicio: '2026-07-10', fim: '2026-07-20' };
    const c = { id: 'c', nome: 'C', inicio: '2026-07-21', fim: '2026-08-01' };
    expect(periodosSobrepostos([a, b, c]).map(([x, y]) => x.id + y.id)).toEqual(['ab']);
    expect(periodosSobrepostos([a, c])).toEqual([]);
    expect(diaEmFerias('2026-07-10', [a])).toBe(true);
    expect(diaEmFerias('2026-07-11', [a])).toBe(false);
  });

  test('aviso quando o valor muda depois de pago, totais e extrato', () => {
    expect(avisoValorMudou(true, 60, 80)).toBe('Pago 60,00 €, valor atual 80,00 €');
    expect(avisoValorMudou(true, 60, 60)).toBeNull();
    expect(avisoValorMudou(false, 60, 80)).toBeNull();
    expect(avisoValorMudou(true, null, 80)).toBeNull();
    expect(textoDias(1)).toBe('1 dia');
    expect(textoDias(3)).toBe('3 dias');
    expect(textoDiasExtra(1)).toBe('1 dia extra');
    expect(textoDiasExtra(2)).toBe('2 dias extra');
    expect(totaisFerias(
      { a: { valor: 60 }, b: { valor: 70 }, c: { valor: 20 } },
      { a: { pago: true, valorPago: 50 }, b: { pago: true, valorPago: null }, c: { pago: false, valorPago: null } },
    )).toEqual({ esperado: 150, pago: 120 });
    expect(calcularResumoExtrato(115, [], [], 100, 60).totalGeral).toBe(275);
    expect(calcularResumoExtrato(115, [], [], 100).totalFerias).toBe(0);
  });
});
