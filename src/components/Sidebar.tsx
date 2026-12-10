// SPDX-License-Identifier: GPL-3.0-or-later
// Conexões, perfis locais, túneis e recentes; grupos recolhíveis.
import { useEffect, useState } from "react";
import { core, type Host, type TunnelInfo } from "../core";
import { useApp } from "../store/app";
import { Icon } from "../theme/icons";
import { confirmThen, keepFocus, run } from "./ui";

const stored = () => new Set<string>(JSON.parse(localStorage.getItem("collapsed") ?? "[]"));

export function Sidebar() {
  const hosts = useApp((s) => s.hosts);
  const profiles = useApp((s) => s.profiles);
  const recents = useApp((s) => s.recents);
  const { openTab, show, setView } = useApp.getState();
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState(stored);
  const [tunnels, setTunnels] = useState<TunnelInfo[]>([]);

  useEffect(() => {
    const refresh = () => core.tunnels().then(setTunnels).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, []);

  const save = (next: Set<string>) => {
    localStorage.setItem("collapsed", JSON.stringify([...next]));
    setCollapsed(next);
  };
  const toggle = (name: string) => {
    const next = new Set(collapsed);
    next.has(name) ? next.delete(name) : next.add(name);
    save(next);
  };

  const query = filter.trim().toLowerCase();
  const match = (h: Host) => !query || [h.nome, h.endereco, h.usuario, h.grupo, ...h.tags].join(" ").toLowerCase().includes(query);
  const groups = new Map<string, Host[]>();
  for (const host of hosts.filter(match)) groups.set(host.grupo || "Sem grupo", [...(groups.get(host.grupo || "Sem grupo") ?? []), host]);

  // Buscando, os grupos com resultado ficam abertos.
  const isOpen = (name: string) => !!query || !collapsed.has(name);
  const header = (name: string, count: number) => (
    <button className={`group${/prod/i.test(name) ? " danger" : ""}`} aria-expanded={isOpen(name)} onClick={() => toggle(name)}>
      <span className={`caret${isOpen(name) ? " open" : ""}`}><Icon name="chevron" size={11} /></span>
      {name}
      <span className="count">{count}</span>
    </button>
  );

  return (
    <aside className="sidebar" aria-label="Conexões" onMouseDown={keepFocus}>
      <div className="sidebar-head">
        <h2>Conexões</h2>
        <button className="icon-button" title="Recolher ou expandir tudo" aria-label="Recolher ou expandir tudo"
          onClick={() => save(collapsed.size ? new Set() : new Set([...groups.keys(), "Perfis locais", "Túneis ativos"]))}>
          <Icon name="chevron" size={13} />
        </button>
        <button className="icon-button" aria-label="Nova conexão" title="Nova conexão" onClick={() => show({ type: "host" })}><Icon name="plus" /></button>
      </div>
      <input id="host-filter" placeholder="Filtrar…" aria-label="Filtrar conexões" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div className="sidebar-list">
        {hosts.length === 0 && <p className="muted">Nenhum servidor salvo. Use + para criar ou importe em Configurações › Conexões SSH.</p>}
        {[...groups].map(([name, list]) => (
          <div key={name}>
            {header(name, list.length)}
            {isOpen(name) && list.map((h) => (
              <div key={h.id} className="row">
                <button onDoubleClick={() => openTab({ kind: "ssh", host: h.id })} onClick={() => openTab({ kind: "ssh", host: h.id })}>
                  <Icon name={h.icone || h.os || "server"} size={15} />
                  <span>{h.nome || h.id}</span>
                  {h.salto && <small>via {h.salto}</small>}
                </button>
                <button className="icon-button hover-only" aria-label={`Editar ${h.nome}`} onClick={() => show({ type: "host", host: h })}><Icon name="pencil" size={12} /></button>
                <button className="icon-button hover-only" aria-label={`Excluir ${h.nome}`}
                  onClick={() => confirmThen("Excluir conexão", `Excluir "${h.nome}" e o segredo dela no cofre?`, "Excluir", () =>
                    run(async () => useApp.setState({ hosts: await core.deleteHost(h.id) })))}>
                  <Icon name="close" size={11} />
                </button>
              </div>
            ))}
          </div>
        ))}
        {header("Perfis locais", profiles.length)}
        {isOpen("Perfis locais") && profiles.map((p) => (
          <div key={p.id} className="row">
            <button onClick={() => openTab({ kind: "local", profile: p.id })}><Icon name={p.icone || "terminal"} size={15} /><span>{p.nome}</span></button>
          </div>
        ))}
        {header("Túneis ativos", tunnels.length)}
        {isOpen("Túneis ativos") && tunnels.map((t) => (
          <div key={t.id} className="row">
            <button onClick={() => setView("tunnels")}><Icon name="tunnel" size={15} /><span>:{t.port} → {t.spec.kind === "dinamico" ? "SOCKS" : `${t.spec.target_host}:${t.spec.target_port}`}</span></button>
          </div>
        ))}
      </div>
      {recents.some((r) => hosts.some((h) => h.id === r)) && (
        <div className="recents">
          <h2>Recentes</h2>
          {recents.map((id) => hosts.find((h) => h.id === id)).filter(Boolean).map((h) => (
            <button key={h!.id} className="chip" onClick={() => openTab({ kind: "ssh", host: h!.id })}><Icon name={h!.icone || h!.os || "server"} size={12} />{h!.nome}</button>
          ))}
        </div>
      )}
      <button className="button" onClick={() => show({ type: "host" })}><Icon name="plus" size={14} /> Nova conexão</button>
    </aside>
  );
}
