import { defineConfig } from 'vitest/config';

// Sessão 0.8: os testes usam relógio falso, então o prazo só existe para um laço sem fim não travar a suíte. Os 5 s padrão estouravam com a CPU
// ocupada por outras sessões (o jsdom fica várias vezes mais lento); o que cada teste garante não muda.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 30_000 } });
