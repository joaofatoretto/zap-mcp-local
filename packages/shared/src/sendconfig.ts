/**
 * Todas as variáveis do envio aprovado no painel (sessões 4.1 e 4.5), num lugar só: os tetos, as esperas, os intervalos, os prazos, a
 * fila e a trava de cliques do painel. O código da extensão, da bridge e do MCP usa só estas constantes (nenhum número solto para
 * essas coisas); um teste (packages/shared/test/sendconfig.test.ts) confere que os valores continuam sãos. Este arquivo não importa
 * nada (o index.ts o reexporta). Mudar um valor muda o comportamento de todo envio: rode os testes e confira os textos do painel,
 * que citam os números.
 */

// Tetos -------------------------------------------------------------------------
/**
 * Hora local (0 a 23, relógio do sistema) em que vira o "dia do envio" (decisão do usuário, sessão 4.5): às 8h, não à meia-noite;
 * antes disso ainda é o dia anterior. Vale para a contagem do teto do dia, para a virada que a janela da hora atravessa e para a
 * validade da aprovação (que vence na virada, inclusive a de um envio segurado pela hora). A regra mora numa função só, sendDay, em
 * packages/extension/src/sends.ts. Mudar move a virada para essa hora; 0 volta à meia-noite.
 */
export const SEND_DAY_START_HOUR = 8;
/**
 * Teto por dia, em CONVERSAS distintas (não em mensagens) por dia do envio (desde as SEND_DAY_START_HOUR): uma conversa que já recebeu
 * envio nesse dia não gasta outro. Conferido no service worker no ponto em que o send_draft é autorizado (SEND_DAILY_CAP); atingido, as
 * conversas novas não saem mais até a virada (os aprovados vencem na virada do dia do envio). Subir deixa sair mais conversas por dia; tem que ser >= SEND_HOURLY_CAP.
 */
export const SEND_DAILY_CAP = 50;
/**
 * Teto por hora, em conversas distintas numa janela móvel de SEND_HOUR_WINDOW_MS: uma conversa que já contou na janela não conta de
 * novo. Com a janela cheia, o agendador SEGURA (não falha) o envio para uma conversa nova até a mais antiga sair dela, e a autorização
 * confere de novo (SEND_HOURLY_CAP). Baixar deixa o ritmo mais lento entre conversas diferentes.
 */
export const SEND_HOURLY_CAP = 10;
/**
 * A janela móvel do teto por hora, em ms (60 min). Aumentar estica a janela (menos conversas por período). Decisões do usuário (sessão
 * 4.5): (1) a janela ATRAVESSA a virada do dia do envio (às SEND_DAY_START_HOUR): na virada só a contagem do dia zera, e os resumos dos últimos 60 min continuam valendo
 * para a hora (guardados à parte, só até saírem da janela); (3) uma mensagem para uma conversa que já contou na janela pode passar na
 * frente de um envio segurado pela hora.
 */
export const SEND_HOUR_WINDOW_MS = 60 * 60_000;
/**
 * Teto por dia de envios a NÚMEROS NOVOS (sessão 4.3: conversa nova com um número que não está nos contatos, newNumber), em mensagens
 * por dia do envio (vira às SEND_DAY_START_HOUR, como o teto por conversa), contado à parte no service worker (chrome.storage.local, newNumberSendCount) e conferido no authorize junto com os
 * tetos por conversa (que também valem para eles: a conversa é o número canônico). Atingido, os aprovados a número novo esperam (e
 * vencem na virada do dia do envio) e o send_draft é recusado (NEW_NUMBER_DAILY_CAP). Tem que ficar abaixo de SEND_DAILY_CAP. Sessão
 * 4.9: 10 (era 3; o usuário achou 3 apertado demais, 2026-12-22).
 */
export const NEW_NUMBER_DAILY_CAP = 10;

// Esperas e intervalos ------------------------------------------------------------
/**
 * Espera antes do primeiro envio, em ms, sorteada entre o mínimo e o máximo a cada aprovação (e depois de retomar a fila): é a janela
 * para o usuário cancelar em "Envios aprovados" depois do clique em "Enviar". Diminuir encurta o tempo para cancelar.
 */
export const SEND_FIRST_DELAY_MIN_MS = 6_000;
export const SEND_FIRST_DELAY_MAX_MS = 8_000;
/**
 * Intervalo entre o fim de um envio e o começo do próximo para uma conversa DIFERENTE, em ms, sorteado entre o mínimo e o máximo (ritmo
 * de pessoa). Diminuir deixa os envios entre conversas mais rápidos (e mais parecidos com robô).
 */
export const SEND_GAP_MIN_MS = 30_000;
export const SEND_GAP_MAX_MS = 90_000;
/**
 * Intervalo entre mensagens seguidas para a MESMA conversa, em ms, sorteado entre o mínimo e o máximo (sessão 4.5: como alguém que
 * manda duas ou três mensagens em sequência). Vale quando o próximo envio é da mesma conversa (mesma chatNameKey) que o último.
 */
export const SEND_SAME_CHAT_GAP_MIN_MS = 3_000;
export const SEND_SAME_CHAT_GAP_MAX_MS = 8_000;
/**
 * Sessão 4.13: quantas mensagens uma sequência tem no máximo (várias mensagens curtas para a mesma conversa, aprovadas com um clique). Os
 * textos juntos continuam limitados pelo tamanho de um rascunho só. Aumentar deixa mais mensagens saírem com um clique.
 */
export const SEQUENCE_MAX_MESSAGES = 6;
/**
 * Pausa entre uma mensagem de uma sequência e a seguinte, em ms: a parte fixa, sorteada entre o mínimo e o máximo. A digitação da seguinte
 * vem depois dela, no ritmo de sempre.
 */
export const SEQUENCE_PAUSE_MIN_MS = 1_500;
export const SEQUENCE_PAUSE_MAX_MS = 3_500;
/** A parte da pausa que cresce com a mensagem seguinte (quem escreve mais pensa mais), em ms por caractere: sai de metade a tudo isto. */
export const SEQUENCE_PAUSE_PER_CHAR_MS = 25;
/** O máximo da parte que cresce com o tamanho, em ms. */
export const SEQUENCE_PAUSE_EXTRA_MAX_MS = 5_000;
/**
 * No meio de uma sequência, sem vaga no limite de ritmo da bridge (nada foi aberto), a mensagem seguinte espera isto, em ms, e tenta de
 * novo, em vez de parar a sequência.
 */
export const SEQUENCE_RATE_WAIT_MS = 15_000;
/** Quantas vezes seguidas ela espera pelo limite de ritmo antes de a sequência parar. */
export const SEQUENCE_RATE_WAITS_MAX = 8;
/**
 * Validade de uma aprovação, em ms: passou disto (ou virou o dia do envio, às SEND_DAY_START_HOUR) sem a mensagem sair, o envio vence (SEND_EXPIRED) e não sai
 * mais; o usuário aprova de novo. Aumentar deixa aprovações antigas saírem mais tarde. Decisão do usuário (sessão 4.5, (2), ajustada na
 * revisão de segurança): a espera pelo teto por hora não gasta a validade: o prazo é max(aprovação, fim da última espera pela hora)
 * + este valor, sempre limitado pela virada do dia do envio (às SEND_DAY_START_HOUR). Outros atrasos (bridge caída, fila parada)
 * depois que a janela abriu continuam gastando o prazo.
 */
export const SEND_APPROVAL_TTL_MS = 60 * 60_000;

// Prazos -------------------------------------------------------------------------
/**
 * Prazo do send_draft no content script, em ms (conferências, pausa, Enter e confirmação), contado do começo; tem que ficar abaixo do
 * timeout de um RPC da bridge (REQUEST_TIMEOUT_MS, 30 s). Estourou antes do Enter, nada é enviado.
 */
export const SEND_DRAFT_DEADLINE_MS = 20_000;
/** Pausa de pessoa antes do Enter, em ms, sorteada entre o mínimo e o máximo (depois dela, tudo é conferido de novo). */
export const SEND_PAUSE_MIN_MS = 600;
export const SEND_PAUSE_MAX_MS = 1_600;
/** Intervalo entre as olhadas na tela depois do Enter, em ms (sorteado entre o mínimo e o máximo). */
export const SEND_POLL_MIN_MS = 150;
export const SEND_POLL_MAX_MS = 300;
/** Quanto espera a caixa de texto esvaziar depois do Enter, em ms; não esvaziou: SEND_NOT_CONFIRMED (não dá para saber se saiu). */
export const SEND_EMPTY_WAIT_MS = 5_000;
/** Quanto espera a mensagem enviada aparecer na conversa (a conferência, verified), em ms; não apareceu: verified false. */
export const SEND_VERIFY_WAIT_MS = 3_000;
/**
 * Quanto o service worker espera o resultado do fluxo de envio da bridge (send_approved_result), em ms: os passos somados, com folga.
 * A bridge espera cada RPC no máximo REQUEST_TIMEOUT_MS (30 s), menos o save_contact (SAVE_CONTACT_RPC_TIMEOUT_MS, 45 s), e o envio
 * faz no máximo FLOW_STEPS_BY_TOOL.send_approved (5) RPCs: 5 × 30 s = 150 s sem salvar contato; com o save_contact da sessão 4.4
 * (check_new_chat, open_number, type_draft, send_draft e save_contact), 4 × 30 s + 45 s = 165 s. Os dois com folga (60 s e 45 s).
 * Passou disto, o envio vira "não dá para saber se saiu" e a fila para. Baixar abaixo de 165 s corta envios com salvar contato.
 */
export const SEND_TIMEOUT_MS = 210_000;
/** Um 'sending' mais velho que isto (em ms) que não é deste service worker sobrou de um que morreu no meio: vira SEND_LOST. */
export const SEND_STALE_MS = SEND_TIMEOUT_MS + 60_000;

// Fila, agendador e painel ---------------------------------------------------------
/** Quantos envios aprovados a fila guarda no máximo (cheia: SEND_QUEUE_FULL, o botão Enviar desliga). */
export const SEND_QUEUE_MAX = 20;
/** O teto da espera de um timer do agendador, em ms: o alarme de 30 s também acorda, e um timer longo morre junto com o worker. */
export const SEND_TIMER_MAX_MS = 60_000;
/** Folga depois do instante pedido ao timer do agendador, em ms, para o relógio já ter passado dele quando o tick rodar. */
export const SEND_TIMER_SLACK_MS = 250;
/**
 * Trava de cliques do painel, em ms: depois de cada aprovação, os botões Enviar de TODOS os cartões ignoram cliques por este tempo (a
 * lista se redesenha e outro cartão pode parar debaixo do mouse). Diminuir aumenta o risco de um clique duplo aprovar o seguinte.
 */
export const SEND_CLICK_LOCK_MS = 800;

// Auto mode (sessão 4.20) ------------------------------------------------------------
/** Por quanto tempo o usuário pode ligar o auto mode no painel, em ms: 15 min, 30 min, 1 h, 2 h ou 4 h. Só estes valores são aceitos. */
export const AUTO_MODE_CHOICES_MS = [15 * 60_000, 30 * 60_000, 60 * 60_000, 2 * 60 * 60_000, 4 * 60 * 60_000] as const;
/** O tempo que vem escolhido. Aumentar deixa ligado por mais tempo quem não mexe na escolha. */
export const AUTO_MODE_DEFAULT_MS = 60 * 60_000;
/** O máximo de uma vez; um registro guardado com mais do que isto vale como desligado. */
export const AUTO_MODE_MAX_MS = 4 * 60 * 60_000;
/** Quantas conversas podem ter um nível (sempre permitir, confiança ou sempre pedir). */
export const AUTO_LEVELS_MAX = 200;

// Envio automático (sessão 4.21) ----------------------------------------------------------
/**
 * Espera antes de uma mensagem que sai sem clique, em ms, sorteada entre o mínimo e o máximo: a janela para o usuário ver e cancelar em "Envios
 * aprovados". Maior que a do clique (SEND_FIRST_DELAY_*), porque aqui ele não acabou de olhar o painel. Diminuir encurta o tempo para cancelar.
 */
export const AUTO_FIRST_DELAY_MIN_MS = 12_000;
export const AUTO_FIRST_DELAY_MAX_MS = 18_000;
/**
 * Mensagens que saem sem clique para a MESMA conversa numa janela móvel de SEND_HOUR_WINDOW_MS (cada mensagem de uma sequência conta uma). Os tetos
 * de cima contam conversas, e muitas mensagens para a mesma não gastavam nada. No teto, a conversa volta a pedir o clique.
 */
export const AUTO_CHAT_HOURLY_CAP = 15;
/** O mesmo, somando todas as conversas. Tem que ser >= AUTO_CHAT_HOURLY_CAP. */
export const AUTO_HOURLY_CAP = 40;
/**
 * Quantas propostas seguidas saem sem clique para uma conversa sem o usuário aprovar nenhuma dela: dois robôs respondendo um ao outro param aqui, em
 * qualquer ritmo. Um clique dele em Enviar nessa conversa recomeça a conta. Aumentar deixa uma conversa de robôs durar mais.
 */
export const AUTO_STREAK_MAX = 10;
/** A conta de cima também recomeça depois deste tempo sem nenhuma saída sem clique para a conversa, em ms. */
export const AUTO_STREAK_RESET_MS = 6 * 60 * 60_000;
/**
 * Depois que o agente lê, lista ou para de escutar conversas fora das liberadas, por quanto tempo, em ms, as de Confiança voltam a pedir o clique: o
 * que um estranho escreveu continua com ele. Vale também para "não dá para saber" (a extensão acabou de reiniciar). Diminuir protege menos.
 */
export const AUTO_EXPOSURE_MS = 30 * 60_000;
/** Quantas mensagens sem clique esperam na fila de envios ao mesmo tempo: menos que SEND_QUEUE_MAX, para sempre sobrar lugar às do clique. */
export const AUTO_QUEUE_MAX = 10;
/** Uma mensagem sem clique que não conseguiu sair neste tempo, em ms (fila parada, intervalo, teto de conversas), volta a pedir o clique. */
export const AUTO_MAX_WAIT_MS = 10 * 60_000;
/** Se o agente leu a conversa há menos que isto, em ms, a mensagem só sai sem clique se a última mensagem dela ainda for a que ele leu. */
export const AUTO_READ_FRESH_MS = 30 * 60_000;
/** Logo antes do Enter, o content script pergunta ao service worker se ainda pode; sem resposta neste tempo, em ms, não aperta. */
export const AUTO_GATE_WAIT_MS = 1_500;
/** Por quanto tempo o painel lista o que saiu sem clique, em ms (só conversa e hora), e quantas mensagens guarda no máximo. */
export const AUTO_LOG_KEEP_MS = 7 * 24 * 60 * 60_000;
export const AUTO_LOG_MAX = 1_000;
