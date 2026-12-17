import { DEFAULT_PORT } from '@zap/shared';
import { GET_STATUS } from './logic';

const LABELS: Record<string, string> = {
  idle: 'iniciando',
  no_token: 'sem token salvo',
  connecting: 'conectando',
  authenticating: 'autenticando',
  connected: 'conectado à bridge',
  disconnected: 'desconectado (tentando de novo)',
  auth_failed: 'token recusado pela bridge',
  replaced: 'outra instância da extensão assumiu a conexão',
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const tokenEl = $<HTMLInputElement>('token');
const portEl = $<HTMLInputElement>('port');
const statusEl = $('status');
const msgEl = $('msg');

async function load(): Promise<void> {
  const { token, port } = await chrome.storage.local.get(['token', 'port']);
  tokenEl.value = typeof token === 'string' ? token : '';
  portEl.value = String(Number.isInteger(Number(port)) && Number(port) > 0 ? port : DEFAULT_PORT);
}

async function save(): Promise<void> {
  const port = Number(portEl.value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    msgEl.textContent = 'Porta inválida.';
    return;
  }
  await chrome.storage.local.set({ token: tokenEl.value.trim(), port });
  msgEl.textContent = 'Salvo.';
  setTimeout(() => (msgEl.textContent = ''), 2000);
}

async function refreshStatus(): Promise<void> {
  try {
    const s = (await chrome.runtime.sendMessage({ type: GET_STATUS })) as { state: string; attempt: number } | undefined;
    statusEl.textContent = 'Status: ' + (s ? (LABELS[s.state] ?? s.state) : 'sem resposta do service worker');
  } catch {
    statusEl.textContent = 'Status: sem resposta do service worker';
  }
}

$('save').addEventListener('click', () => void save());
void load();
void refreshStatus();
setInterval(() => void refreshStatus(), 1000);
