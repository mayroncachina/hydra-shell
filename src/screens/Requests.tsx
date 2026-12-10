// SPDX-License-Identifier: GPL-3.0-or-later
// Coleções HTTP em arquivos .http, ambientes e respostas.
import { useEffect, useState } from "react";
import { core, system, type Auth, type Body, type Collection, type Environment, type HttpError, type HttpRequest, type HttpResponse, type Item, type Pair } from "../core";
import { diff, pretty } from "../lib/diff";
import { comboOf } from "../lib/keys";
import { atPath, bytes, errorText, when } from "../lib/text";
import { Check, Empty, Field, Modal, Tabs, ask, confirmThen, run, useLoad } from "../components/ui";
import { useApp } from "../store/app";
import { typeInTerminal } from "./Library";

const blank = (): HttpRequest => ({
  name: "Nova requisição", folder: "", method: "GET", url: "", headers: [], params: [], body: { kind: "none" }, auth: { kind: "none" },
});
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const LANGUAGES = [["curl", "cURL"], ["javascript", "JavaScript"], ["python", "Python"], ["httpie", "HTTPie"], ["powershell", "PowerShell"]];

let nextSend = 1;

function describeError(e: unknown): string {
  const error = e as HttpError;
  const detail = typeof error?.detalhe === "string" ? error.detalhe : "";
  switch (error?.tipo) {
    case "missing_variables": return `Faltam valores para: ${(error.detalhe as string[]).join(", ")}. Preencha no ambiente.`;
    case "read_only": return "Este ambiente é só leitura: apenas GET, HEAD e OPTIONS.";
    case "timeout": return "Tempo esgotado. Aumente o limite em Configurações › Requisições.";
    case "dns": return `Endereço não encontrado (DNS). ${detail}`;
    case "tls": return `Problema no certificado ou no TLS. ${detail}`;
    case "refused": return `Conexão recusada: o servidor está de pé e na porta certa? ${detail}`;
    case "too_large": return "A resposta passou do tamanho máximo configurado.";
    default: return detail || errorText(e);
  }
}

function Pairs({ label, pairs, onChange }: { label: string; pairs: Pair[]; onChange: (p: Pair[]) => void }) {
  const set = (i: number, change: Partial<Pair>) => onChange(pairs.map((p, j) => (i === j ? { ...p, ...change } : p)));
  return (
    <div className="pairs">
      {pairs.map((p, i) => (
        <div key={i} className="row-gap">
          <input type="checkbox" aria-label="Ativo" checked={!p.disabled} onChange={(e) => set(i, { disabled: !e.target.checked })} />
          <input aria-label={`Nome (${label})`} placeholder="nome" value={p.name} onChange={(e) => set(i, { name: e.target.value })} />
          <input aria-label={`Valor (${label})`} placeholder="valor" value={p.value} onChange={(e) => set(i, { value: e.target.value })} />
          <button className="button small" onClick={() => onChange(pairs.filter((_, j) => j !== i))}>Remover</button>
        </div>
      ))}
      <button className="button small" onClick={() => onChange([...pairs, { name: "", value: "", disabled: false }])}>Adicionar</button>
    </div>
  );
}

function BodyEditor({ body, onChange }: { body: Body; onChange: (b: Body) => void }) {
  return (
    <>
      <select aria-label="Tipo de corpo" value={body.kind} onChange={(e) => {
        const kind = e.target.value as Body["kind"];
        const content = "content" in body ? body.content : "";
        const fields = "fields" in body ? body.fields : [];
        onChange(kind === "none" ? { kind } : kind === "json" || kind === "text" ? { kind, content } : { kind, fields });
      }}>
        <option value="none">Sem corpo</option><option value="json">JSON</option><option value="text">Texto</option>
        <option value="form">Formulário</option><option value="multipart">Multipart (valor @caminho envia arquivo)</option>
      </select>
      {"content" in body && <textarea aria-label="Corpo" rows={10} spellCheck={false} value={body.content} onChange={(e) => onChange({ ...body, content: e.target.value })} />}
      {"fields" in body && <Pairs label="campo" pairs={body.fields} onChange={(fields) => onChange({ ...body, fields })} />}
    </>
  );
}

function AuthEditor({ auth, onChange }: { auth: Auth; onChange: (a: Auth) => void }) {
  return (
    <>
      <select aria-label="Tipo de autenticação" value={auth.kind} onChange={(e) => {
        const kind = e.target.value as Auth["kind"];
        onChange(kind === "bearer" ? { kind, token: "{{token}}" } : kind === "basic" ? { kind, user: "", password: "{{senha}}" }
          : kind === "api_key" ? { kind, name: "X-API-Key", value: "{{chave}}", in_query: false } : { kind: "none" });
      }}>
        <option value="none">Nenhuma</option><option value="bearer">Bearer</option><option value="basic">Basic</option><option value="api_key">Chave de API</option>
      </select>
      <p className="muted">Ao salvar, segredos escritos aqui vão para o cofre e viram {"{{variáveis}}"}.</p>
      {auth.kind === "bearer" && <Field label="Token"><input id="auth-token" value={auth.token} onChange={(e) => onChange({ ...auth, token: e.target.value })} /></Field>}
      {auth.kind === "basic" && <>
        <Field label="Usuário"><input id="auth-user" value={auth.user} onChange={(e) => onChange({ ...auth, user: e.target.value })} /></Field>
        <Field label="Senha"><input id="auth-password" value={auth.password} onChange={(e) => onChange({ ...auth, password: e.target.value })} /></Field>
      </>}
      {auth.kind === "api_key" && <>
        <Field label="Nome"><input id="auth-name" value={auth.name} onChange={(e) => onChange({ ...auth, name: e.target.value })} /></Field>
        <Field label="Valor"><input id="auth-value" value={auth.value} onChange={(e) => onChange({ ...auth, value: e.target.value })} /></Field>
        <Check label="Enviar na URL em vez do cabeçalho" checked={auth.in_query} onChange={(in_query) => onChange({ ...auth, in_query })} />
      </>}
    </>
  );
}

function EnvironmentDialog({ workspace, initial, onClose }: { workspace: string; initial: Environment; onClose: () => void }) {
  const hosts = useApp((s) => s.hosts);
  const [env, setEnv] = useState(initial);
  const existed = !!initial.name;
  const set = (change: Partial<Environment>) => setEnv({ ...env, ...change });
  return (
    <Modal title={existed ? `Ambiente ${initial.name}` : "Novo ambiente"} wide onClose={onClose} footer={<>
      {existed && <button className="button" onClick={() => { onClose(); confirmThen("Excluir ambiente", `Excluir "${initial.name}"?`, "Excluir", () => run(() => core.deleteEnvironment(workspace, initial.name))); }}>Excluir</button>}
      <div className="grow" />
      <button className="button" onClick={onClose}>Cancelar</button>
      <button className="button primary" disabled={!env.name} onClick={() => run(async () => { await core.saveEnvironment(workspace, env); onClose(); })}>Salvar</button>
    </>}>
      <div className="grid3">
        <Field label="Nome"><input id="env-name" autoFocus disabled={existed} value={env.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Cor">
          <select id="env-color" value={env.color} onChange={(e) => set({ color: e.target.value })}>
            <option value="">Neutra</option><option value="#3fb950">Verde</option><option value="#e3b341">Amarela</option><option value="#ff4132">Vermelha</option>
          </select>
        </Field>
        <Field label="Enviar por (SSH)">
          <select id="env-route" value={env.route} onChange={(e) => set({ route: e.target.value })}>
            <option value="">Direto</option>{hosts.map((h) => <option key={h.id} value={h.id}>{h.nome}</option>)}
          </select>
        </Field>
      </div>
      <Check label="Pedir confirmação antes de escrever (produção)" checked={env.confirm_writes} onChange={(confirm_writes) => set({ confirm_writes })} />
      <Check label="Só leitura" checked={env.read_only} onChange={(read_only) => set({ read_only })} />
      <h3>Variáveis</h3>
      {env.variables.map((v, i) => {
        const change = (c: Partial<typeof v>) => set({ variables: env.variables.map((x, j) => (i === j ? { ...x, ...c } : x)) });
        return (
          <div key={i} className="row-gap">
            <input aria-label="Nome da variável" placeholder="nome" value={v.name} onChange={(e) => change({ name: e.target.value })} />
            <input aria-label="Valor da variável" type={v.secret ? "password" : "text"} autoComplete="off" value={v.value}
              placeholder={v.secret ? "(no cofre; digite para trocar)" : "valor"} onChange={(e) => change({ value: e.target.value })} />
            <Check label="Segredo" checked={v.secret} onChange={(secret) => change({ secret })} />
            <button className="button small" onClick={() => set({ variables: env.variables.filter((_, j) => j !== i) })}>Remover</button>
          </div>
        );
      })}
      <button className="button small" onClick={() => set({ variables: [...env.variables, { name: "", value: "", secret: false, source: "" }] })}>Adicionar variável</button>
    </Modal>
  );
}

function ResponseView({ response, workspace, environment }: { response: HttpResponse; workspace: string; environment: string }) {
  const [tab, setTab] = useState<"body" | "headers" | "cookies" | "time">("body");
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [secret, setSecret] = useState(true);
  let found: unknown;
  try {
    found = path ? atPath(JSON.parse(response.body), path) : undefined;
  } catch {
    found = undefined;
  }
  return (
    <section aria-label="Resposta">
      <div className="row-gap">
        <strong className={response.status < 300 ? "ok" : response.status < 400 ? "warn" : "fail"}>{response.status} {response.status_text}</strong>
        <span>{response.timing.total_ms} ms</span><span>{bytes(response.size)}</span>
        <div className="grow" />
        <button className="button small" onClick={() => run(() => system.copy(response.body), "Corpo copiado")}>Copiar</button>
      </div>
      <Tabs value={tab} onChange={setTab} options={[["body", "Corpo"], ["headers", `Cabeçalhos (${response.headers.length})`], ["cookies", "Cookies"], ["time", "Tempo"]]} />
      {tab === "body" && <>
        {response.binary ? <p className="muted">Conteúdo binário ({bytes(response.size)}); não é mostrado como texto.</p>
          : <pre className="log">{pretty(response.body).slice(0, 500_000)}</pre>}
        <div className="row-gap">
          <input id="save-path" aria-label="Caminho no JSON" placeholder="caminho no JSON (ex.: dados.token)" value={path} onChange={(e) => setPath(e.target.value)} />
          <input id="save-name" aria-label="Nome da variável" placeholder="variável" value={name} onChange={(e) => setName(e.target.value)} />
          <Check label="Segredo" checked={secret} onChange={setSecret} />
          <button className="button small" disabled={found === undefined || !name} onClick={() => run(() => core.setVariable(workspace, environment, {
            name, value: typeof found === "string" ? found : JSON.stringify(found), secret, source: "resposta",
          }), `Salvo em {{${name}}}`)}>Salvar valor em variável</button>
        </div>
      </>}
      {(tab === "headers" || tab === "cookies") && (
        <table><tbody>
          {tab === "headers" && response.headers.map((h, i) => <tr key={i}><th>{h.name}</th><td><code>{h.value}</code></td></tr>)}
          {tab === "cookies" && response.cookies.map((c, i) => <tr key={i}><td><code>{c}</code></td></tr>)}
          {tab === "cookies" && !response.cookies.length && <tr><td className="muted">Nenhum cookie.</td></tr>}
        </tbody></table>
      )}
      {tab === "time" && (
        <table><tbody>
          {response.timing.dns_ms != null && <tr><th>DNS</th><td>{response.timing.dns_ms} ms</td></tr>}
          <tr><th>Até o primeiro byte (conexão, TLS e servidor)</th><td>{response.timing.wait_ms} ms</td></tr>
          <tr><th>Download</th><td>{response.timing.download_ms} ms</td></tr>
          <tr><th>Total</th><td>{response.timing.total_ms} ms</td></tr>
        </tbody></table>
      )}
    </section>
  );
}

function HistoryDialog({ onClose, onUse }: { onClose: () => void; onUse: (r: HttpRequest) => void }) {
  const [query, setQuery] = useState("");
  const sent = useLoad(() => core.history("requisicao", query), [query]);
  const responses = useLoad(() => core.history("resposta", query), [query]);
  const [picked, setPicked] = useState<Item[]>([]);
  const pick = (item: Item) => setPicked((p) => (p.some((x) => x.id === item.id) ? p.filter((x) => x.id !== item.id) : [...p, item].slice(-2)));
  const ordered = [...picked].sort((a, b) => a.id - b.id);
  return (
    <Modal title="Histórico de requisições" wide onClose={onClose}>
      <input id="request-history-query" aria-label="Filtrar" placeholder="Filtrar…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <h3>Enviadas</h3>
      <ul className="options static short">
        {sent.data?.map((item) => (
          <li key={item.id}>
            <span>{item.title}</span><small>{item.host} · {when(item.created)}</small>
            <button className="button small" onClick={() => { try { onUse(JSON.parse(item.text)); onClose(); } catch { useApp.getState().notify("Registro ilegível"); } }}>Abrir</button>
          </li>
        ))}
        {sent.data?.length === 0 && <li className="muted">Nada enviado ainda.</li>}
      </ul>
      <h3>Respostas: marque duas para comparar</h3>
      <ul className="options static short">
        {responses.data?.map((item) => (
          <li key={item.id}>
            <Check label={item.title} checked={picked.some((p) => p.id === item.id)} onChange={() => pick(item)} />
            <small>{when(item.created)}</small>
          </li>
        ))}
      </ul>
      {ordered.length === 2 && (
        <pre className="log">{diff(pretty(ordered[0].text), pretty(ordered[1].text)).map((l, i) => (
          <div key={i} className={l.type === "added" ? "ok" : l.type === "removed" ? "fail" : ""}>{l.type === "added" ? "+ " : l.type === "removed" ? "- " : "  "}{l.text}</div>
        ))}</pre>
      )}
    </Modal>
  );
}

export function Requests() {
  const [workspace, setWorkspace] = useState(localStorage.getItem("workspace") ?? "");
  const [environment, setEnvironment] = useState(localStorage.getItem("environment") ?? "");
  const [collections, setCollections] = useState<Collection[]>([]);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [current, setCurrent] = useState<{ collection: string; index: number } | null>(null);
  const [draft, setDraft] = useState<HttpRequest>(blank);
  const [response, setResponse] = useState<HttpResponse | null>(null);
  const [failure, setFailure] = useState("");
  const [sending, setSending] = useState(0);
  const [tab, setTab] = useState<"params" | "headers" | "body" | "auth">("params");
  const [preview, setPreview] = useState<{ url: string; missing: string[] } | null>(null);
  const [dialog, setDialog] = useState<"" | "history" | "code" | "select" | "confirm" | "import">("");
  const [editing, setEditing] = useState<Environment | null>(null);
  const [code, setCode] = useState({ language: "curl", resolve: true, text: "" });
  const [typed, setTyped] = useState("");
  const [pasted, setPasted] = useState("");
  const env = environments.find((e) => e.name === environment);
  const stored = current && collections.find((c) => c.name === current.collection)?.requests[current.index];
  const unsaved = stored ? JSON.stringify(stored) !== JSON.stringify(draft) : !!draft.url;
  const keymap = useApp((s) => s.keymap);
  const notify = useApp((s) => s.notify);

  const reload = () => {
    core.collections(workspace).then(setCollections).catch((e) => notify(errorText(e)));
    core.environments(workspace).then(setEnvironments).catch((e) => notify(errorText(e)));
  };
  useEffect(reload, [workspace, dialog, editing]);
  useEffect(() => { localStorage.setItem("environment", environment); }, [environment]);
  useEffect(() => {
    const timer = setTimeout(() => {
      core.previewRequest(workspace, environment, draft).then(setPreview).catch(() => setPreview(null));
    }, 250);
    return () => clearTimeout(timer);
  }, [draft, environment, workspace, environments]);

  const choose = (collection: string, index: number, request: HttpRequest) => {
    setCurrent({ collection, index });
    setDraft(structuredClone(request));
    setResponse(null);
    setFailure("");
  };

  const send = async (confirmation?: string) => {
    if (sending || !draft.url) return;
    const id = Date.now() % 1_000_000 + nextSend++;
    setSending(id);
    setFailure("");
    setDialog("");
    try {
      setResponse(await core.sendRequest(id, workspace, environment, draft, env?.route ?? "", confirmation));
    } catch (e) {
      if ((e as HttpError).tipo === "needs_confirmation") {
        setTyped("");
        setDialog("confirm");
      } else {
        setResponse(null);
        setFailure(describeError(e));
      }
    }
    setSending(0);
  };

  const store = (name: string, requests: HttpRequest[]) => run(async () => {
    const source = collections.find((c) => c.name === name)?.source ?? "";
    const moved = await core.saveCollection(workspace, { name, source, requests });
    const list = await core.collections(workspace);
    setCollections(list);
    if (moved) notify(`${moved} segredo(s) foram para o cofre e viraram variáveis do ambiente Globais.`);
    const saved = list.find((c) => c.name === name);
    if (current?.collection === name && saved?.requests[current.index]) setDraft(saved.requests[current.index]);
  });

  const save = () => {
    const target = current && collections.find((c) => c.name === current.collection);
    if (target) return store(target.name, target.requests.map((r, i) => (i === current.index ? draft : r)));
    ask("Salvar requisição", "Coleção (nova ou existente)", (name) => {
      const found = collections.find((c) => c.name === name);
      setCurrent({ collection: name, index: found?.requests.length ?? 0 });
      store(name, [...(found?.requests ?? []), draft]);
    }, collections[0]?.name ?? "Minha coleção");
  };

  const duplicate = () => {
    setDraft({ ...structuredClone(draft), name: `${draft.name} (cópia)` });
    setCurrent(null);
  };
  const rename = () => ask("Renomear requisição", "Nome", (name) => setDraft((d) => ({ ...d, name })), draft.name);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (useApp.getState().dialog || dialog === "confirm" || editing) return;
      const combo = comboOf(e);
      if (dialog === "select") {
        const n = Number(combo);
        if (n >= 1 && n <= environments.length + 1) {
          e.preventDefault();
          setEnvironment(n === 1 ? "" : environments[n - 2].name);
          setDialog("");
        }
        return;
      }
      if (dialog) return;
      const is = (action: string) => keymap?.bindings[action]?.includes(combo);
      const actions: [string, () => void][] = [
        ["req.enviar", () => void send()],
        ["req.cancelar", () => sending && void core.cancelRequest(sending)],
        ["req.salvar", save], ["req.nova", () => { setCurrent(null); setDraft(blank()); setResponse(null); }],
        ["req.renomear", rename], ["req.duplicar", duplicate], ["req.ambiente", () => setDialog("select")],
      ];
      const match = actions.find(([action]) => is(action));
      if (match) {
        e.preventDefault();
        e.stopPropagation();
        match[1]();
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  });

  const generate = (language: string, resolve: boolean) =>
    run(async () => setCode({ language, resolve, text: await core.generateCode(workspace, environment, draft, language, resolve) }));

  const importFrom = (content: string, name: string) => run(async () => {
    const report = await core.importCollection(workspace, content, name);
    notify(`"${report.name}": ${report.requests} requisição(ões), ${report.secrets} segredo(s) no cofre.${report.warnings.length ? ` Avisos: ${report.warnings.join("; ")}` : ""}`);
    setDialog("");
  });

  return (
    <section className="screen requests">
      <aside className="request-list" aria-label="Coleções">
        <div className="row-gap">
          <h2>Requisições</h2>
          <div className="grow" />
          <button className="button small" onClick={() => { setCurrent(null); setDraft(blank()); setResponse(null); }}>Nova</button>
          <button className="button small" onClick={() => setDialog("import")}>Importar</button>
        </div>
        <button className="button small" title={workspace || "Pasta do app"} onClick={() => run(async () => {
          const folder = await system.pickFolder("Pasta do projeto (as coleções ficam em .hydra/requisicoes)");
          if (!folder) return;
          localStorage.setItem("workspace", folder);
          setWorkspace(folder);
          setCurrent(null);
        })}>{workspace ? `Projeto: ${workspace.split(/[\\/]/).pop()}` : "Abrir pasta de projeto"}</button>
        {workspace && <button className="link" onClick={() => { localStorage.removeItem("workspace"); setWorkspace(""); }}>Voltar às coleções do app</button>}
        {collections.length === 0 && <p className="muted">Nenhuma coleção. Salve uma requisição ou importe do Postman, Insomnia, .http ou cURL.</p>}
        {collections.map((c) => (
          <details key={c.name} open>
            <summary>{c.name} <small>{c.requests.length}</small></summary>
            {c.requests.map((r, i) => (
              <div key={i} className="row">
                <button aria-current={current?.collection === c.name && current.index === i} onClick={() => choose(c.name, i, r)}>
                  <b className="method">{r.method}</b><span>{r.folder ? `${r.folder} / ` : ""}{r.name}</span>
                </button>
                <button className="icon-button hover-only" aria-label={`Excluir ${r.name}`} onClick={() => confirmThen("Excluir requisição", `Excluir "${r.name}"?`, "Excluir", () => { setCurrent(null); store(c.name, c.requests.filter((_, j) => j !== i)); })}>✕</button>
              </div>
            ))}
            <button className="link" onClick={() => confirmThen("Excluir coleção", `Excluir a coleção "${c.name}" inteira?`, "Excluir", () => run(async () => { await core.deleteCollection(workspace, c.name); setCurrent(null); reload(); }))}>Excluir coleção</button>
          </details>
        ))}
      </aside>
      <div className="request-main">
        <div className="row-gap">
          <h1 onDoubleClick={rename}>{draft.name}</h1>
          {unsaved && <span className="badge warn">não salva</span>}
          <button className="button small" onClick={rename}>Renomear</button>
          <button className="button small" onClick={duplicate}>Duplicar</button>
          <div className="grow" />
          <button className="button small env" style={{ borderColor: env?.color || undefined }} onClick={() => setDialog("select")}>
            Ambiente: {environment || "nenhum"}{env?.read_only ? " (só leitura)" : ""}
          </button>
          <button className="button small" onClick={() => setEditing(env ?? { name: "", color: "", confirm_writes: false, read_only: false, route: "", variables: [] })}>{env ? "Editar" : "Novo"} ambiente</button>
          {env && <button className="button small" onClick={() => setEditing({ name: "", color: "", confirm_writes: false, read_only: false, route: "", variables: [] })}>Novo</button>}
        </div>
        <div className="row-gap">
          <select aria-label="Método" value={draft.method} onChange={(e) => setDraft({ ...draft, method: e.target.value })}>
            {[...new Set([...METHODS, draft.method])].map((m) => <option key={m}>{m}</option>)}
          </select>
          <input id="request-url" aria-label="URL" className="grow" placeholder="{{base}}/caminho" value={draft.url} spellCheck={false}
            onChange={(e) => setDraft({ ...draft, url: e.target.value })}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text");
              if (!/^\s*curl\s/.test(text)) return;
              e.preventDefault();
              run(async () => setDraft(await core.parseCurl(text)));
            }} />
          {sending
            ? <button className="button" onClick={() => void core.cancelRequest(sending)}>Cancelar</button>
            : <button className="button primary" disabled={!draft.url} onClick={() => void send()}>Enviar</button>}
          <button className="button" onClick={save}>Salvar</button>
        </div>
        {preview && draft.url && <p className="muted"><code>{preview.url}</code></p>}
        {!!preview?.missing.length && <p className="warn">Sem valor: {preview.missing.join(", ")}</p>}
        <div className="row-gap">
          <Tabs value={tab} onChange={setTab} options={[["params", "Parâmetros"], ["headers", "Cabeçalhos"], ["body", "Corpo"], ["auth", "Autenticação"]]} />
          <div className="grow" />
          <button className="button small" onClick={() => { setDialog("code"); generate(code.language, code.resolve); }}>Gerar código</button>
          <button className="button small" onClick={() => setDialog("history")}>Histórico e comparar</button>
        </div>
        {tab === "params" && <Pairs label="parâmetro" pairs={draft.params} onChange={(params) => setDraft({ ...draft, params })} />}
        {tab === "headers" && <Pairs label="cabeçalho" pairs={draft.headers} onChange={(headers) => setDraft({ ...draft, headers })} />}
        {tab === "body" && <BodyEditor body={draft.body} onChange={(body) => setDraft({ ...draft, body })} />}
        {tab === "auth" && <AuthEditor auth={draft.auth} onChange={(auth) => setDraft({ ...draft, auth })} />}
        <hr />
        {sending > 0 && <p role="status">Enviando… (Esc cancela)</p>}
        {failure && <p className="error" role="alert">{failure}</p>}
        {response && <ResponseView response={response} workspace={workspace} environment={environment} />}
        {!response && !failure && !sending && <Empty title="Envie para ver a resposta" icon="globe" />}
      </div>

      {dialog === "select" && (
        <Modal title="Ambiente" onClose={() => setDialog("")}>
          <p className="muted">Digite o número.</p>
          <ul className="options static">
            {["", ...environments.map((e) => e.name)].map((name, i) => (
              <li key={name}><button className="link grow" onClick={() => { setEnvironment(name); setDialog(""); }}><kbd>{i + 1}</kbd> {name || "Nenhum"}</button></li>
            ))}
          </ul>
        </Modal>
      )}
      {dialog === "confirm" && (
        <Modal title={`Escrever em ${environment}`} onClose={() => setDialog("")} footer={<>
          <div className="grow" />
          <button className="button" onClick={() => setDialog("")}>Cancelar</button>
          <button className="button primary" disabled={typed !== "producao"} onClick={() => void send(typed)}>Enviar {draft.method}</button>
        </>}>
          <p><strong>{draft.method}</strong> <code>{preview?.url}</code></p>
          <Field label='Digite "producao" para confirmar'><input id="confirm-word" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === "Enter" && typed === "producao" && void send(typed)} /></Field>
        </Modal>
      )}
      {dialog === "code" && (
        <Modal title="Gerar código" wide onClose={() => setDialog("")} footer={<>
          <button className="button" onClick={() => run(async () => {
            const list = await core.snippets();
            await core.saveSnippets([...list, { id: `snip-${Date.now()}`, nome: draft.name, comando: code.text, tags: ["http"] }]);
          }, "Salvo nos snippets")}>Salvar como snippet</button>
          <button className="button" onClick={() => { setDialog(""); typeInTerminal(code.text); }}>Colocar no terminal</button>
          <div className="grow" /><button className="button primary" onClick={() => run(() => system.copy(code.text), "Código copiado")}>Copiar</button>
        </>}>
          <div className="row-gap">
            <select aria-label="Linguagem" value={code.language} onChange={(e) => generate(e.target.value, code.resolve)}>
              {LANGUAGES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
            <Check label="Preencher variáveis (segredos continuam como {{nome}})" checked={code.resolve} onChange={(resolve) => generate(code.language, resolve)} />
          </div>
          <pre className="log">{code.text}</pre>
        </Modal>
      )}
      {dialog === "import" && (
        <Modal title="Importar" onClose={() => setDialog("")} footer={<>
          <button className="button" onClick={() => run(async () => {
            const path = await system.pickFile("Postman, Insomnia ou .http");
            if (path) await importFrom(await core.readImport(path), path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ""));
          })}>Escolher arquivo</button>
          <div className="grow" />
          <button className="button primary" disabled={!pasted.trim()} onClick={() => importFrom(pasted, "Importada")}>Importar texto</button>
        </>}>
          <Field label="Cole um comando cURL, uma coleção ou um arquivo .http">
            <textarea id="import-text" rows={10} autoFocus value={pasted} onChange={(e) => setPasted(e.target.value)} />
          </Field>
        </Modal>
      )}
      {dialog === "history" && <HistoryDialog onClose={() => setDialog("")} onUse={(r) => { setCurrent(null); setDraft(r); }} />}
      {editing && <EnvironmentDialog workspace={workspace} initial={editing} onClose={() => { setEditing(null); }} />}
    </section>
  );
}
