// SPDX-License-Identifier: GPL-3.0-or-later
// Cada plugin roda num worker, sem acesso à tela nem ao núcleo: só troca mensagens,
// e cada mensagem é conferida contra as permissões aprovadas.
import { core, type Plugin } from "../core";
import { useApp } from "../store/app";
import { importTheme } from "../theme/themes";
import { applyOptions, sendInput } from "./engine";
import { onOutput } from "./hooks";

interface Running { worker: Worker; stop: () => void }
const running = new Map<string, Running>();
const commands = new Map<string, { plugin: string; name: string; run: () => void }>();

export const pluginCommands = () => [...commands.values()];

const PRELUDE = `
const handlers = {}; let output = null;
const hydra = {
  command(name, handler) { handlers[name] = handler; postMessage({ type: "command", name }); },
  write(text) { postMessage({ type: "write", text: String(text) }); },
  notify(text) { postMessage({ type: "notify", text: String(text) }); },
  onOutput(handler) { output = handler; postMessage({ type: "subscribe" }); },
};
onmessage = (e) => {
  if (e.data.type === "run") handlers[e.data.name]?.();
  if (e.data.type === "output") output?.(e.data.text);
};
`;

function start(plugin: Plugin) {
  const can = (p: string) => plugin.permissoes.includes(p);
  const url = URL.createObjectURL(new Blob([PRELUDE, "\n", plugin.script_source], { type: "text/javascript" }));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  let unsubscribe = () => {};
  const focused = () => {
    const s = useApp.getState();
    return s.tabs.find((t) => t.id === s.activeTab)?.focus;
  };
  worker.onmessage = ({ data }) => {
    const target = focused();
    if (data.type === "command" && can("comandos")) {
      commands.set(`${plugin.id}:${data.name}`, {
        plugin: plugin.nome || plugin.id, name: String(data.name),
        run: () => worker.postMessage({ type: "run", name: data.name }),
      });
    } else if (data.type === "write" && can("sessoes.escrever") && target) sendInput(target, String(data.text));
    else if (data.type === "notify") useApp.getState().notify(`${plugin.nome || plugin.id}: ${String(data.text).slice(0, 200)}`);
    else if (data.type === "subscribe" && can("sessoes.ler")) {
      unsubscribe();
      unsubscribe = onOutput((session, text) => session === focused() && worker.postMessage({ type: "output", text }));
    }
  };
  running.set(plugin.id, { worker, stop: () => { unsubscribe(); worker.terminate(); } });
}

export async function reloadPlugins() {
  const list = await core.plugins();
  running.forEach((r) => r.stop());
  running.clear();
  commands.clear();
  for (const plugin of list) {
    if (plugin.approved && plugin.script_source) start(plugin);
  }
  const theme = useApp.getState().config?.aparencia.tema;
  const themed = list.find((p) => p.approved && p.theme && p.id === theme);
  applyOptions(themed?.theme ? importTheme(themed.theme) : null);
  return list;
}
