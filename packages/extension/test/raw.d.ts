// Importação de arquivo como texto (recurso do Vite, usado pelo vitest): `import src from '../src/x.ts?raw'`.
declare module '*?raw' {
  const content: string;
  export default content;
}
