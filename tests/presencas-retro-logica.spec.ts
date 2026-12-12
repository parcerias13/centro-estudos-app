import { test, expect } from '@playwright/test';
import {
  somarDias, limitesRetro, validarDiaRetro, validarHoras, instantesRetro, diaSemanaDeData, mesAfetado,
  HORA_ENTRADA_PADRAO, HORA_SAIDA_PADRAO,
} from '@/lib/presencasRetro';
import { dataLisboaDe, horaLisboaDe } from '@/lib/dataLisboa';

// Lógica pura das presenças retroativas — datas fixas, sem relógio nem Supabase.

test.describe('presenças retroativas — lógica pura', () => {
  test('somarDias atravessa meses e anos', () => {
    expect(somarDias('2027-01-02', -2)).toBe('2026-12-31');
    expect(somarDias('2027-03-01', -1)).toBe('2027-02-28');
    expect(somarDias('2028-03-01', -1)).toBe('2028-02-29');
  });

  test('limites: de hoje−7 a hoje', () => {
    expect(limitesRetro('2026-12-12')).toEqual({ min: '2026-12-05', max: '2026-12-12' });
    expect(limitesRetro('2027-01-03')).toEqual({ min: '2026-12-27', max: '2027-01-03' });
  });

  test('validarDiaRetro: aceita hoje−7…hoje, recusa futuro e hoje−8', () => {
    const hoje = '2026-12-12';
    expect(validarDiaRetro('2026-12-12', hoje)).toBeNull();
    expect(validarDiaRetro('2026-12-05', hoje)).toBeNull();
    expect(validarDiaRetro('2026-12-04', hoje)).toMatch(/últimos 7 dias/);
    expect(validarDiaRetro('2026-12-13', hoje)).toMatch(/futuro/);
    expect(validarDiaRetro('', hoje)).toMatch(/válido/);
  });

  test('validarHoras', () => {
    expect(validarHoras('14:30', '16:30')).toBeNull();
    expect(validarHoras('16:30', '16:30')).toMatch(/depois/);
    expect(validarHoras('17:00', '16:30')).toMatch(/depois/);
    expect(validarHoras('', '16:30')).toMatch(/Indica/);
  });

  test('instantesRetro: horas de Lisboa no mesmo dia, no verão e no inverno', () => {
    for (const dia of ['2026-12-11', '2026-07-10', '2027-03-26', '2027-10-29']) {
      const { entrada, saida } = instantesRetro(dia, HORA_ENTRADA_PADRAO, HORA_SAIDA_PADRAO);
      expect(dataLisboaDe(entrada)).toBe(dia);
      expect(dataLisboaDe(saida)).toBe(dia);
      expect(horaLisboaDe(entrada)).toBe('14:30');
      expect(horaLisboaDe(saida)).toBe('16:30');
    }
  });

  test('diaSemanaDeData', () => {
    expect(diaSemanaDeData('2026-12-10')).toBe(4); // quinta
    expect(diaSemanaDeData('2026-12-13')).toBe(0); // domingo
  });

  test('mesAfetado: só quando não é o mês corrente (2 jan a corrigir 31 dez)', () => {
    expect(mesAfetado('2026-12-31', '2027-01-02')).toBe('dezembro de 2026');
    expect(mesAfetado('2026-12-05', '2026-12-12')).toBeNull();
    expect(mesAfetado('2026-11-30', '2026-12-04')).toBe('novembro de 2026');
  });
});
