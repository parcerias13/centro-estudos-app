import dotenv from 'dotenv';

// Carrega .env.local ANTES de qualquer import que crie o cliente do Supabase
// (lib/supabase.ts lê process.env ao ser importado). Importar este ficheiro
// em PRIMEIRO lugar garante a ordem — um dotenv.config() solto no spec não,
// porque os imports são içados.
dotenv.config({ path: '.env.local' });
