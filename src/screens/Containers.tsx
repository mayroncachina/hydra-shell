// SPDX-License-Identifier: GPL-3.0-or-later
// Containers (local ou remoto via SSH), com logs, shell, stats, inspect e arquivos.
import { useEffect, useRef, useState } from "react";
import { core, system, type Container, type Stats } from "../core";
import { bytes } from "../lib/text";
import { Empty, Screen, Status, Tabs, confirmThen, run, useLoad } from "../components/ui";
import { useApp } from "../store/app";
import { Icon } from "../theme/icons";

export function ContextPicker() {
  const hosts = useApp((s) => s.hosts);
  const context = useApp((s) => s.dockerContext);
  return (
    <select aria-label="Onde" value={context} onChange={(e) => useApp.setState({ dockerContext: e.target.value })}>
      <option value="">Esta máquina</option>
      {hosts.map((h) => <option key={h.id} value={h.id}>{h.nome} (SSH)</option>)}
    </select>
  );
}

function Logs({ context, id }: { context: string; id: string }) {
  const [lines, setLines] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [follow, setFollow] = useState(true);
  const [error, setError] = useState("");
  const box = useRef<HTMLPreElement>(null);

  useEffect(() => {
    let stop = () => {};
    let alive = true;
    let pending: string[] = [];
    setLines([]);
    setError("");
    const flush = setInterval(() => {
      if (!pending.length) return;
      const batch = pending;
      pending = [];
      setLines((l) => [...l, ...batch].slice(-5000));
    }, 150);
    core.containerLogs(context, id, follow, (line) => pending.push(line))
      .then((s) => (alive ? (stop = s) : s()))
      .catch((e) => alive && setError(String(e)));
    return () => { alive = false; clearInterval(flush); stop(); };
  }, [context, id, follow]);

  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, follow]);

  const shown = filter ? lines.filter((l) => l.toLowerCase().includes(filter.toLowerCase())) : lines;
  return (
    <>
      <div className="row-gap">
        <input id="log-filter" aria-label="Filtrar logs" placeholder="Filtrar logs…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="button small" aria-pressed={follow} onClick={() => setFollow(!follow)}>Acompanhar</button>
        <button className="button small" onClick={() => run(() => system.copy(shown.join("\n")), "Logs copiados")}>Copiar</button>
      </div>
      <Status error={error} />
      <pre className="log" ref={box}>{shown.map((l, i) => <div key={i} className={/error|erro|fatal|panic/i.test(l) ? "fail" : /warn/i.test(l) ? "warn" : ""}>{l}</div>)}</pre>
    </>
  );
}

function StatsView({ context, id }: { context: string; id: string }) {
  const [history, setHistory] = useState<Stats[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    setHistory([]);
    const read = () => core.containerStats(context, id)
      .then((s) => alive && setHistory((h) => [...h, s].slice(-60)))
      .catch((e) => alive && setError(String(e)));
    void read();
    const timer = setInterval(read, 2000);
    return () => { alive = false; clearInterval(timer); };
  }, [context, id]);
  const last = history[history.length - 1];
  if (!last) return <Status error={error} loading />;
  const line = (values: number[], max: number) => (
    <svg viewBox="0 0 60 20" preserveAspectRatio="none" className="spark" aria-hidden="true">
      <polyline fill="none" stroke="currentColor" strokeWidth="0.5"
        points={values.map((v, i) => `${60 - values.length + i},${20 - (Math.min(v, max) / (max || 1)) * 19}`).join(" ")} />
    </svg>
  );
  return (
    <div className="cards">
      <div className="card"><h3>CPU</h3><strong>{last.cpu_percent.toFixed(1)}%</strong>{line(history.map((s) => s.cpu_percent), Math.max(100, ...history.map((s) => s.cpu_percent)))}</div>
      <div className="card"><h3>Memória</h3><strong>{bytes(last.memory)} de {bytes(last.memory_limit)}</strong>{line(history.map((s) => s.memory), Math.max(...history.map((s) => s.memory)) * 1.2)}</div>
      <div className="card"><h3>Rede</h3><strong>↓ {bytes(last.rx)} · ↑ {bytes(last.tx)}</strong></div>
    </div>
  );
}

function Inspect({ context, id }: { context: string; id: string }) {
  const { data, error, loading } = useLoad(() => core.containerInspect(context, id), [context, id]);
  return (
    <>
      <p className="muted">Valores de variáveis que parecem segredos vêm mascarados.</p>
      <Status error={error} loading={loading} />
      {data && <pre className="log">{JSON.stringify(data, null, 2)}</pre>}
    </>
  );
}

function Files({ context, id }: { context: string; id: string }) {
  const [path, setPath] = useState("/");
  const { data, error, loading, reload } = useLoad(() => core.containerFiles(context, id, path), [context, id, path]);
  const entries = (data ?? "").split("\n").slice(1).filter(Boolean).map((line) => {
    // permissões, links, dono, grupo, tamanho, data (3 campos), nome
    const parts = line.split(/\s+/);
    const name = parts.slice(8).join(" ");
    return { name: name.replace(/\/$/, "").split(" -> ")[0], dir: name.endsWith("/"), size: Number(parts[4]) || 0 };
  });
  const join = (name: string) => `${path.replace(/\/$/, "")}/${name}`;
  return (
    <>
      <div className="row-gap">
        <button className="button small" disabled={path === "/"} onClick={() => setPath(path.replace(/\/[^/]+$/, "") || "/")}>↑ Voltar</button>
        <code>{path}</code>
        <div className="grow" />
        <button className="button small" onClick={() => run(async () => {
          const file = await system.pickFile("Enviar para o container");
          if (!file) return;
          await core.containerCopy(context, id, true, file, path);
          reload();
        }, "Cópia concluída")}>Enviar arquivo</button>
      </div>
      <Status error={error} loading={loading} />
      <ul className="options static">
        {entries.map((e) => (
          <li key={e.name}>
            <Icon name={e.dir ? "folder" : "code"} size={13} />
            {e.dir ? <button className="link" onClick={() => setPath(join(e.name))}>{e.name}</button> : <span>{e.name}</span>}
            <small>{e.dir ? "" : bytes(e.size)}</small>
            <button className="button small" onClick={() => run(async () => {
              const target = await system.saveAs("Salvar do container", `${e.name}.tar`);
              if (target) await core.containerCopy(context, id, false, target, join(e.name));
            })}>Baixar (.tar)</button>
          </li>
        ))}
      </ul>
    </>
  );
}

function ContainerList({ context }: { context: string }) {
  const { data, error, loading, reload } = useLoad(() => core.containers(context), [context]);
  const [selected, setSelected] = useState("");
  const [tab, setTab] = useState<"logs" | "stats" | "inspect" | "files">("logs");
  const [query, setQuery] = useState("");
  const openTab = useApp((s) => s.openTab);
  const host = useApp((s) => s.hosts.find((h) => h.id === context));
  useEffect(() => {
    const timer = setInterval(reload, 5000);
    return () => clearInterval(timer);
  }, [context]);
  const list = (data ?? []).filter((c) => `${c.name} ${c.image} ${c.project}`.toLowerCase().includes(query.toLowerCase()));
  const current = data?.find((c) => c.id === selected);
  const projects = [...new Set(list.map((c) => c.project))].sort();
  const act = (c: Container, action: string) => run(async () => { await core.containerAction(context, c.id, action); reload(); });

  if (error) {
    return (
      <Empty title="Docker indisponível" icon="docker">
        <p className="error">{error}</p>
        <p className="muted">Confira se o Docker está rodando{context ? " no servidor e se o usuário pode usar /var/run/docker.sock" : " nesta máquina"}.</p>
        <button className="button" onClick={reload}>Tentar de novo</button>
      </Empty>
    );
  }
  return (
    <div className="master-detail">
      <div>
        <input id="container-filter" aria-label="Filtrar containers" placeholder="Filtrar containers…" value={query} onChange={(e) => setQuery(e.target.value)} />
        {loading && !data && <Status error="" loading />}
        {data?.length === 0 && <Empty title="Nenhum container" icon="docker" />}
        {projects.map((project) => {
          const members = list.filter((c) => c.project === project);
          return (
            <div key={project}>
              <div className="group-head">
                <h3>{project || "Avulsos"}</h3>
                {project && <>
                  <button className="button small" onClick={() => members.forEach((c) => act(c, "start"))}>Subir</button>
                  <button className="button small" onClick={() => confirmThen("Parar projeto", `Parar ${members.length} container(s) de ${project}?`, "Parar", () => members.forEach((c) => act(c, "stop")))}>Parar</button>
                </>}
              </div>
              <ul className="options">
                {members.map((c) => (
                  <li key={c.id} aria-selected={c.id === selected}>
                    <button className="link grow" onClick={() => setSelected(c.id)}>
                      <i className={`dot ${c.state === "running" ? "ok" : c.state === "restarting" ? "warn" : "off"}`} />
                      <span>{c.name}</span>
                      <small>{c.image} · {c.status}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      <div>
        {!current && <Empty title="Escolha um container" icon="docker" />}
        {current && (
          <>
            <div className="row-gap">
              <h2>{current.name}</h2>
              <span className={`badge ${current.state === "running" ? "ok" : ""}`}>{current.state}</span>
              {current.ports.map((p) => <span key={p} className="badge">{p}</span>)}
            </div>
            <div className="row-gap">
              {current.state === "running" ? <>
                <button className="button primary" onClick={() => openTab({ kind: "container", context, container: current.id }, { title: current.name, group: "Docker" })}>Shell</button>
                <button className="button" onClick={() => act(current, "restart")}>Reiniciar</button>
                <button className="button" onClick={() => confirmThen("Parar container", `Parar ${current.name}${host ? ` em ${host.nome}` : ""}?`, "Parar", () => act(current, "stop"))}>Parar</button>
              </> : <button className="button primary" onClick={() => act(current, "start")}>Iniciar</button>}
              <button className="button" onClick={() => confirmThen("Remover container", `Remover ${current.name}${host ? ` em ${host.nome}` : ""}? O que não estiver em volume se perde.`, "Remover", () => { act(current, "remove"); setSelected(""); })}>Remover</button>
              <button className="button" onClick={() => run(() => system.copy(current.id), "ID copiado")}>Copiar ID</button>
              {current.public_port && !context && <button className="button" onClick={() => run(() => system.openUrl(`http://localhost:${current.public_port}`))}>Abrir porta {current.public_port}</button>}
            </div>
            <Tabs value={tab} onChange={setTab} options={[["logs", "Logs"], ["stats", "Stats"], ["inspect", "Inspect"], ["files", "Arquivos"]]} />
            {tab === "logs" && <Logs context={context} id={current.id} />}
            {tab === "stats" && (current.state === "running" ? <StatsView context={context} id={current.id} /> : <p className="muted">O container está parado.</p>)}
            {tab === "inspect" && <Inspect context={context} id={current.id} />}
            {tab === "files" && (current.state === "running" ? <Files context={context} id={current.id} /> : <p className="muted">O container está parado.</p>)}
          </>
        )}
      </div>
    </div>
  );
}

function Resources({ context, kind }: { context: string; kind: "images" | "volumes" | "networks" }) {
  const { data, error, loading } = useLoad(() => core.dockerResources(context, kind), [context, kind]);
  return (
    <>
      <Status error={error} loading={loading} />
      <table>
        <thead><tr><th>Nome</th><th>{kind === "images" ? "Tamanho" : "Driver"}</th><th>Identificador</th></tr></thead>
        <tbody>{data?.map((r, i) => (
          <tr key={i}>
            <td>{kind === "images" ? (r.RepoTags?.join(", ") || "<sem nome>") : r.Name}</td>
            <td>{kind === "images" ? bytes(r.Size ?? 0) : r.Driver}</td>
            <td className="muted"><code>{String(r.Id ?? r.Mountpoint ?? "").replace("sha256:", "").slice(0, 60)}</code></td>
          </tr>
        ))}</tbody>
      </table>
    </>
  );
}

export function Containers() {
  const context = useApp((s) => s.dockerContext);
  const [tab, setTab] = useState<"containers" | "images" | "volumes" | "networks">("containers");
  return (
    <Screen title="Containers" actions={<ContextPicker />}>
      <Tabs value={tab} onChange={setTab} options={[["containers", "Containers"], ["images", "Imagens"], ["volumes", "Volumes"], ["networks", "Redes"]]} />
      {tab === "containers" ? <ContainerList key={context} context={context} /> : <Resources context={context} kind={tab} />}
    </Screen>
  );
}
