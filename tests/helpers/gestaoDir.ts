import os from 'node:os';
import path from 'node:path';

// Pasta dos scripts de gestão de centros (novo-centro.mjs, apagar-centro.mjs, …).
// Um só sítio para todos os specs; sobrepõe-se com GESTAO_CENTROS_DIR.
export const GESTAO_DIR = process.env.GESTAO_CENTROS_DIR || path.join(os.homedir(), 'Documents', 'gestao-centros');
