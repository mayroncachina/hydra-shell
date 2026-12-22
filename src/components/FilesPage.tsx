// SPDX-License-Identifier: GPL-3.0-or-later
// Arquivos (SFTP), como em docs/telas/SFTP.webp: este computador à esquerda, o servidor da aba
// à direita, arrastar entre os lados para copiar e a lista de transferências embaixo.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  localHome,
  localList,
  localMkdir,
  localRename,
  onTransferProgress,
  sftpCancel,
  sftpList,
  sftpMkdir,
  sftpOpen,
  sftpRemove,
  sftpRename,
  sftpTransfer,
  type RemoteFile,
  type TransferProgress,
} from "../core";
import { ShellIcon } from "./ShellIcon";
import "./FilesPage.css";

/** Uma aba SSH conectada, de onde sai o SFTP. */
export interface FilesPlace {
  key: string;
  label: string;
  icon: string;
  /** `usuario@host` para o título. */
  who: string;
  sessionId: string;
}

type Side = "local" | "remote";

interface Transfer {
  id: number;
  upload: boolean;
  label: string;
  target: string;
  /** Onde a cópia chega, para atualizar a lista ao terminar. */
  side: Side;
  dir: string;
  progress: TransferProgress | null;
  started: number;
  speed: number;
  lastAt: number;
  lastDone: number;
}

// ---------- caminhos ----------
const isWinPath = (p: string) => /^[A-Za-z]:/.test(p) || p.includes("\\");

function joinLocal(dir: string, name: string) {
  if (dir === "") return name; // lista de discos: o nome já é "C:\"
  const sep = isWinPath(dir) ? "\\" : "/";
  return dir.endsWith(sep) ? dir + name : dir + sep + name;
}

function parentLocal(path: string) {
  if (isWinPath(path)) {
    if (/^[A-Za-z]:\\?$/.test(path)) return ""; // raiz do disco → lista de discos
    const cut = path.replace(/\\+$/, "").lastIndexOf("\\");
    const up = path.slice(0, cut);
    return /^[A-Za-z]:$/.test(up) ? up + "\\" : up;
  }
  return parentRemote(path);
}

const joinRemote = (dir: string, name: string) => (dir.endsWith("/") ? dir + name : `${dir}/${name}`);

function parentRemote(path: string) {
  const trimmed = path.replace(/\/+$/, "");
  const cut = trimmed.lastIndexOf("/");
  return cut <= 0 ? "/" : trimmed.slice(0, cut);
}

// ---------- formatos ----------
export function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString("pt-BR", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
}

function formatDate(secs: number | null) {
  if (secs == null) return "";
  const d = new Date(secs * 1000);
  const now = new Date();
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = (day(now) - day(d)) / 86_400_000;
  if (diff === 0) return now.getTime() - d.getTime() < 60_000 ? "agora" : `hoje ${time}`;
  if (diff === 1) return `ontem ${time}`;
  const opts: Intl.DateTimeFormatOptions =
    d.getFullYear() === now.getFullYear()
      ? { day: "2-digit", month: "2-digit" }
      : { day: "2-digit", month: "2-digit", year: "numeric" };
  return d.toLocaleDateString("pt-BR", opts);
}

function formatEta(secs: number) {
  if (!isFinite(secs) || secs < 0) return "";
  if (secs < 60) return `${Math.max(1, Math.round(secs))} s`;
  if (secs < 3600) return `${Math.round(secs / 60)} min`;
  return `${Math.floor(secs / 3600)} h ${Math.round((secs % 3600) / 60)} min`;
}

// ---------- uma lista de arquivos ----------
interface PaneState {
  path: string;
  entries: RemoteFile[];
  loading: boolean;
  error: string | null;
}

const EMPTY: PaneState = { path: "", entries: [], loading: true, error: null };

interface Props {
  places: FilesPlace[];
  initialKey: string | null;
  localIcon: string;
  onConnect: () => void;
  onClose: () => void;
}

export function FilesPage({ places, initialKey, localIcon, onConnect, onClose }: Props) {
  const [placeKey, setPlaceKey] = useState<string | null>(initialKey ?? places[0]?.key ?? null);
  const place = places.find((p) => p.key === placeKey) ?? places[0] ?? null;
  const sessionId = place?.sessionId ?? null;

  const [local, setLocal] = useState<PaneState>(EMPTY);
  const [remote, setRemote] = useState<PaneState>(EMPTY);
  const [sel, setSel] = useState<{ local: string[]; remote: string[] }>({ local: [], remote: [] });
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [dropOver, setDropOver] = useState<Side | null>(null);
  const [drag, setDrag] = useState<{ side: Side; names: string[]; x: number; y: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const localRef = useRef(local);
  const remoteRef = useRef(remote);
  localRef.current = local;
  remoteRef.current = remote;

  // ----- carregar pastas -----
  const loadLocal = useCallback((path: string) => {
    setLocal((s) => ({ ...s, path, loading: true, error: null }));
    localList(path)
      .then((entries) => setLocal({ path, entries, loading: false, error: null }))
      .catch((e) => setLocal((s) => ({ ...s, loading: false, error: String(e) })));
    setSel((s) => ({ ...s, local: [] }));
  }, []);

  const loadRemote = useCallback(
    (path: string) => {
      if (!sessionId) return;
      setRemote((s) => ({ ...s, path, loading: true, error: null }));
      sftpList(sessionId, path)
        .then((entries) => setRemote({ path, entries, loading: false, error: null }))
        .catch((e) => setRemote((s) => ({ ...s, loading: false, error: String(e) })));
      setSel((s) => ({ ...s, remote: [] }));
    },
    [sessionId],
  );

  useEffect(() => {
    localHome()
      .then(loadLocal)
      .catch(() => loadLocal(""));
  }, [loadLocal]);

  useEffect(() => {
    if (!sessionId) return;
    setRemote(EMPTY);
    sftpOpen(sessionId)
      .then(loadRemote)
      .catch((e) => setRemote({ ...EMPTY, loading: false, error: String(e) }));
  }, [sessionId, loadRemote]);

  // ----- transferências -----
  const early = useRef(new Map<number, TransferProgress>());
  const transfersRef = useRef(transfers);
  transfersRef.current = transfers;
  const loadRef = useRef({ loadLocal, loadRemote });
  loadRef.current = { loadLocal, loadRemote };

  useEffect(() => {
    const off = onTransferProgress((p) => {
      setTransfers((list) =>
        list.map((t) => {
          if (t.id !== p.id) return t;
          const now = Date.now();
          let speed = t.speed;
          if (now - t.lastAt >= 400 || p.state !== "copiando") {
            const inst = ((p.done - t.lastDone) * 1000) / Math.max(1, now - t.lastAt);
            speed = t.speed ? t.speed * 0.6 + inst * 0.4 : inst;
            return { ...t, progress: p, speed, lastAt: now, lastDone: p.done };
          }
          return { ...t, progress: p };
        }),
      );
      const t = transfersRef.current.find((x) => x.id === p.id);
      // Uma cópia pequena pode terminar antes de a tela saber o id: guarda para depois.
      if (!t) early.current.set(p.id, p);
      if (t && (p.state === "concluido" || p.state === "erro" || p.state === "cancelado")) {
        // Atualiza a lista do lado que recebeu, se ainda estiver na mesma pasta.
        const pane = t.side === "local" ? localRef.current : remoteRef.current;
        if (pane.path === t.dir) {
          if (t.side === "local") loadRef.current.loadLocal(t.dir);
          else loadRef.current.loadRemote(t.dir);
        }
      }
    });
    return () => {
      void off.then((f) => f());
    };
  }, []);

  const start = useCallback(
    (upload: boolean, sources: string[], label: string) => {
      if (!sessionId || sources.length === 0) return;
      const dir = upload ? remoteRef.current.path : localRef.current.path;
      if (!upload && dir === "") {
        setNotice("Escolha uma pasta deste computador para receber os arquivos.");
        return;
      }
      sftpTransfer(sessionId, upload, sources, dir)
        .then((id) => {
          const got = early.current.get(id) ?? null;
          early.current.delete(id);
          if (got && (got.state === "concluido" || got.state === "erro" || got.state === "cancelado")) {
            if (upload) loadRef.current.loadRemote(dir);
            else loadRef.current.loadLocal(dir);
          }
          setTransfers((list) => [
            {
              id,
              upload,
              label,
              target: dir,
              side: upload ? "remote" : "local",
              dir,
              progress: got,
              started: Date.now(),
              speed: 0,
              lastAt: Date.now(),
              lastDone: 0,
            },
            ...list,
          ]);
        })
        .catch((e) => setNotice(String(e)));
    },
    [sessionId],
  );

  const sendSelected = useCallback(
    (from: Side, names?: string[]) => {
      const list = names ?? sel[from];
      if (list.length === 0) {
        setNotice(from === "local" ? "Selecione o que enviar à esquerda." : "Selecione o que baixar à direita.");
        return;
      }
      const pane = from === "local" ? localRef.current : remoteRef.current;
      if (from === "local" && pane.path === "") return;
      const join = from === "local" ? joinLocal : joinRemote;
      const sources = list.map((n) => join(pane.path, n));
      const label = list.length === 1 ? list[0] : `${list.length} itens`;
      start(from === "local", sources, label);
    },
    [sel, start],
  );

  // ----- arrastar entre os lados (com o mouse, sem o arrastar do navegador) -----
  const dragStart = useRef<{ side: Side; names: string[]; x: number; y: number } | null>(null);
  const beginDrag = (side: Side, name: string, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const current = sel[side];
    const names = current.includes(name) ? current : [name];
    dragStart.current = { side, names, x: e.clientX, y: e.clientY };
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = dragStart.current;
      if (!d) return;
      if (!drag && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      setDrag({ ...d, x: e.clientX, y: e.clientY });
      const over = (document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-pane]") as HTMLElement | null)
        ?.dataset.pane as Side | undefined;
      setDropOver(over && over !== d.side ? over : null);
    };
    const up = (e: PointerEvent) => {
      const d = dragStart.current;
      dragStart.current = null;
      if (!d || !drag) return;
      setDrag(null);
      setDropOver(null);
      const over = (document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-pane]") as HTMLElement | null)
        ?.dataset.pane;
      if (over && over !== d.side) sendSelected(d.side, d.names);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [drag, sendSelected]);

  // ----- soltar arquivos do Windows (Explorador) sobre o lado do servidor -----
  const remoteBox = useRef<HTMLDivElement>(null);
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    const inside = (pos: { x: number; y: number }) => {
      const r = remoteBox.current?.getBoundingClientRect();
      if (!r) return false;
      const x = pos.x / window.devicePixelRatio;
      const y = pos.y / window.devicePixelRatio;
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    const off = getCurrentWebview().onDragDropEvent((e) => {
      const p = e.payload;
      if (p.type === "over") setDropOver(inside(p.position) ? "remote" : null);
      else if (p.type === "leave") setDropOver(null);
      else if (p.type === "drop") {
        setDropOver(null);
        if (inside(p.position) && p.paths.length > 0) {
          const name = p.paths[0].split(/[\\/]/).pop() ?? p.paths[0];
          startRef.current(true, p.paths, p.paths.length === 1 ? name : `${p.paths.length} itens`);
        }
      }
    });
    return () => {
      void off.then((f) => f());
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const running = transfers.filter(
    (t) => !t.progress || t.progress.state === "contando" || t.progress.state === "copiando",
  );
  const totalSpeed = running.reduce((a, t) => a + t.speed, 0);

  // ----- sem conexão SSH -----
  if (!place || !sessionId) {
    return (
      <section className="files" role="region" aria-label="Arquivos">
        <FilesHeader who={null} onClose={onClose} />
        <div className="files__empty">
          <span className="files__empty-icon" aria-hidden="true">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
          </span>
          <h2>Nenhuma conexão SSH aberta</h2>
          <p>Os arquivos usam a mesma conexão da aba. Conecte num servidor e volte aqui.</p>
          <button className="row-btn" onClick={onConnect}>
            Ver conexões
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="files" role="region" aria-label="Arquivos" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <FilesHeader who={place.who} onClose={onClose}>
        {places.length > 1 && (
          <select
            className="files__place"
            aria-label="Servidor"
            value={place.key}
            onChange={(e) => setPlaceKey(e.target.value)}
          >
            {places.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        )}
      </FilesHeader>
      <div className="files__panes">
        <Pane
          side="local"
          title="Este computador"
          icon={localIcon}
          state={local}
          selected={sel.local}
          dropOver={dropOver === "local"}
          join={joinLocal}
          parent={parentLocal}
          onSelect={(names) => setSel((s) => ({ ...s, local: names }))}
          onOpen={loadLocal}
          onMkdir={(name) => localMkdir(joinLocal(local.path, name)).then(() => loadLocal(local.path))}
          onRename={(from, to) =>
            localRename(joinLocal(local.path, from), joinLocal(local.path, to)).then(() => loadLocal(local.path))
          }
          onSend={(names) => sendSelected("local", names)}
          onDragRow={beginDrag}
        />
        <div className="files__arrows">
          <button
            className="files__arrow files__arrow--go"
            aria-label="Enviar a seleção para o servidor"
            title="Enviar para o servidor"
            onClick={() => sendSelected("local")}
          >
            <Arrow dir="right" />
          </button>
          <button
            className="files__arrow"
            aria-label="Baixar a seleção para este computador"
            title="Baixar para este computador"
            onClick={() => sendSelected("remote")}
          >
            <Arrow dir="left" />
          </button>
        </div>
        <Pane
          side="remote"
          title={place.label}
          icon={place.icon}
          state={remote}
          selected={sel.remote}
          dropOver={dropOver === "remote"}
          boxRef={remoteBox}
          join={joinRemote}
          parent={parentRemote}
          onSelect={(names) => setSel((s) => ({ ...s, remote: names }))}
          onOpen={loadRemote}
          onMkdir={(name) => sftpMkdir(sessionId, joinRemote(remote.path, name)).then(() => loadRemote(remote.path))}
          onRename={(from, to) =>
            sftpRename(sessionId, joinRemote(remote.path, from), joinRemote(remote.path, to)).then(() =>
              loadRemote(remote.path),
            )
          }
          onRemove={async (names) => {
            for (const n of names) await sftpRemove(sessionId, joinRemote(remote.path, n));
            loadRemote(remote.path);
          }}
          onSend={(names) => sendSelected("remote", names)}
          onDragRow={beginDrag}
        />
      </div>
      {notice && (
        <p className="files__notice" role="status">
          {notice}
        </p>
      )}
      <Transfers
        list={transfers}
        running={running.length}
        speed={totalSpeed}
        onCancel={(id) => void sftpCancel(id)}
        onClear={() =>
          setTransfers((list) =>
            list.filter((t) => !t.progress || t.progress.state === "contando" || t.progress.state === "copiando"),
          )
        }
      />
      {drag && (
        <div className="files__ghost" style={{ left: drag.x + 14, top: drag.y + 10 }}>
          {drag.names.length === 1 ? drag.names[0] : `${drag.names.length} itens`}
          <small>{drag.side === "local" ? "enviar para o servidor" : "baixar para este computador"}</small>
        </div>
      )}
    </section>
  );
}

function FilesHeader({
  who,
  onClose,
  children,
}: {
  who: string | null;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  return (
    <header className="files__head">
      <div>
        <h1>Arquivos{who ? ` · ${who}` : ""}</h1>
        <p>SFTP pela mesma conexão SSH da aba. Arraste entre os lados para copiar.</p>
      </div>
      <div className="files__head-actions">
        {children}
        <button className="files__close" aria-label="Fechar os arquivos" title="Fechar (Esc)" onClick={onClose}>
          ×
        </button>
      </div>
    </header>
  );
}

// ---------- painel ----------
interface PaneProps {
  side: Side;
  title: string;
  icon: string;
  state: PaneState;
  selected: string[];
  dropOver: boolean;
  boxRef?: React.Ref<HTMLDivElement>;
  join: (dir: string, name: string) => string;
  parent: (path: string) => string;
  onSelect: (names: string[]) => void;
  onOpen: (path: string) => void;
  onMkdir: (name: string) => Promise<void>;
  onRename: (from: string, to: string) => Promise<void>;
  onRemove?: (names: string[]) => Promise<void>;
  onSend: (names: string[]) => void;
  onDragRow: (side: Side, name: string, e: React.PointerEvent) => void;
}

function Pane(p: PaneProps) {
  const { side, state, selected } = p;
  const [typed, setTyped] = useState(state.path);
  const [editing, setEditing] = useState<{ kind: "nova" | "renomear"; from?: string; value: string } | null>(null);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const anchor = useRef<number | null>(null);
  useEffect(() => setTyped(state.path), [state.path]);
  useEffect(() => {
    setEditing(null);
    setConfirm(null);
    setError(null);
  }, [state.path]);

  const atDrives = side === "local" && state.path === "";
  const selectedDir =
    selected.length === 1 ? state.entries.find((x) => x.name === selected[0] && (x.dir || x.link)) : undefined;
  const canUp = side === "local" ? !atDrives : state.path !== "/";
  const names = useMemo(() => state.entries.map((e) => e.name), [state.entries]);

  const run = (job: Promise<void>) => {
    setError(null);
    job.catch((e) => setError(String(e)));
  };

  const commitEdit = () => {
    if (!editing) return;
    const value = editing.value.trim();
    setEditing(null);
    if (!value || /[\\/]/.test(value) || value === "." || value === "..") {
      if (value) setError("Use só o nome, sem barras.");
      return;
    }
    if (editing.kind === "nova") run(p.onMkdir(value));
    else if (editing.from && value !== editing.from) run(p.onRename(editing.from, value));
  };

  const click = (e: React.MouseEvent, name: string, index: number) => {
    if (e.shiftKey && anchor.current !== null) {
      const [a, b] = [Math.min(anchor.current, index), Math.max(anchor.current, index)];
      p.onSelect(names.slice(a, b + 1));
      return;
    }
    anchor.current = index;
    if (e.ctrlKey || e.metaKey) {
      p.onSelect(selected.includes(name) ? selected.filter((n) => n !== name) : [...selected, name]);
    } else p.onSelect([name]);
  };

  const open = (entry: RemoteFile) => {
    if (entry.dir || entry.link) p.onOpen(p.join(state.path, entry.name));
    else p.onSend([entry.name]);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing || (e.target as HTMLElement).tagName === "INPUT") return;
    const one = selected.length === 1 ? state.entries.find((x) => x.name === selected[0]) : undefined;
    if (e.key === "Enter" && one) {
      e.preventDefault();
      open(one);
    } else if (e.key === "Backspace" && canUp) {
      e.preventDefault();
      p.onOpen(p.parent(state.path));
    } else if (e.key === "F2" && one && !atDrives) {
      e.preventDefault();
      setEditing({ kind: "renomear", from: one.name, value: one.name });
    } else if (e.key === "Delete" && p.onRemove && selected.length > 0) {
      e.preventDefault();
      setConfirm(selected);
    } else if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      p.onSelect(names);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const cur = one ? names.indexOf(one.name) : -1;
      const next = Math.min(names.length - 1, Math.max(0, cur + (e.key === "ArrowDown" ? 1 : -1)));
      if (names[next]) {
        anchor.current = next;
        p.onSelect([names[next]]);
      }
    }
  };

  return (
    <div
      ref={p.boxRef}
      className={`files__pane${p.dropOver ? " is-drop" : ""}`}
      data-pane={side}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className="files__bar">
        <span className="files__pane-title">
          <ShellIcon icon={p.icon} />
          {p.title}
        </span>
        <button
          className="files__tool"
          aria-label="Pasta de cima"
          title="Pasta de cima (Backspace)"
          disabled={!canUp}
          onClick={() => p.onOpen(p.parent(state.path))}
        >
          <Arrow dir="up" />
        </button>
        <button className="files__tool" aria-label="Atualizar" title="Atualizar" onClick={() => p.onOpen(state.path)}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            aria-hidden="true"
          >
            <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
          </svg>
        </button>
        <button className="row-btn" disabled={atDrives} onClick={() => setEditing({ kind: "nova", value: "" })}>
          Nova pasta
        </button>
      </div>
      <div className="files__path">
        <input
          aria-label={side === "local" ? "Pasta deste computador" : "Pasta no servidor"}
          value={typed}
          placeholder={side === "local" ? "Discos deste computador" : "/"}
          spellCheck={false}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") p.onOpen(typed.trim());
            if (e.key === "Escape") {
              e.stopPropagation();
              setTyped(state.path);
            }
          }}
        />
      </div>
      <div className="files__table" role="grid" aria-label={p.title} aria-multiselectable="true">
        <div className="files__row files__row--head" role="row">
          <span role="columnheader">Nome</span>
          <span role="columnheader" className="files__num">
            Tamanho
          </span>
          <span role="columnheader">Modificado</span>
          <span role="columnheader">{side === "local" ? "Atributos" : "Permissões"}</span>
        </div>
        <div className="files__rows">
          {canUp && (
            <div className="files__row" role="row" onDoubleClick={() => p.onOpen(p.parent(state.path))}>
              <span className="files__name">
                <FolderIcon />
                ..
              </span>
            </div>
          )}
          {editing?.kind === "nova" && (
            <div className="files__row is-editing" role="row">
              <span className="files__name">
                <FolderIcon />
                <EditName
                  value={editing.value}
                  onChange={(value) => setEditing({ ...editing, value })}
                  onCommit={commitEdit}
                  onCancel={() => setEditing(null)}
                />
              </span>
            </div>
          )}
          {state.entries.map((entry, i) => {
            const isSel = selected.includes(entry.name);
            const renaming = editing?.kind === "renomear" && editing.from === entry.name;
            return (
              <div
                key={entry.name}
                role="row"
                aria-selected={isSel}
                className={`files__row${isSel ? " is-selected" : ""}`}
                onClick={(e) => click(e, entry.name, i)}
                onDoubleClick={() => open(entry)}
                onPointerDown={(e) => !renaming && !atDrives && p.onDragRow(side, entry.name, e)}
                title={entry.link ? "Atalho (link simbólico)" : undefined}
              >
                <span className="files__name">
                  {entry.dir || entry.link ? <FolderIcon link={entry.link} /> : <FileIcon />}
                  {renaming ? (
                    <EditName
                      value={editing.value}
                      onChange={(value) => setEditing({ ...editing, value })}
                      onCommit={commitEdit}
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    <span className="files__label">{entry.name}</span>
                  )}
                </span>
                <span className="files__num">{entry.dir ? "" : formatSize(entry.size)}</span>
                <span className="files__muted">{formatDate(entry.modified)}</span>
                <span className="files__mode">{entry.mode}</span>
              </div>
            );
          })}
          {state.loading && state.entries.length === 0 && <p className="files__hint">Lendo a pasta…</p>}
          {!state.loading && !state.error && state.entries.length === 0 && (
            <p className="files__hint">Pasta vazia. Arraste arquivos para cá.</p>
          )}
        </div>
      </div>
      {(state.error || error) && <p className="files__error">{state.error || error}</p>}
      {selected.length > 0 && !confirm && (
        <div className="files__selbar">
          <span>{selected.length === 1 ? "1 selecionado" : `${selected.length} selecionados`}</span>
          {selectedDir && (
            <button className="link-btn" onClick={() => open(selectedDir)}>
              Abrir
            </button>
          )}
          {!atDrives && (
            <button className="link-btn" onClick={() => p.onSend(selected)}>
              {side === "local" ? "Enviar para o servidor" : "Baixar"}
            </button>
          )}
          {selected.length === 1 && !atDrives && (
            <button
              className="link-btn"
              onClick={() => setEditing({ kind: "renomear", from: selected[0], value: selected[0] })}
            >
              Renomear
            </button>
          )}
          {p.onRemove && (
            <button className="link-btn files__danger" onClick={() => setConfirm(selected)}>
              Apagar
            </button>
          )}
        </div>
      )}
      {confirm && p.onRemove && (
        <div className="files__confirm" role="alertdialog" aria-label="Confirmar apagar">
          <span>
            Apagar {confirm.length === 1 ? <b>{confirm[0]}</b> : `${confirm.length} itens`} no servidor? Pastas vão com
            tudo dentro, e não dá para desfazer.
          </span>
          <button className="row-btn" onClick={() => setConfirm(null)}>
            Cancelar
          </button>
          <button
            className="row-btn row-btn--danger"
            autoFocus
            onClick={() => {
              const list = confirm;
              setConfirm(null);
              run(p.onRemove!(list));
            }}
          >
            Apagar
          </button>
        </div>
      )}
    </div>
  );
}

function EditName({
  value,
  onChange,
  onCommit,
  onCancel,
}: {
  value: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  return (
    <input
      className="files__edit"
      autoFocus
      value={value}
      aria-label="Nome"
      onFocus={(e) => {
        const dot = e.target.value.lastIndexOf(".");
        e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
      }}
      onChange={(e) => onChange(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") onCommit();
        if (e.key === "Escape") onCancel();
      }}
      onBlur={onCommit}
    />
  );
}

// ---------- transferências ----------
function Transfers({
  list,
  running,
  speed,
  onCancel,
  onClear,
}: {
  list: Transfer[];
  running: number;
  speed: number;
  onCancel: (id: number) => void;
  onClear: () => void;
}) {
  return (
    <section className="files__transfers" aria-label="Transferências">
      <div className="files__transfers-head">
        <span className="files__caption">Transferências</span>
        <span className="files__muted">
          {running === 0 ? (list.length ? "nada em andamento" : "nenhuma ainda") : `${running} em andamento`}
        </span>
        <span className="files__spacer" />
        {running > 0 && (
          <span className="files__muted">
            Velocidade <b>{formatSize(Math.round(speed))}/s</b>
          </span>
        )}
        <button className="row-btn" disabled={list.length === running} onClick={onClear}>
          Limpar concluídas
        </button>
      </div>
      {list.length === 0 && (
        <p className="files__hint">
          Selecione e use as setas do meio, arraste de um lado para o outro ou solte arquivos do Windows no lado do
          servidor.
        </p>
      )}
      {list.map((t) => {
        const p = t.progress;
        const st = p?.state ?? "contando";
        const pct = p && p.total > 0 ? Math.min(100, (p.done / p.total) * 100) : st === "concluido" ? 100 : 0;
        const active = st === "contando" || st === "copiando";
        const status =
          st === "contando"
            ? "contando…"
            : st === "copiando"
              ? `${formatSize(Math.round(t.speed))}/s · ${formatEta((p!.total - p!.done) / Math.max(1, t.speed))}`
              : st === "concluido"
                ? `concluído${p && p.totalFiles > 1 ? ` · ${p.totalFiles} arquivos` : ""}`
                : st === "cancelado"
                  ? "cancelado"
                  : `Erro: ${p?.error ?? "falhou"}`;
        return (
          <div key={t.id} className={`files__transfer is-${st}`}>
            <span className={`files__dir${t.upload ? " is-up" : ""}`} aria-label={t.upload ? "Envio" : "Download"}>
              {st === "erro" ? "!" : <Arrow dir={t.upload ? "up" : "down"} />}
            </span>
            <span className="files__tlabel" title={p?.current || undefined}>
              {t.label}
              {p && p.totalFiles > 1 ? ` (${p.totalFiles} arquivos)` : ""} → {t.target || "este computador"}
            </span>
            <span className="files__progress">
              <span style={{ width: `${pct}%` }} />
            </span>
            <span className="files__tstatus" title={st === "erro" ? (p?.error ?? undefined) : undefined}>
              {status}
            </span>
            {active ? (
              <button className="row-btn" onClick={() => onCancel(t.id)}>
                Cancelar
              </button>
            ) : (
              <span />
            )}
          </div>
        );
      })}
    </section>
  );
}

// ---------- ícones ----------
function Arrow({ dir }: { dir: "up" | "down" | "left" | "right" }) {
  const d = {
    up: "M12 19V5M5 12l7-7 7 7",
    down: "M12 5v14M5 12l7 7 7-7",
    left: "M19 12H5M12 5l-7 7 7 7",
    right: "M5 12h14M12 5l7 7-7 7",
  }[dir];
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      aria-hidden="true"
    >
      <path d={d} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function FolderIcon({ link }: { link?: boolean }) {
  return (
    <svg
      className="files__icon"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      {link && <path d="M10 14h5m-2-2 2 2-2 2" />}
    </svg>
  );
}

function FileIcon() {
  return (
    <svg
      className="files__icon"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <path d="M14 3v6h6" />
    </svg>
  );
}
