// SPDX-License-Identifier: GPL-3.0-or-later
// Painéis de terminal com busca, ações do último erro e reconexão.
import { useEffect, useRef, useState } from "react";
import { core, system } from "../core";
import { sessionsOf, type Pane } from "../lib/panes";
import { useApp, type Tab } from "../store/app";
import { Icon } from "../theme/icons";
import { ensureTerminal, outputOf, sendInput, type Command } from "../terminal/engine";
import { keepFocus, run } from "./ui";

function Terminal({ id, tab, alone }: { id: string; tab: Tab; alone: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const session = useApp((s) => s.sessions[id]);
  const active = useApp((s) => s.activeTab === tab.id && s.view === "terminal");
  const searching = useApp((s) => s.view === "terminal" && tab.focus === id);
  const { focusPane, closePane, patchSession, reconnect } = useApp.getState();
  const [query, setQuery] = useState<string | null>(null);
  const [failed, setFailed] = useState<Command | null>(null);

  useEffect(() => {
    const handle = ensureTerminal(id);
    container.current?.appendChild(handle.element);
    const update = () => {
      const last = handle.commands[handle.commands.length - 1];
      setFailed(last && last.code !== 0 ? last : null);
    };
    handle.onCommands.add(update);
    const open = () => setQuery((q) => q ?? "");
    handle.element.addEventListener("hydra-search", open);
    update();
    return () => {
      handle.element.remove();
      handle.onCommands.delete(update);
      handle.element.removeEventListener("hydra-search", open);
    };
  }, [id]);

  const covered = useApp((s) => !!s.dialog);
  useEffect(() => {
    if (!active || tab.focus !== id || covered) return;
    // depois de o diálogo devolver o foco a quem o tinha
    const timer = setTimeout(() => ensureTerminal(id).term.focus(), 0);
    return () => clearTimeout(timer);
  }, [active, tab.focus, id, covered]);

  if (!session) return null;
  const find = (text: string, back = false) => {
    const handle = ensureTerminal(id);
    back ? handle.search.findPrevious(text) : handle.search.findNext(text);
  };
  const toggleRecording = () => run(async () => {
    const { term } = ensureTerminal(id);
    if (session.recording) await core.stopRecording(id);
    else await core.startRecording(id, term.cols, term.rows);
    patchSession(id, { recording: !session.recording });
  });

  return (
    <div className={`pane${tab.focus === id && !alone ? " focused" : ""}`} onMouseDown={() => focusPane(id)}>
      <div className="pane-head" onMouseDown={keepFocus}>
        <strong>{session.title}</strong>
        {session.version && <span className="badge"><Icon name={session.icon} size={11} /> {session.version}</span>}
        <div className="grow" />
        <button className="icon-button" aria-pressed={session.recording} title={session.recording ? "Parar gravação" : "Gravar sessão"} aria-label="Gravar sessão" onClick={toggleRecording}>
          <Icon name="record" size={13} />
        </button>
        {!alone && <button className="icon-button" aria-label="Fechar painel" onClick={() => closePane(id)}><Icon name="close" size={11} /></button>}
      </div>
      {query !== null && searching && (
        <div className="find" role="search">
          <input autoFocus aria-label="Buscar no terminal" placeholder="Buscar no terminal" value={query}
            onChange={(e) => { setQuery(e.target.value); find(e.target.value); }}
            onKeyDown={(e) => {
              if (e.key === "Enter") find(query, e.shiftKey);
              if (e.key === "Escape") { setQuery(null); ensureTerminal(id).term.focus(); }
            }} />
          <button className="icon-button" aria-label="Fechar busca" onClick={() => setQuery(null)}><Icon name="close" size={11} /></button>
        </div>
      )}
      <div className="terminal-slot" ref={container} />
      {failed && session.status === "ready" && (
        <div className="command-bar" onMouseDown={keepFocus}>
          <span className="fail">código {failed.code} · {(failed.ms / 1000).toFixed(1)} s</span>
          {failed.command && <button className="button small" onClick={() => { sendInput(id, `${failed.command}\r`); setFailed(null); }}>Repetir</button>}
          <button className="button small" onClick={() => run(() => system.copy(outputOf(id, failed)), "Saída copiada")}>Copiar saída</button>
          <button className="icon-button" aria-label="Dispensar" onClick={() => setFailed(null)}><Icon name="close" size={11} /></button>
        </div>
      )}
      {(session.status === "exited" || session.status === "error") && (
        <div className="command-bar" onMouseDown={keepFocus}>
          <span>{session.status === "error" ? "A conexão falhou." : "A sessão terminou."}</span>
          <button className="button small primary" onClick={() => reconnect(id)}>Reconectar</button>
          <button className="button small" onClick={() => closePane(id)}>Fechar</button>
        </div>
      )}
    </div>
  );
}

function Divider({ pane, tab }: { pane: Extract<Pane, { type: "split" }>; tab: Tab }) {
  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    let node: Pane = pane;
    const move = (event: PointerEvent) => {
      const ratio = pane.dir === "row" ? (event.clientX - box.left) / box.width : (event.clientY - box.top) / box.height;
      const { tabs, setRatio } = useApp.getState();
      setRatio(tab.id, node, ratio);
      // a árvore é imutável: acompanha o novo objeto da mesma divisão
      const find = (p: Pane): Pane | undefined =>
        p.type === "leaf" ? undefined : sessionsOf(p).join() === sessionsOf(pane).join() ? p : (find(p.a) ?? find(p.b));
      node = find(useApp.getState().tabs.find((t) => t.id === tab.id)?.root ?? tabs[0].root) ?? node;
    };
    const stop = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", stop); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };
  return <div className="divider" role="separator" aria-orientation={pane.dir === "row" ? "vertical" : "horizontal"} onPointerDown={start} />;
}

function Node({ pane, tab }: { pane: Pane; tab: Tab }) {
  if (pane.type === "leaf") return <Terminal key={pane.session} id={pane.session} tab={tab} alone={sessionsOf(tab.root).length === 1} />;
  return (
    <div className={`split split-${pane.dir}`}>
      <div style={{ flex: pane.ratio }}><Node pane={pane.a} tab={tab} /></div>
      <Divider pane={pane} tab={tab} />
      <div style={{ flex: 1 - pane.ratio }}><Node pane={pane.b} tab={tab} /></div>
    </div>
  );
}

export function Terminals() {
  const tabs = useApp((s) => s.tabs);
  const activeTab = useApp((s) => s.activeTab);
  const profiles = useApp((s) => s.profiles);
  const { openTab, show } = useApp.getState();
  if (tabs.length === 0) {
    return (
      <div className="empty">
        <Icon name="terminal" size={36} />
        <h3>Nenhuma aba aberta</h3>
        <div className="row-gap">
          {profiles.slice(0, 4).map((p) => <button key={p.id} className="button" onClick={() => openTab({ kind: "local", profile: p.id })}>{p.nome}</button>)}
          <button className="button primary" onClick={() => show({ type: "host" })}>Nova conexão SSH</button>
        </div>
      </div>
    );
  }
  return (
    <>
      {tabs.map((tab) => (
        <div key={tab.id} className="workspace" hidden={tab.id !== activeTab}>
          <Node pane={tab.maximized ? { type: "leaf", session: tab.focus } : tab.root} tab={tab} />
        </div>
      ))}
    </>
  );
}
