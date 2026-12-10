// SPDX-License-Identifier: GPL-3.0-or-later
// Snippets, histórico e gravações.
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import { core, system, type Recording, type Snippet } from "../core";
import { bytes, fill, variablesOf, when } from "../lib/text";
import { Empty, Field, Modal, Screen, Status, confirmThen, run, useLoad } from "../components/ui";
import { useApp } from "../store/app";
import { sendInput } from "../terminal/engine";
import { TERMINAL_THEMES } from "../theme/themes";

/** Escreve no terminal ativo, sem apertar Enter: quem roda é o usuário. */
export function typeInTerminal(text: string) {
  const app = useApp.getState();
  const tab = app.tabs.find((t) => t.id === app.activeTab);
  if (!tab) return app.notify("Abra um terminal primeiro.");
  app.setView("terminal");
  sendInput(tab.focus, text);
}

/** Pergunta as variáveis `{{nome}}` uma a uma antes de escrever. */
export function runSnippet(snippet: Snippet) {
  const names = variablesOf(snippet.comando);
  const values: Record<string, string> = {};
  const next = (i: number) => {
    if (i >= names.length) return typeInTerminal(fill(snippet.comando, values));
    useApp.getState().show({
      type: "prompt", title: snippet.nome, label: names[i],
      onSubmit: (value) => { values[names[i]] = value; setTimeout(() => next(i + 1), 0); },
    });
  };
  next(0);
}

export function Snippets() {
  const { data, error, loading, reload } = useLoad(() => core.snippets(), []);
  const [editing, setEditing] = useState<Snippet | null>(null);
  const save = (list: Snippet[]) => run(async () => { await core.saveSnippets(list); reload(); setEditing(null); });
  const blank = () => setEditing({ id: `snip-${Date.now()}`, nome: "", comando: "", tags: [] });
  return (
    <Screen title="Snippets" subtitle="Comandos reutilizáveis. Use {{nome}} para pedir um valor na hora."
      actions={<button className="button primary" onClick={blank}>Novo snippet</button>}>
      <Status error={error} loading={loading} />
      {data?.length === 0 && <Empty title="Nenhum snippet ainda" icon="code"><button className="button" onClick={blank}>Criar o primeiro</button></Empty>}
      <ul className="cards">
        {data?.map((s) => (
          <li key={s.id} className="card">
            <h3>{s.nome}</h3>
            <code className="pre">{s.comando}</code>
            <div className="row-gap">
              {s.tags.filter(Boolean).map((t) => <span key={t} className="badge">{t}</span>)}
              <div className="grow" />
              <button className="button small primary" onClick={() => runSnippet(s)}>Usar no terminal</button>
              <button className="button small" onClick={() => setEditing(s)}>Editar</button>
              <button className="button small" onClick={() => confirmThen("Excluir snippet", `Excluir "${s.nome}"?`, "Excluir", () => save(data.filter((x) => x.id !== s.id)))}>Excluir</button>
            </div>
          </li>
        ))}
      </ul>
      {editing && (
        <Modal title="Snippet" onClose={() => setEditing(null)} footer={<>
          <div className="grow" />
          <button className="button" onClick={() => setEditing(null)}>Cancelar</button>
          <button className="button primary" disabled={!editing.nome || !editing.comando}
            onClick={() => save([...(data ?? []).filter((x) => x.id !== editing.id), editing])}>Salvar</button>
        </>}>
          <Field label="Nome"><input id="snippet-name" autoFocus value={editing.nome} onChange={(e) => setEditing({ ...editing, nome: e.target.value })} /></Field>
          <Field label="Comando"><textarea id="snippet-command" rows={5} value={editing.comando} onChange={(e) => setEditing({ ...editing, comando: e.target.value })} /></Field>
          <Field label="Etiquetas"><input id="snippet-tags" value={editing.tags.join(", ")} onChange={(e) => setEditing({ ...editing, tags: e.target.value.split(",").map((t) => t.trimStart()) })} /></Field>
        </Modal>
      )}
    </Screen>
  );
}

export function History() {
  const [query, setQuery] = useState("");
  const { data, error, loading } = useLoad(() => core.history("historico", query), [query]);
  return (
    <Screen title="Histórico" subtitle="Comandos vistos pela integração do shell. Comece com espaço para não guardar.">
      <input id="history-query" aria-label="Filtrar histórico" placeholder="Filtrar…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <Status error={error} loading={loading} />
      {data?.length === 0 && <Empty title={query ? "Nada encontrado" : "O histórico está vazio"} icon="history" />}
      {!!data?.length && (
        <table>
          <thead><tr><th>Resultado</th><th>Comando</th><th>Onde</th><th>Quando</th><th /></tr></thead>
          <tbody>{data.map((item) => (
            <tr key={item.id}>
              <td className={item.reference === "0" ? "ok" : "fail"}>{item.reference === "0" ? "✓" : `✕ ${item.reference}`}</td>
              <td><code className="pre">{item.text}</code></td>
              <td>{item.host}</td>
              <td className="muted">{when(item.created)}</td>
              <td className="row-gap">
                <button className="button small" onClick={() => typeInTerminal(item.text)}>Usar</button>
                <button className="button small" onClick={() => run(() => system.copy(item.text), "Copiado")}>Copiar</button>
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Screen>
  );
}

function Player({ recording, onClose }: { recording: Recording; onClose: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(true);
  const [position, setPosition] = useState(0);
  const [speed, setSpeed] = useState(1);
  const term = useRef<Terminal | null>(null);
  const next = useRef(0);
  const total = recording.events.length;

  useEffect(() => {
    const t = new Terminal({ cols: recording.cols, rows: recording.rows, theme: TERMINAL_THEMES["hydra-escuro"], disableStdin: true, fontSize: 12 });
    t.open(container.current!);
    term.current = t;
    next.current = 0;
    return () => t.dispose();
  }, [recording]);

  useEffect(() => {
    if (!playing || position >= total) return;
    const [time, data] = recording.events[position];
    // pausas longas são encurtadas para 2 s
    const wait = Math.min(2, time - (recording.events[position - 1]?.[0] ?? 0)) / speed;
    const timer = setTimeout(() => { term.current?.write(data); setPosition(position + 1); }, wait * 1000);
    return () => clearTimeout(timer);
  }, [playing, position, speed, recording, total]);

  const seek = (to: number) => {
    term.current?.reset();
    term.current?.write(recording.events.slice(0, to).map((e) => e[1]).join(""));
    setPosition(to);
  };

  return (
    <Modal title={recording.title} wide onClose={onClose}>
      <div className="player" ref={container} />
      <div className="row-gap">
        <button className="button" onClick={() => { if (position >= total) seek(0); setPlaying(position >= total || !playing); }}>
          {playing && position < total ? "Pausar" : "Tocar"}
        </button>
        <input id="player-position" type="range" aria-label="Posição" min={0} max={total} value={position} onChange={(e) => seek(Number(e.target.value))} />
        <select aria-label="Velocidade" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
          {[0.5, 1, 2, 4].map((s) => <option key={s} value={s}>{s}×</option>)}
        </select>
      </div>
    </Modal>
  );
}

export function Recordings() {
  const { data, error, loading, reload } = useLoad(() => core.recordings(), []);
  const [open, setOpen] = useState<Recording | null>(null);
  return (
    <Screen title="Gravações" subtitle="Formato asciinema. Só a saída é gravada, nunca o que você digita.">
      <Status error={error} loading={loading} />
      {data?.length === 0 && <Empty title="Nenhuma gravação" icon="record"><p className="muted">Use o botão ● no topo de um painel de terminal.</p></Empty>}
      {!!data?.length && (
        <table>
          <thead><tr><th>Sessão</th><th>Quando</th><th>Duração</th><th>Tamanho</th><th /></tr></thead>
          <tbody>{data.map((r) => (
            <tr key={r.name}>
              <td>{r.title}</td><td className="muted">{when(r.timestamp)}</td><td>{Math.round(r.duration)} s</td><td>{bytes(r.size)}</td>
              <td className="row-gap">
                <button className="button small primary" onClick={() => run(async () => setOpen(await core.recording(r.name)))}>Assistir</button>
                <button className="button small" onClick={() => confirmThen("Excluir gravação", `Excluir "${r.title}"?`, "Excluir", () => run(async () => { await core.deleteRecording(r.name); reload(); }))}>Excluir</button>
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {open && <Player recording={open} onClose={() => setOpen(null)} />}
    </Screen>
  );
}
