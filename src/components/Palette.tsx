// SPDX-License-Identifier: GPL-3.0-or-later
// Paleta de comandos, conexão rápida e lista de atalhos: uma lista filtrável por teclado.
import { useEffect, useMemo, useState } from "react";
import { core, type Snippet } from "../core";
import { ACTION_LABELS } from "../lib/keys";
import { useApp, type View } from "../store/app";
import { Icon } from "../theme/icons";
import { pluginCommands } from "../terminal/plugins";
import { runAction } from "./actions";
import { Modal } from "./ui";
import { runSnippet } from "../screens/Library";

interface Option { label: string; detail?: string; icon?: string; run: () => void }

function List({ title, placeholder, options, onFree }: {
  title: string; placeholder: string; options: Option[]; onFree?: (text: string) => Option | null;
}) {
  const show = useApp((s) => s.show);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const free = query && onFree?.(query);
  const found = [
    ...options.filter((o) => words.every((w) => `${o.label} ${o.detail ?? ""}`.toLowerCase().includes(w))),
    ...(free ? [free] : []),
  ].slice(0, 60);
  const choose = (o?: Option) => {
    if (!o) return;
    show(null);
    // deixa o diálogo fechar antes de a ação abrir outro ou focar o terminal
    setTimeout(o.run, 0);
  };
  useEffect(() => {
    document.querySelector(".options [aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return (
    <Modal title={title} onClose={() => show(null)}>
      <input id="palette-input" autoFocus placeholder={placeholder} aria-label={placeholder} value={query}
        role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={`option-${index}`}
        onChange={(e) => { setQuery(e.target.value); setIndex(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, found.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
          if (e.key === "Enter") choose(found[index]);
        }} />
      <ul className="options" id="palette-list" role="listbox">
        {found.map((o, i) => (
          <li key={`${o.label}-${i}`} id={`option-${i}`} role="option" aria-selected={i === index}
            onMouseEnter={() => setIndex(i)} onClick={() => choose(o)}>
            {o.icon && <Icon name={o.icon} size={14} />}
            <span>{o.label}</span>
            {o.detail && <small>{o.detail}</small>}
          </li>
        ))}
        {found.length === 0 && <li className="muted">Nada encontrado.</li>}
      </ul>
      <p className="muted">↑ ↓ escolhem · Enter abre · Esc fecha</p>
    </Modal>
  );
}

function useHostOptions(): Option[] {
  const hosts = useApp((s) => s.hosts);
  const profiles = useApp((s) => s.profiles);
  const openTab = useApp((s) => s.openTab);
  return [
    ...hosts.map((h) => ({
      label: h.nome, detail: `${h.usuario ? `${h.usuario}@` : ""}${h.endereco} · ${h.grupo}`, icon: h.icone || h.os || "server",
      run: () => void openTab({ kind: "ssh", host: h.id }),
    })),
    ...profiles.map((p) => ({ label: p.nome, detail: "perfil local", icon: p.icone || "terminal", run: () => void openTab({ kind: "local", profile: p.id }) })),
  ];
}

/** `usuario@host:porta` ainda não salvo: abre o cadastro já preenchido. */
function adHoc(text: string): Option | null {
  const m = text.trim().match(/^(?:ssh\s+)?([\w.-]+)@([\w.-]+)(?::(\d+))?$/);
  if (!m) return null;
  const [, usuario, endereco, porta] = m;
  return {
    label: `Conectar em ${usuario}@${endereco}`, detail: "nova conexão", icon: "plus",
    run: () => useApp.getState().show({
      type: "host",
      host: {
        id: "", nome: endereco, grupo: "", endereco, porta: Number(porta ?? 22), usuario, auth: "agente", chave: "",
        certificado: "", salto: "", tags: [], nome_aba: "", icone: "", cor: "", os: "", os_version: "",
      },
    }),
  };
}

export function QuickConnect() {
  return <List title="Conexão rápida" placeholder="Host, perfil ou usuario@servidor" options={useHostOptions()} onFree={adHoc} />;
}

const VIEWS: [View, string][] = [
  ["terminal", "Terminais"], ["containers", "Containers"], ["kubernetes", "Kubernetes"], ["tunnels", "Túneis"],
  ["sftp", "Arquivos (SFTP)"], ["requests", "Requisições"], ["search", "Busca inteligente"], ["snippets", "Snippets"],
  ["history", "Histórico"], ["recordings", "Gravações"], ["settings", "Configurações"],
];

export function CommandPalette() {
  const keymap = useApp((s) => s.keymap);
  const hosts = useHostOptions();
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  useEffect(() => { core.snippets().then(setSnippets).catch(() => {}); }, []);
  const options: Option[] = useMemo(() => [
    ...Object.keys(keymap?.bindings ?? {})
      .filter((a) => ACTION_LABELS[a] && !a.startsWith("req.") && !["app.paleta", "painel.foco", "painel.redimensionar", "aba.ir_para"].includes(a))
      .map((a) => ({ label: ACTION_LABELS[a], detail: keymap?.bindings[a]?.[0], run: () => void runAction(a) })),
    { label: "Layout: salvar abas e painéis", run: () => useApp.getState().saveLayout() },
    { label: "Layout: abrir o salvo", run: () => useApp.getState().restoreLayout() },
    { label: "Painéis: ligar ou desligar broadcast", run: () => useApp.setState((s) => ({ broadcast: !s.broadcast })) },
    ...VIEWS.map(([view, label]) => ({ label: `Ir para ${label}`, run: () => useApp.getState().setView(view) })),
    ...snippets.map((s) => ({ label: s.nome, detail: s.comando, icon: "code", run: () => runSnippet(s) })),
    ...pluginCommands().map((c) => ({ label: c.name, detail: c.plugin, icon: "code", run: c.run })),
  ], [keymap, snippets]);
  return <List title="Paleta de comandos" placeholder="Digite um comando, host ou snippet" options={[...options, ...hosts]} onFree={adHoc} />;
}

export function Shortcuts() {
  const keymap = useApp((s) => s.keymap);
  const options = Object.entries(keymap?.bindings ?? {}).map(([action, combos]) => ({
    label: ACTION_LABELS[action] ?? action,
    detail: combos.join("  ou  ") || "sem atalho",
    run: () => void runAction(action),
  }));
  return <List title="Atalhos de teclado" placeholder="Buscar atalho (o atalho de novo vai para o shell)" options={options} />;
}
