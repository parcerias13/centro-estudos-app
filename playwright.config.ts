import { defineConfig } from '@playwright/test';

// A bateria corre SEMPRE em modo de teste de email: os emails vão para um
// ficheiro e o Resend nunca é chamado (lib/email/enviar.ts). Fixado aqui —
// não só "por omissão" — para uma variável herdada do terminal nunca o desligar.
// Vale para os workers (tests/ficha-link.spec.ts exige-o) e, via `webServer.env`,
// para o servidor arrancado pelo Playwright. Um servidor já em execução
// (reuseExistingServer) tem de ter sido arrancado com EMAIL_MODO_TESTE=1.
process.env.EMAIL_MODO_TESTE = '1';

// Testes de integração contra a app a sério (sessão real via /login), não
// contra funções isoladas — as rotas usam createServerClient + cookies(), que
// só existem dentro de um pedido HTTP real. `webServer` arranca "next start"
// (build de produção) antes dos testes e reaproveita um já em execução fora
// de CI, para não recompilar sempre.
export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
  fullyParallel: false,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:3000',
  },
  webServer: {
    command: 'npm run start',
    url: process.env.BASE_URL || 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: { EMAIL_MODO_TESTE: '1' },
  },
});
