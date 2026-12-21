// SPDX-License-Identifier: GPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from "react";
import {
  downloadFile,
  envValue,
  inspectContainer,
  listFiles,
  uploadFile,
  type Container,
  type ContainerInspect,
  type DockerContext,
  type FileEntry,
} from "../core";

interface Props {
  context: DockerContext;
  container: Container;
  onBack: () => void;
  onNotice: (text: string) => void;
}

type View = "inspecionar" | "arquivos";

/** Detalhes de um container: Inspecionar e Arquivos. */
export function ContainerDetail({ context, container, onBack, onNotice }: Props) {
  const [view, setView] = useState<View>("inspecionar");
  const running = container.state === "running";

  return (
    <div className="detail">
      <div className="detail__head">
        <button className="row-btn" onClick={onBack} title="Voltar (Esc)">
          ← Containers
        </button>
        <strong>{container.name}</strong>
        <span className="detail__image mono">{container.image}</span>
        <div className="detail__tabs" role="tablist">
          {(["inspecionar", "arquivos"] as View[]).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              className={`containers__place${view === v ? " is-selected" : ""}`}
              onClick={() => setView(v)}
            >
              {v === "inspecionar" ? "Inspecionar" : "Arquivos"}
            </button>
          ))}
        </div>
      </div>
      {view === "inspecionar" ? (
        <InspectView context={context} container={container} onNotice={onNotice} />
      ) : running ? (
        <FilesView context={context} container={container} onNotice={onNotice} />
      ) : (
        <div className="containers__empty">O container precisa estar rodando para ver os arquivos.</div>
      )}
    </div>
  );
}

function InspectView({ context, container, onNotice }: Omit<Props, "onBack">) {
  const [info, setInfo] = useState<ContainerInspect | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});

  useEffect(() => {
    inspectContainer(context, container.id)
      .then(setInfo)
      .catch((err) => setError(String(err)));
  }, [context, container.id]);

  const reveal = (key: string) => {
    envValue(context, container.id, key)
      .then((value) => setRevealed((r) => ({ ...r, [key]: value })))
      .catch((err) => onNotice(String(err)));
  };

  if (error) return <div className="containers__empty containers__empty--error">{error}</div>;
  if (!info) return <div className="containers__empty">Lendo…</div>;

  const facts: [string, string][] = [
    ["Estado", [info.state, info.health && `(${info.health})`].filter(Boolean).join(" ")],
    ["Imagem", info.image],
    ["Comando", info.command],
    ["Pasta", info.workingDir],
    ["Usuário", info.user || "root (padrão)"],
    ["Reinício", `${info.restartPolicy || "não"} · ${info.restartCount} vezes`],
    ["Criado", formatDate(info.created)],
    ["Iniciado", formatDate(info.started)],
    ["ID", info.id],
  ];

  return (
    <div className="detail__body">
      <section className="detail__section">
        <h3>Resumo</h3>
        <dl className="facts">
          {facts
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd className="mono">{v}</dd>
              </div>
            ))}
        </dl>
      </section>

      <section className="detail__section">
        <h3>
          Variáveis de ambiente <small>{info.env.length}</small>
        </h3>
        <p className="detail__hint">Valores que parecem senha, token ou chave ficam ocultos até você pedir.</p>
        <table className="kv">
          <tbody>
            {info.env.map((e) => (
              <tr key={e.key}>
                <th className="mono">{e.key}</th>
                <td className="mono">
                  {e.secret && revealed[e.key] === undefined ? (
                    <button className="row-btn" onClick={() => reveal(e.key)}>
                      ••••• mostrar
                    </button>
                  ) : (
                    (e.value ?? revealed[e.key])
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="detail__section">
        <h3>Portas</h3>
        {info.ports.length ? (
          <ul className="plain mono">
            {info.ports.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : (
          <p className="detail__hint">Nenhuma porta exposta.</p>
        )}
      </section>

      <section className="detail__section">
        <h3>Volumes e pastas</h3>
        {info.mounts.length ? (
          <table className="kv">
            <tbody>
              {info.mounts.map((m) => (
                <tr key={m.destination}>
                  <th className="mono">{m.destination}</th>
                  <td className="mono">
                    {m.kind} · {m.source}
                    {m.readOnly && " · só leitura"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="detail__hint">Nenhum volume.</p>
        )}
      </section>

      <section className="detail__section">
        <h3>Redes</h3>
        <table className="kv">
          <tbody>
            {info.networks.map((n) => (
              <tr key={n.name}>
                <th className="mono">{n.name}</th>
                <td className="mono">
                  {n.ip || "sem IP"}
                  {n.gateway && ` · gateway ${n.gateway}`}
                  {n.aliases.length > 0 && ` · ${n.aliases.join(", ")}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {info.labels.length > 0 && (
        <section className="detail__section">
          <h3>
            Labels <small>{info.labels.length}</small>
          </h3>
          <table className="kv">
            <tbody>
              {info.labels.map(([k, v]) => (
                <tr key={k}>
                  <th className="mono">{k}</th>
                  <td className="mono">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

function FilesView({ context, container, onNotice }: Omit<Props, "onBack">) {
  const [path, setPath] = useState("/");
  const [typed, setTyped] = useState("/");
  const [entries, setEntries] = useState<FileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [overwrite, setOverwrite] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(
    (dir: string) => {
      setEntries(null);
      setError(null);
      listFiles(context, container.id, dir)
        .then((list) => {
          setEntries(list);
          setPath(dir);
          setTyped(dir);
        })
        .catch((err) => setError(String(err)));
    },
    [context, container.id],
  );

  useEffect(() => load("/"), [load]);

  const parent = path === "/" ? null : path.replace(/\/[^/]+\/?$/, "") || "/";
  const join = (name: string) => `${path.replace(/\/$/, "")}/${name}`;

  const download = (entry: FileEntry) => {
    setBusy(`Baixando ${entry.name}…`);
    downloadFile(context, container.id, entry.path, entry.kind === "dir")
      .then((saved) => onNotice(`Salvo em ${saved}`))
      .catch((err) => onNotice(`${entry.name}: ${String(err)}`))
      .finally(() => setBusy(null));
  };

  const upload = (file: File, replace: boolean) => {
    setOverwrite(null);
    setBusy(`Enviando ${file.name}…`);
    uploadFile(context, container.id, join(file.name), file, replace)
      .then(() => {
        onNotice(`${file.name} enviado para ${path}`);
        load(path);
      })
      .catch((err) => {
        const text = String(err);
        if (text.includes("Já existe")) setOverwrite(file);
        else onNotice(`${file.name}: ${text}`);
      })
      .finally(() => setBusy(null));
  };

  return (
    <div className="detail__body detail__body--files">
      <form
        className="files__bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.startsWith("/")) load(typed);
        }}
      >
        <button type="button" className="row-btn" disabled={!parent} onClick={() => parent && load(parent)}>
          ↑ Acima
        </button>
        <input
          className="containers__search mono"
          value={typed}
          spellCheck={false}
          onChange={(e) => setTyped(e.target.value)}
          aria-label="Pasta"
        />
        <button type="button" className="row-btn" onClick={() => load(path)}>
          Atualizar
        </button>
        <button type="button" className="row-btn" onClick={() => fileInput.current?.click()} disabled={!!busy}>
          Enviar arquivo…
        </button>
        <input
          ref={fileInput}
          type="file"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) upload(file, false);
          }}
        />
      </form>
      {busy && <div className="files__status">{busy}</div>}
      {overwrite && (
        <div className="files__status">
          {overwrite.name} já existe em {path}.{" "}
          <button className="row-btn row-btn--danger" onClick={() => upload(overwrite, true)}>
            Substituir
          </button>{" "}
          <button className="row-btn" onClick={() => setOverwrite(null)}>
            Cancelar
          </button>
        </div>
      )}
      {error && <div className="containers__empty containers__empty--error">{error}</div>}
      {!error && entries === null && <div className="containers__empty">Lendo…</div>}
      {entries?.length === 0 && <div className="containers__empty">Pasta vazia.</div>}
      {entries && entries.length > 0 && (
        <table className="files">
          <tbody>
            {entries.map((f) => (
              <tr key={f.path} onDoubleClick={() => (f.kind === "dir" ? load(f.path) : download(f))}>
                <td className="files__icon">{f.kind === "dir" ? "📁" : f.kind === "link" ? "↪" : "·"}</td>
                <td className="files__name mono">
                  {f.kind === "dir" ? (
                    <button className="link-btn" onClick={() => load(f.path)}>
                      {f.name}/
                    </button>
                  ) : (
                    f.name
                  )}
                </td>
                <td className="files__size mono">{f.kind === "file" ? formatSize(f.size) : ""}</td>
                <td className="files__date mono">{formatDate(new Date(f.modified * 1000).toISOString())}</td>
                <td className="files__actions">
                  {(f.kind === "file" || f.kind === "dir") && (
                    <button
                      className="row-btn"
                      disabled={!!busy}
                      title={f.kind === "dir" ? "Baixar a pasta como .tar" : "Baixar para Downloads"}
                      onClick={() => download(f)}
                    >
                      Baixar
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

function formatDate(iso: string): string {
  if (!iso || iso.startsWith("0001")) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}
