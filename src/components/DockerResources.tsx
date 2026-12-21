// SPDX-License-Identifier: GPL-3.0-or-later
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  listResources,
  resourceAction,
  type DockerContext,
  type DockerRow,
  type ResourceAction,
  type ResourceKind,
} from "../core";

interface Props {
  context: DockerContext;
  kind: ResourceKind;
  filter: string;
  onNotice: (text: string) => void;
  /** Compose: abre os logs do projeto numa aba. */
  onComposeLogs: (project: string) => void;
}

interface Column {
  title: string;
  get: (row: DockerRow) => string;
  mono?: boolean;
  wide?: boolean;
}

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

const COLUMNS: Record<ResourceKind, Column[]> = {
  images: [
    { title: "Imagem", get: (r) => `${str(r.Repository)}:${str(r.Tag)}`, mono: true, wide: true },
    { title: "ID", get: (r) => str(r.ID).replace("sha256:", "").slice(0, 12), mono: true },
    { title: "Tamanho", get: (r) => str(r.Size) },
    { title: "Criada", get: (r) => str(r.CreatedSince) },
  ],
  volumes: [
    { title: "Volume", get: (r) => str(r.Name), mono: true, wide: true },
    { title: "Driver", get: (r) => str(r.Driver) },
    { title: "Projeto", get: (r) => label(r, "com.docker.compose.project") },
  ],
  networks: [
    { title: "Rede", get: (r) => str(r.Name), mono: true, wide: true },
    { title: "Driver", get: (r) => str(r.Driver) },
    { title: "Escopo", get: (r) => str(r.Scope) },
    { title: "ID", get: (r) => str(r.ID).slice(0, 12), mono: true },
  ],
  compose: [
    { title: "Projeto", get: (r) => str(r.Name), mono: true },
    { title: "Estado", get: (r) => str(r.Status) },
    { title: "Arquivos", get: (r) => str(r.ConfigFiles), mono: true, wide: true },
  ],
};

/** Nome usado nas ações. Imagem: `repo:tag` (o ID pode ter várias tags); sem tag, o ID. */
function rowName(kind: ResourceKind, row: DockerRow): string {
  if (kind !== "images") return str(row.Name);
  const tagged = str(row.Repository) !== "<none>" && str(row.Tag) !== "<none>";
  return tagged ? `${str(row.Repository)}:${str(row.Tag)}` : str(row.ID);
}

function label(row: DockerRow, key: string): string {
  const match = str(row.Labels)
    .split(",")
    .map((pair) => pair.split("="))
    .find(([k]) => k === key);
  return match?.[1] ?? "";
}

/** Redes que o Docker cria e não deixa remover. */
const BUILTIN_NETWORKS = new Set(["bridge", "host", "none"]);

const ACTION_LABEL: Record<ResourceAction, string> = {
  remove: "Removendo…",
  up: "Subindo…",
  start: "Iniciando…",
  stop: "Parando…",
  restart: "Reiniciando…",
  down: "Derrubando…",
};

const CONFIRM_TEXT: Partial<Record<ResourceKind, string>> = {
  images: "Remover a imagem",
  volumes: "Apagar o volume e os dados dele",
  networks: "Remover a rede",
};

/** Imagens, volumes, redes ou projetos compose de um Docker. */
export function DockerResources({ context, kind, filter, onNotice, onComposeLogs }: Props) {
  const [rows, setRows] = useState<DockerRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, ResourceAction>>({});
  const [confirm, setConfirm] = useState<{ name: string; action: ResourceAction } | null>(null);

  const refresh = useCallback(() => {
    listResources(context, kind)
      .then((list) => {
        setRows(list);
        setError(null);
      })
      .catch((err) => setError(String(err)));
  }, [context, kind]);

  useEffect(() => {
    setRows(null);
    setConfirm(null);
    refresh();
  }, [refresh]);

  const columns = COLUMNS[kind];
  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return (rows ?? []).filter((r) => !needle || columns.some((c) => c.get(r).toLowerCase().includes(needle)));
  }, [rows, filter, columns]);

  const act = async (name: string, action: ResourceAction) => {
    setConfirm(null);
    setBusy((b) => ({ ...b, [name]: action }));
    try {
      await resourceAction(context, kind, name, action);
      refresh();
    } catch (err) {
      onNotice(`${name}: ${String(err)}`);
    } finally {
      setBusy(({ [name]: _, ...rest }) => rest);
    }
  };

  if (error) return <div className="containers__empty containers__empty--error">{error}</div>;
  if (!rows) return <div className="containers__empty">Lendo…</div>;
  if (!visible.length) return <div className="containers__empty">{rows.length ? `Nada com “${filter}”.` : "Nada aqui."}</div>;

  return (
    <table className="resources">
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.title}>{c.title}</th>
          ))}
          <th />
        </tr>
      </thead>
      <tbody>
        {visible.map((row) => {
          const name = rowName(kind, row);
          const doing = busy[name];
          const asking = confirm?.name === name ? confirm.action : null;
          const running = kind === "compose" && str(row.Status).includes("running");
          return (
            <tr key={name}>
              {columns.map((c) => (
                <td key={c.title} className={`${c.mono ? "mono" : ""}${c.wide ? " resources__wide" : ""}`}>
                  {c.get(row)}
                </td>
              ))}
              <td className="resources__actions">
                {doing ? (
                  <span className="container-row__busy">{ACTION_LABEL[doing]}</span>
                ) : asking ? (
                  <>
                    <button className="row-btn row-btn--danger" onClick={() => void act(name, asking)}>
                      {asking === "down" ? "Derrubar (remove os containers)" : (CONFIRM_TEXT[kind] ?? "Confirmar")}
                    </button>
                    <button className="row-btn" onClick={() => setConfirm(null)}>
                      Cancelar
                    </button>
                  </>
                ) : kind === "compose" ? (
                  <>
                    <button className="row-btn" onClick={() => onComposeLogs(name)}>
                      Logs
                    </button>
                    <button className="row-btn" title="docker compose up -d" onClick={() => void act(name, "up")}>
                      Subir
                    </button>
                    <button className="row-btn" disabled={!running} onClick={() => void act(name, "restart")}>
                      Reiniciar
                    </button>
                    <button className="row-btn" disabled={!running} onClick={() => void act(name, "stop")}>
                      Parar
                    </button>
                    <button
                      className="row-btn row-btn--quiet-danger"
                      title="docker compose down: para e remove os containers (volumes ficam)"
                      onClick={() => setConfirm({ name, action: "down" })}
                    >
                      Derrubar
                    </button>
                  </>
                ) : (
                  <button
                    className="row-btn row-btn--quiet-danger"
                    disabled={kind === "networks" && BUILTIN_NETWORKS.has(name)}
                    title="Remover"
                    onClick={() => setConfirm({ name, action: "remove" })}
                  >
                    ✕
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
