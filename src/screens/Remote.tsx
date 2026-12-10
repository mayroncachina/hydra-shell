// SPDX-License-Identifier: GPL-3.0-or-later
// Kubernetes, túneis e arquivos por SFTP.
import { useEffect, useState } from "react";
import { core, system, type Entry, type TunnelSpec } from "../core";
import { bytes, errorText, when } from "../lib/text";
import { Empty, Field, Screen, Status, ask, confirmThen, run, useLoad } from "../components/ui";
import { useApp } from "../store/app";
import { Icon } from "../theme/icons";
import { ContextPicker } from "./Containers";

export function Kubernetes() {
  const context = useApp((s) => s.dockerContext);
  const openTab = useApp((s) => s.openTab);
  const { data, error, loading, reload } = useLoad(() => core.pods(context), [context]);
  const [query, setQuery] = useState("");
  const list = (data ?? []).filter((p) => `${p.namespace} ${p.name}`.includes(query));
  return (
    <Screen title="Kubernetes" subtitle="Usa o kubectl e o contexto atual de onde você escolher." actions={<><ContextPicker /><button className="button" onClick={reload}>Atualizar</button></>}>
      <input id="pod-filter" aria-label="Filtrar pods" placeholder="Filtrar por namespace ou nome…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <Status error="" loading={loading} />
      {error && <Empty title="Não foi possível listar os pods" icon="kubernetes"><p className="error">{error}</p><p className="muted">Instale o kubectl e confira o contexto atual.</p></Empty>}
      {data?.length === 0 && <Empty title="Nenhum pod" icon="kubernetes" />}
      {!!list.length && (
        <table>
          <thead><tr><th>Namespace</th><th>Pod</th><th>Estado</th><th>Prontos</th><th>Reinícios</th><th /></tr></thead>
          <tbody>{list.map((p) => (
            <tr key={`${p.namespace}/${p.name}`}>
              <td>{p.namespace}</td><td>{p.name}</td>
              <td className={p.phase === "Running" ? "ok" : p.phase === "Failed" ? "fail" : "warn"}>{p.phase}</td>
              <td>{p.ready}</td><td>{p.restarts}</td>
              <td className="row-gap">
                <button className="button small" onClick={() => openTab({ kind: "pod", context, namespace: p.namespace, pod: p.name, logs: true }, { group: "Kubernetes" })}>Logs</button>
                <button className="button small" onClick={() => openTab({ kind: "pod", context, namespace: p.namespace, pod: p.name, logs: false }, { group: "Kubernetes" })}>Shell</button>
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Screen>
  );
}

export function Tunnels() {
  const hosts = useApp((s) => s.hosts);
  const { data, error, reload } = useLoad(() => core.tunnels(), []);
  const [host, setHost] = useState("");
  const [spec, setSpec] = useState<TunnelSpec>({ kind: "local", listen_port: 8080, target_host: "127.0.0.1", target_port: 80 });
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    setFailure("");
    try {
      await core.openTunnel(host, spec);
      reload();
    } catch (e) {
      setFailure(`${errorText(e)}. Se for a primeira conexão ou faltar senha, abra um terminal neste host antes.`);
    }
    setBusy(false);
  };
  return (
    <Screen title="Túneis" subtitle="As portas abertas nesta máquina escutam só em 127.0.0.1.">
      <div className="card">
        <div className="grid3">
          <Field label="Host SSH">
            <select id="tunnel-host" value={host} onChange={(e) => setHost(e.target.value)}>
              <option value="">Escolha…</option>{hosts.map((h) => <option key={h.id} value={h.id}>{h.nome}</option>)}
            </select>
          </Field>
          <Field label="Tipo">
            <select id="tunnel-kind" value={spec.kind} onChange={(e) => setSpec({ ...spec, kind: e.target.value as TunnelSpec["kind"] })}>
              <option value="local">Local: porta daqui → destino visto pelo servidor</option>
              <option value="remoto">Remoto: porta do servidor → destino visto daqui</option>
              <option value="dinamico">Dinâmico: proxy SOCKS</option>
            </select>
          </Field>
          <Field label={spec.kind === "remoto" ? "Porta no servidor" : "Porta aqui"}>
            <input id="tunnel-port" type="number" value={spec.listen_port} onChange={(e) => setSpec({ ...spec, listen_port: Number(e.target.value) })} />
          </Field>
          {spec.kind !== "dinamico" && <>
            <Field label="Destino"><input id="tunnel-target" value={spec.target_host} onChange={(e) => setSpec({ ...spec, target_host: e.target.value })} /></Field>
            <Field label="Porta do destino"><input id="tunnel-target-port" type="number" value={spec.target_port} onChange={(e) => setSpec({ ...spec, target_port: Number(e.target.value) })} /></Field>
          </>}
        </div>
        <button className="button primary" disabled={!host || busy} onClick={() => void open()}>{busy ? "Abrindo…" : "Abrir túnel"}</button>
        <Status error={failure} />
      </div>
      <Status error={error} />
      {data?.length === 0 && <Empty title="Nenhum túnel ativo" icon="tunnel" />}
      {!!data?.length && (
        <table>
          <thead><tr><th>Tipo</th><th>Porta</th><th>Destino</th><th>Via</th><th /></tr></thead>
          <tbody>{data.map((t) => (
            <tr key={t.id}>
              <td>{t.spec.kind}</td><td>{t.port}</td>
              <td>{t.spec.kind === "dinamico" ? "SOCKS5" : `${t.spec.target_host}:${t.spec.target_port}`}</td>
              <td>{hosts.find((h) => h.id === t.host)?.nome ?? t.host}</td>
              <td><button className="button small" onClick={() => run(async () => { await core.closeTunnel(t.id); reload(); })}>Fechar</button></td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Screen>
  );
}

const joinPath = (dir: string, name: string) => `${dir.replace(/\/$/, "")}/${name}`;

export function Sftp() {
  const hosts = useApp((s) => s.hosts);
  const focusedHost = useApp((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTab);
    const target = tab && s.sessions[tab.focus]?.target;
    return target?.kind === "ssh" ? target.host : "";
  });
  const [host, setHost] = useState(focusedHost);
  const [path, setPath] = useState(".");
  const [listing, setListing] = useState<{ path: string; entries: Entry[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = (to = path) => {
    if (!host) return;
    setBusy("Carregando…");
    core.sftpList(host, to)
      .then((l) => { setListing(l); setPath(l.path); setError(""); })
      .catch((e) => setError(`${errorText(e)}. Se for a primeira conexão ou faltar senha, abra um terminal neste host antes.`))
      .finally(() => setBusy(""));
  };
  useEffect(() => { setListing(null); load("."); }, [host]);

  const transfer = async (upload: boolean, local: string, remote: string) => {
    setBusy(`${upload ? "Enviando" : "Baixando"} ${remote}…`);
    try {
      await core.sftpTransfer(host, upload, local, remote);
      useApp.getState().notify("Transferência concluída");
    } catch (e) {
      useApp.getState().notify(errorText(e));
    }
    setBusy("");
    load();
  };
  useEffect(() => {
    if (!host || !listing) return;
    let stop = () => {};
    let alive = true;
    void system.onFileDrop(async (paths) => {
      for (const file of paths) await transfer(true, file, joinPath(listing.path, file.split(/[\\/]/).pop()!));
    }).then((s) => (alive ? (stop = s) : s()));
    return () => { alive = false; stop(); };
  }, [host, listing]);

  const change = (action: string, target: string, to?: string) =>
    run(async () => { await core.sftpChange(host, action, target, to); load(); });

  return (
    <Screen title="Arquivos (SFTP)" subtitle="Arraste arquivos para a janela para enviar." actions={
      <select aria-label="Host" value={host} onChange={(e) => setHost(e.target.value)}>
        <option value="">Escolha um host…</option>{hosts.map((h) => <option key={h.id} value={h.id}>{h.nome}</option>)}
      </select>
    }>
      {!host && <Empty title="Escolha um servidor" icon="folder" />}
      {host && (
        <>
          <div className="row-gap">
            <button className="button small" onClick={() => load(path.replace(/\/[^/]+$/, "") || "/")}>↑ Voltar</button>
            <input id="sftp-path" aria-label="Caminho" value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => e.key === "Enter" && load()} />
            <button className="button small" onClick={() => ask("Nova pasta", "Nome", (name) => change("mkdir", joinPath(path, name)))}>Nova pasta</button>
            <button className="button small primary" onClick={() => run(async () => {
              const file = await system.pickFile("Enviar arquivo");
              if (file) await transfer(true, file, joinPath(path, file.split(/[\\/]/).pop()!));
            })}>Enviar arquivo</button>
          </div>
          {busy && <p className="muted" role="status">{busy}</p>}
          <Status error={error} />
          <table>
            <thead><tr><th>Nome</th><th>Tamanho</th><th>Modificado</th><th /></tr></thead>
            <tbody>{listing?.entries.map((e) => {
              const full = joinPath(listing.path, e.name);
              return (
                <tr key={e.name}>
                  <td className="row-gap">
                    <Icon name={e.dir ? "folder" : "code"} size={13} />
                    {e.dir ? <button className="link" onClick={() => load(full)}>{e.name}</button> : <span>{e.name}</span>}
                    {e.link && <span className="badge">atalho</span>}
                  </td>
                  <td>{e.dir ? "" : bytes(e.size)}</td>
                  <td className="muted">{e.modified ? when(e.modified) : ""}</td>
                  <td className="row-gap">
                    {!e.dir && <button className="button small" onClick={() => run(async () => {
                      const to = await system.saveAs("Baixar arquivo", e.name);
                      if (to) await transfer(false, to, full);
                    })}>Baixar</button>}
                    <button className="button small" onClick={() => ask("Renomear", "Novo nome", (name) => change("rename", full, joinPath(listing.path, name)), e.name)}>Renomear</button>
                    <button className="button small" onClick={() => confirmThen("Excluir no servidor", `Excluir ${full}? Não há como desfazer.`, "Excluir", () => change(e.dir ? "rmdir" : "remove", full))}>Excluir</button>
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
          {listing?.entries.length === 0 && <p className="muted">Pasta vazia.</p>}
        </>
      )}
    </Screen>
  );
}
