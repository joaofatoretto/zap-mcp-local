import { runReportCli } from './report-cli';

// stdout é só do relatório (ou da mensagem de que foi gravado); os erros vão para o stderr, sem conteúdo.
process.exitCode = await runReportCli(process.argv.slice(2), process.env, {
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
});
