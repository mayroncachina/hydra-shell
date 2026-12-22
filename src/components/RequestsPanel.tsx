// SPDX-License-Identifier: GPL-3.0-or-later
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pickFile, pickFolder } from "../core";
import { addProject, listProjects, removeProject, splitCollection, type Project } from "../core/requests";
import { CapturePanel } from "./CapturePanel";
import { RequestHistory } from "./RequestHistory";
import { EmptyState } from "./EmptyState";
import { ResponseView, type Failure, type ResponseResult, type ResTab } from "./ResponseView";
import {
  cancelHttp,
  deleteCapture,
  deleteCollection,
  asHttpError,
  listCaptures,
  findHttpFiles,
  readHttpFile,
  type FoundFile,
  onHttpProgress,
  GLOBALS,
  listCollections,
  loadDraft,
  saveDraft,
  listEnvironments,
  saveCollection,
  saveEnvironment,
  sendHttp,
  type Auth,
  type Body,
  type Capture,
  type Environment,
  type HistoryEntry,
  type HttpError,
  type KeyValue,
} from "../core/requests";
import {
  emptyRequest,
  importText,
  METHODS,
  newId,
  parseHttpFile,
  serializeHttpFile,
  CODE_LANGS,
  toCurl,
  type Imported,
  type RequestItem,
} from "../http/formats";
import {
  closestHost,
  hostOf,
  fill,
  fillRequest,
  hostsIn,
  missingIn,
  queryParams,
  requestTexts,
  scopeFor,
  withQuery,
} from "../http/vars";
import { fromRequestVars } from "../snippets/template";
import { setConfigValue, getSettings } from "../core";
import { EnvironmentsDialog } from "./EnvironmentsDialog";
import "./Containers.css";
import "./RequestsPanel.css";

interface Col {
  name: string;
  /** Nome no disco (muda quando a coleção é renomeada e salva). */
  saved: string | null;
  items: RequestItem[];
  dirty: boolean;
}

type Result = ResponseResult;

type ReqTab = "body" | "headers" | "params" | "auth";

interface Props {
  shortcut: string;
  /** Escreve o comando no painel com foco. `windows`: o terminal é PowerShell/cmd local. */
  onRunInTerminal: ((command: string) => void) | null;
  /** Abre os Snippets com este rascunho para revisar e salvar. */
  onSaveSnippet?: (draft: { name: string; command: string; group: string; description: string }) => void;
  terminalIsWindows: boolean;
  /** Abas SSH conectadas: a requisição pode sair pelo servidor de lá (APIs internas). */
  routes?: RequestRoute[];
  /** Ação pedida pela paleta de comandos; `n` muda a cada pedido. */
  command?: RequestsCommand | null;
  onCommandDone?: () => void;
  onClose: () => void;
}

/** Uma conexão SSH aberta por onde a requisição pode sair. */
export interface RequestRoute {
  /** Conexão salva (estável entre reconexões); vazio numa conexão rápida. */
  hostId?: string;
  label: string;
  /** Sessão de agora, que o núcleo usa para abrir o canal. */
  sessionId: string;
}

/** O que a paleta pode pedir às Requisições. */
export interface RequestsCommand {
  kind: "nova" | "importar" | "historico" | "ambientes" | "abrir" | "enviar" | "curl";
  /** "abrir": coleção e chave estável ("pasta/nome") da requisição. */
  collection?: string;
  key?: string;
  n: number;
}

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
const ENV_KEY = "hydra.requisicoes.ambiente";
/** Rota escolhida por ambiente: "" (direto) ou a conexão (id salvo, ou o nome). */
const ROUTE_KEY = "hydra.requisicoes.rota";

const routeId = (r: RequestRoute) => r.hostId || r.label;

function loadRoutes(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(ROUTE_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

export function RequestsPanel({ shortcut, onRunInTerminal, onSaveSnippet, terminalIsWindows, routes = [], command, onCommandDone, onClose }: Props) {
  const [cols, setCols] = useState<Col[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [envs, setEnvs] = useState<Environment[]>([]);
  const [envName, setEnvName] = useState<string | null>(() => localStorage.getItem(ENV_KEY));
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [reqTab, setReqTab] = useState<ReqTab>("body");
  const [resTab, setResTab] = useState<ResTab>("corpo");
  const [results, setResults] = useState<Record<string, Result>>({});
  const [routeByEnv, setRouteByEnv] = useState<Record<string, string>>(loadRoutes);
  const currentRoute = routeByEnv[envName ?? ""] ?? "";
  const [importing, setImporting] = useState<boolean | { text: string; fileName: string }>(false);
  /** Arquivos .http achados nas pastas do usuário (para a tela sem coleção). */
  const [httpFiles, setHttpFiles] = useState<FoundFile[] | null>(null);
  const [colsReady, setColsReady] = useState(false);
  const noCollections = colsReady && cols.length === 0;
  useEffect(() => {
    if (!noCollections || httpFiles) return;
    findHttpFiles()
      .then(setHttpFiles)
      .catch(() => setHttpFiles([]));
  }, [noCollections, httpFiles]);
  const openFound = async (f: FoundFile) => {
    try {
      setImporting({ text: await readHttpFile(f.path), fileName: f.name });
    } catch (e) {
      showNotice(String(e));
    }
  };
  const [coding, setCoding] = useState(false);
  const [managing, setManaging] = useState(false);
  const [confirmProd, setConfirmProd] = useState<{ req: RequestItem; env: Environment | null } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  /** Muda a cada envio terminado: o histórico recarrega. */
  const [sentCount, setSentCount] = useState(0);
  const [confirmClose, setConfirmClose] = useState(false);
  /** Valor clicado na resposta, para guardar em variável. */
  const [capture, setCapture] = useState<{ path: string; value: unknown } | null>(null);
  const [captures, setCaptures] = useState<Capture[]>([]);
  // Outra requisição: o painel de captura fecha.
  useEffect(() => setCapture(null), [selected]);
  const [notice, setNotice] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const draftReady = useRef(false);
  const folderRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);

  const reloadEnvs = useCallback(() => {
    listEnvironments()
      .then(setEnvs)
      .catch((e) => setLoadError(String(e)));
  }, []);

  useEffect(() => {
    Promise.all([listCollections(), loadDraft().catch(() => null)])
      .then(([list, draft]) => {
        let loaded: Col[] = list.map((c) => ({ ...parseHttpFile(c.name, c.content), saved: c.name, dirty: false }));
        // Rascunho: o que ficou sem salvar quando o app fechou volta como "não salva".
        const drafts = parseDraft(draft);
        for (const d of drafts) {
          const col: Col = { ...parseHttpFile(d.name, d.content), saved: d.saved, dirty: true };
          const at = loaded.findIndex((c) => c.saved !== null && c.saved === d.saved);
          if (at >= 0) loaded[at] = col;
          else loaded = [...loaded, col];
        }
        if (drafts.length) showNotice("Rascunho recuperado: o que não foi salvo voltou");
        draftReady.current = true;
        setColsReady(true);
        setCols(loaded);
        setSelected((s) => s ?? loaded[0]?.items[0]?.id ?? null);
      })
      .catch((e) => setLoadError(String(e)));
    reloadEnvs();
    listCaptures()
      .then(setCaptures)
      .catch(() => {});
  }, [reloadEnvs]);

  useEffect(() => {
    if (envName) localStorage.setItem(ENV_KEY, envName);
    else localStorage.removeItem(ENV_KEY);
  }, [envName]);

  // Guarda o rascunho do que não foi salvo (cifrado no núcleo), um pouco depois de cada mudança.
  useEffect(() => {
    if (!draftReady.current) return;
    const t = window.setTimeout(() => {
      const pending = cols.filter((c) => c.dirty).map((c) => ({ name: c.name, saved: c.saved, content: serializeHttpFile(c) }));
      void saveDraft(pending.length ? JSON.stringify(pending) : null).catch(() => {});
    }, 800);
    return () => window.clearTimeout(t);
  }, [cols]);
  // Ao fechar a tela, grava o estado final na hora (sem esperar o intervalo).
  const colsRef = useRef(cols);
  colsRef.current = cols;
  useEffect(
    () => () => {
      if (!draftReady.current) return;
      const pending = colsRef.current.filter((c) => c.dirty).map((c) => ({ name: c.name, saved: c.saved, content: serializeHttpFile(c) }));
      void saveDraft(pending.length ? JSON.stringify(pending) : null).catch(() => {});
    },
    [],
  );

  const env = envs.find((e) => e.name === envName && e.name !== GLOBALS) ?? null;
  const scope = useMemo(() => scopeFor(envs, env?.name ?? null), [envs, env]);
  const userEnvs = envs.filter((e) => e.name !== GLOBALS);

  const found = (() => {
    for (const c of cols) {
      const item = c.items.find((i) => i.id === selected);
      if (item) return { col: c, item };
    }
    return null;
  })();
  const item = found?.item ?? null;
  const result = item ? results[item.id] : undefined;
  /** Liga a requisição às regras de captura: o id muda a cada abertura, pasta e nome não. */
  const keyOf = (req: RequestItem) => (req.id.startsWith("hist:") ? "" : req.folder ? `${req.folder}/${req.name}` : req.name);
  const itemRules = item && found ? captures.filter((c) => c.collection === found.col.name && c.requestId === keyOf(item)) : [];
  const ruleByPath = Object.fromEntries(itemRules.map((r) => [r.path, r.variable]));

  const showNotice = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((n) => (n === text ? null : n)), 2500);
  };

  const update = (id: string, change: Partial<RequestItem>) => {
    setCols((list) =>
      list.map((c) =>
        c.items.some((i) => i.id === id) ? { ...c, dirty: true, items: c.items.map((i) => (i.id === id ? { ...i, ...change } : i)) } : c,
      ),
    );
  };

  const save = async (only?: Col) => {
    const targets = only ? [only] : cols.filter((c) => c.dirty);
    for (const c of targets) {
      try {
        await saveCollection(c.name, serializeHttpFile(c), c.saved ?? undefined);
        setCols((list) => list.map((x) => (x === c || x.name === c.name ? { ...x, saved: c.name, dirty: false } : x)));
      } catch (e) {
        setLoadError(`Não deu para salvar ${c.name}: ${String(e)}`);
        return false;
      }
    }
    if (targets.length) showNotice("Salvo");
    return true;
  };

  const addRequest = (colName?: string, base?: RequestItem, folder?: string) => {
    const target = colName ?? found?.col.name ?? cols[0]?.name ?? "Minhas requisições";
    const fresh = base ? { ...base, id: newId(), name: `${base.name} (cópia)` } : emptyRequest("Nova requisição", folder ?? found?.item.folder ?? "");
    setCols((list) => {
      if (!list.some((c) => c.name === target)) return [...list, { name: target, saved: null, items: [fresh], dirty: true }];
      return list.map((c) => {
        if (c.name !== target) return c;
        const at = base ? c.items.findIndex((i) => i.id === base.id) + 1 : c.items.length;
        const items = [...c.items];
        items.splice(at, 0, fresh);
        return { ...c, items, dirty: true };
      });
    });
    setSelected(fresh.id);
    setReqTab("body");
    window.setTimeout(() => (base ? nameRef.current?.select() : folder !== undefined ? folderRef.current?.select() : urlRef.current?.focus()), 30);
  };

  /** Nova pasta: as pastas do .http existem pelas requisições, então já nasce com uma. */
  const addFolder = (colName: string) => {
    const col = cols.find((c) => c.name === colName);
    let name = "Nova pasta";
    for (let n = 2; col?.items.some((i) => i.folder === name); n++) name = `Nova pasta ${n}`;
    addRequest(colName, undefined, name);
  };

  /** Move a requisição para outra coleção (fica na mesma pasta). */
  const moveToCollection = (id: string, target: string) => {
    const moving = cols.flatMap((c) => c.items).find((i) => i.id === id);
    if (!moving) return;
    setCols((list) =>
      list.map((c) => {
        if (c.name === target) return c.items.some((i) => i.id === id) ? c : { ...c, items: [...c.items, moving], dirty: true };
        return c.items.some((i) => i.id === id) ? { ...c, items: c.items.filter((i) => i.id !== id), dirty: true } : c;
      }),
    );
    showNotice(`Movida para ${target}`);
  };

  const removeRequest = (id: string) => {
    setCols((list) => list.map((c) => (c.items.some((i) => i.id === id) ? { ...c, items: c.items.filter((i) => i.id !== id), dirty: true } : c)));
    if (selected === id) setSelected(null);
  };

  const newCollection = () => {
    let name = "Nova coleção";
    for (let n = 2; cols.some((c) => c.name === name); n++) name = `Nova coleção ${n}`;
    const fresh = emptyRequest();
    setCols((list) => [...list, { name, saved: null, items: [fresh], dirty: true }]);
    setSelected(fresh.id);
  };

  const renameCollection = (c: Col, name: string) => {
    const { project } = splitCollection(c.name);
    const base = name.trim().replace(/[^\p{L}\p{N} _.-]/gu, "").replace(/^\.+/, "");
    const clean = project ? `@${project}/${base}` : base;
    if (!base || clean === c.name || cols.some((x) => x.name === clean)) return;
    setCols((list) => list.map((x) => (x === c ? { ...x, name: clean, dirty: true } : x)));
  };

  // Pastas de projeto: coleções que vão no git, em <pasta>/.hydra/requisicoes/.
  const [projects, setProjects] = useState<Project[]>([]);
  const [addingProject, setAddingProject] = useState(false);
  const [projectPath, setProjectPath] = useState("");
  useEffect(() => {
    listProjects()
      .then(setProjects)
      .catch(() => {});
  }, []);

  /** Muda onde a coleção fica (salva já, e o arquivo antigo sai). */
  const moveCollection = (c: Col, project: string | null) => {
    const { base } = splitCollection(c.name);
    const name = project ? `@${project}/${base}` : base;
    if (name === c.name) return;
    if (cols.some((x) => x.name === name)) {
      showNotice(`Já existe uma coleção ${base} ${project ? `no projeto ${project}` : "neste computador"}.`);
      return;
    }
    setCols((list) => list.map((x) => (x === c ? { ...x, name, dirty: true } : x)));
  };

  const addProjectFolder = async (path: string) => {
    if (!path.trim()) return;
    try {
      const p = await addProject(path.trim());
      setProjects(await listProjects());
      // Coleções que já estavam na pasta entram na lista.
      const found = await listCollections();
      setCols((list) => [
        ...list,
        ...found
          .filter((c) => c.name.startsWith(`@${p.name}/`) && !list.some((x) => x.name === c.name))
          .map((c) => ({ ...parseHttpFile(c.name, c.content), saved: c.name, dirty: false })),
      ]);
      setAddingProject(false);
      setProjectPath("");
      showNotice(`Pasta de projeto ${p.name} adicionada`);
    } catch (e) {
      setLoadError(String(e));
    }
  };

  const removeProjectFolder = async (name: string) => {
    try {
      await removeProject(name);
      setProjects((list) => list.filter((p) => p.name !== name));
      // As coleções saem da lista (os arquivos ficam no projeto); as não salvas ficam.
      setCols((list) => list.filter((c) => !(c.name.startsWith(`@${name}/`) && !c.dirty)));
    } catch (e) {
      setLoadError(String(e));
    }
  };

  const removeCollection = async (c: Col) => {
    if (c.saved) {
      try {
        await deleteCollection(c.saved);
      } catch (e) {
        setLoadError(String(e));
        return;
      }
    }
    setCols((list) => list.filter((x) => x !== c));
  };

  /** `useEnv`: ambiente do envio (o do histórico, ao reenviar); por padrão o escolhido no topo. */
  const send = async (
    req: RequestItem,
    confirmed = false,
    useEnv: Environment | null = env,
    collection?: string,
    timeoutS?: number,
    /** Rota escolhida agora (o estado ainda não mudou). */
    routeNow?: string,
  ) => {
    if (results[req.id]?.sending) return;
    if (useEnv?.readOnly && !SAFE.has(req.method)) {
      setResults((r) => ({ ...r, [req.id]: { error: `O ambiente ${useEnv.name} é só leitura: ${req.method} não é enviado.` } }));
      return;
    }
    if (useEnv?.protected && !SAFE.has(req.method) && !confirmed) {
      setConfirmProd({ req, env: useEnv });
      return;
    }
    const sendScope = useEnv === env ? scope : scopeFor(envs, useEnv?.name ?? null);
    const wanted = routeNow ?? routeByEnv[useEnv?.name ?? ""] ?? "";
    const via = wanted ? routes.find((r) => routeId(r) === wanted) : undefined;
    if (wanted && !via) {
      setResults((r) => ({
        ...r,
        [req.id]: { error: `A rota escolhida (${wanted}) não está conectada. Abra a conexão SSH ou mude a rota para "direto".` },
      }));
      return;
    }
    const shownUrl = fill(req.url, sendScope).trim();
    const failure = (e: HttpError): Failure => {
      const host = hostOf(shownUrl);
      const candidates = [
        ...envs.flatMap((x) =>
          x.variables
            .filter((v) => !v.secret && v.value)
            .flatMap((v) =>
              hostsIn(v.value ?? "").map((h) => ({ host: h, source: x.name === GLOBALS ? "nas globais" : `no ambiente ${x.name}` })),
            ),
        ),
        ...cols.flatMap((c) => c.items.flatMap((i) => hostsIn(fill(i.url, sendScope)).map((h) => ({ host: h, source: `em ${i.name}` })))),
      ];
      candidates.push({ host: "localhost", source: "este computador" });
      return {
        ...e,
        method: req.method,
        url: shownUrl,
        env: useEnv?.name ?? null,
        suggestion: e.kind === "dns" && host ? closestHost(host, candidates) : null,
        literalHost: !!host && req.url.toLowerCase().includes(host),
      };
    };
    const missing = missingIn(requestTexts(req), sendScope);
    if (missing.length) {
      const message = `Variável sem valor: ${missing.join(", ")}. Nada foi enviado.`;
      setResults((r) => ({
        ...r,
        [req.id]: { error: message, failure: failure({ kind: "variavel", message, missing, timeoutS: 0 }) },
      }));
      return;
    }
    const sendId = newId();
    setResults((r) => ({
      ...r,
      [req.id]: {
        ...r[req.id],
        sending: sendId,
        error: undefined,
        progress: [],
        startedAt: Date.now(),
        secure: /^https:/i.test(shownUrl),
        failure: undefined,
      },
    }));
    const stop = await onHttpProgress(sendId, (p) =>
      setResults((r) =>
        r[req.id]?.sending === sendId
          ? { ...r, [req.id]: { ...r[req.id], progress: [...(r[req.id].progress ?? []), p] } }
          : r,
      ),
    ).catch(() => null);
    try {
      const colName = collection ?? cols.find((c) => c.items.some((i) => i.id === req.id))?.name ?? "";
      const response = await sendHttp(sendId, req, useEnv?.name ?? null, {
        label: req.name,
        collection: colName,
        requestId: req.id,
        key: keyOf(req),
        timeoutS,
        via: via?.sessionId,
      });
      setResults((r) => ({ ...r, [req.id]: { response, sentId: sendId } }));
      if (response.captured?.length) {
        reloadEnvs();
        showNotice(`Atualizada: ${response.captured.map((v) => `{{${v}}}`).join(", ")}`);
      }
      setResTab("corpo");
    } catch (e) {
      const he = asHttpError(e);
      setResults((r) => ({
        ...r,
        [req.id]: { error: he.message, failure: failure(he), progress: r[req.id]?.progress, secure: r[req.id]?.secure },
      }));
    } finally {
      stop?.();
      setSentCount((n) => n + 1);
    }
  };

  /** Reenvia algo do histórico, no ambiente em que foi enviado. */
  const resend = (entry: HistoryEntry) => {
    const useEnv = envs.find((e) => e.name === entry.environment && e.name !== GLOBALS) ?? null;
    if (entry.environment && !useEnv) {
      showNotice(`O ambiente ${entry.environment} não existe mais.`);
      return;
    }
    const req: RequestItem = { ...entry.request, id: `hist:${entry.id}`, name: entry.name, folder: "" };
    void send(req, false, useEnv, entry.collection);
  };

  /** "Aceitar só para este host": entra na lista de certificado próprio e reenvia. */
  const trustHost = async (host: string) => {
    try {
      const current = (await getSettings()).config.http.insecureHosts;
      if (!current.includes(host)) await setConfigValue("http", "hosts_sem_verificacao", [...current, host]);
      showNotice(`Certificado próprio aceito para ${host} (Configurações › Requisições HTTP)`);
      if (item) window.setTimeout(() => void send(item), 300);
    } catch (e) {
      showNotice(String(e));
    }
  };

  /** "Enviar pelo SSH de …": passa a rota do ambiente para essa conexão e reenvia. */
  const sendVia = (req: RequestItem, id: string) => {
    const next = { ...routeByEnv, [envName ?? ""]: id };
    setRouteByEnv(next);
    localStorage.setItem(ROUTE_KEY, JSON.stringify(next));
    const label = routes.find((r) => routeId(r) === id)?.label ?? id;
    showNotice(`Rota de ${envName ?? "sem ambiente"}: pelo SSH de ${label}`);
    void send(req, false, env, undefined, undefined, id);
  };

  /** "Corrigir e enviar": troca o host escrito no endereço e envia de novo. */
  const fixHost = (req: RequestItem, from: string, to: string) => {
    const at = req.url.toLowerCase().indexOf(from);
    if (at < 0) return;
    const url = req.url.slice(0, at) + to + req.url.slice(at + from.length);
    update(req.id, { url });
    void send({ ...req, url });
  };

  // Pedidos da paleta: esperam as coleções carregarem; cada `n` roda uma vez.
  const doneCommand = useRef(0);
  useEffect(() => {
    if (!command || !colsReady || doneCommand.current === command.n) return;
    doneCommand.current = command.n;
    onCommandDone?.();
    const target =
      command.kind === "abrir"
        ? cols.find((c) => c.name === command.collection)?.items.find((i) => keyOf(i) === command.key)
        : item;
    switch (command.kind) {
      case "nova":
        setHistoryOpen(false);
        addRequest();
        break;
      case "importar":
        setImporting(true);
        break;
      case "historico":
        setHistoryOpen(true);
        break;
      case "ambientes":
        setManaging(true);
        break;
      case "abrir":
        if (!target) {
          showNotice("Essa requisição não está mais nas coleções.");
          break;
        }
        setHistoryOpen(false);
        setSelected(target.id);
        break;
      case "enviar":
        if (target) void send(target);
        else showNotice("Escolha uma requisição para enviar.");
        break;
      case "curl":
        if (target) copy(curlFor(target), "curl");
        else showNotice("Escolha uma requisição para copiar.");
        break;
    }
    // Só reage a um pedido novo da paleta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [command, colsReady]);

  const cancel = () => {
    const id = item && results[item.id]?.sending;
    if (id) void cancelHttp(id);
  };

  const dirty = cols.some((c) => c.dirty);
  const requestClose = () => (dirty ? setConfirmClose(true) : onClose());

  const onKeyDown = (e: KeyboardEvent) => {
    if (importing || managing || coding) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (confirmProd) setConfirmProd(null);
      else if (capture) setCapture(null);
      else if (confirmClose) setConfirmClose(false);
      else if (historyOpen) setHistoryOpen(false);
      else if (item && results[item.id]?.sending) cancel();
      else requestClose();
    } else if (mod && e.key === "Enter" && item && !historyOpen) {
      e.preventDefault();
      void send(item);
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void save();
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      addRequest();
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === "d" && item) {
      e.preventDefault();
      addRequest(found?.col.name, item);
    } else if (e.key === "F2" && item) {
      e.preventDefault();
      nameRef.current?.select();
    }
  };

  // Na janela, e não no diálogo: depois de importar ou clicar na lista, o foco pode ficar no body.
  const keyRef = useRef(onKeyDown);
  keyRef.current = onKeyDown;
  useEffect(() => {
    const handler = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const visible = (i: RequestItem) => words.every((w) => `${i.method} ${i.name} ${i.url} ${i.folder}`.toLowerCase().includes(w));

  const copy = (text: string, what: string) => {
    void navigator.clipboard.writeText(text).then(() => showNotice(`${what} copiado`));
  };
  const curlFor = (req: RequestItem) => {
    const text = toCurl(fillRequest(req, scope));
    return terminalIsWindows ? text.replace(/^curl /, "curl.exe ") : text;
  };
  /** O curl com as variáveis no lugar ({{base}} vira {base}): nenhum valor do ambiente fica salvo. */
  const snippetFor = (req: RequestItem) => {
    const text = fromRequestVars(toCurl(req));
    return terminalIsWindows ? text.replace(/^curl /, "curl.exe ") : text;
  };
  const hasSecret = (req: RequestItem) => requestTexts(req).some((t) => [...scope.secrets].some((s) => new RegExp(`\\{\\{\\s*${s.replace(/[.$]/g, "\\$&")}\\s*\\}\\}`).test(t)));

  const preview = item ? fill(withAuthQuery(item), scope) : "";
  const missing = item ? missingIn(requestTexts(item), scope) : [];

  return (
    <div className="dialog-backdrop" onMouseDown={requestClose}>
      <div className="dialog req" role="region" aria-label="Requisições" onMouseDown={(e) => e.stopPropagation()}>
        <header className="req__head">
          <h2>Requisições</h2>
          <span className="req__sub">Coleções do Postman, Insomnia, .http ou curl</span>
          <span className="req__spacer" />
          {notice && <span className="req__notice">{notice}</span>}
          <label className="req__env">
            <span>Ambiente</span>
            <span className="req__env-dot" style={{ background: env?.color || "transparent" }} />
            <select
              value={env?.name ?? ""}
              onChange={(e) => {
                if (e.target.value === "\u0000") setManaging(true);
                else setEnvName(e.target.value || null);
              }}
              aria-label="Ambiente"
            >
              <option value="">Sem ambiente</option>
              {userEnvs.map((e) => (
                <option key={e.name} value={e.name}>
                  {e.name}
                  {e.protected ? " (produção)" : ""}
                  {e.readOnly ? " (só leitura)" : ""}
                </option>
              ))}
              <option value={"\u0000"}>Gerenciar ambientes…</option>
            </select>
          </label>
          <button
            className={`row-btn req__btn${historyOpen ? " is-on" : ""}`}
            onClick={() => setHistoryOpen((v) => !v)}
            title="Tudo o que foi enviado: reenviar e comparar respostas"
          >
            Histórico
          </button>
          <button
            className="row-btn req__btn"
            onClick={() => {
              setHistoryOpen(false);
              addRequest();
            }}
          >
            + Nova
          </button>
          <button className="row-btn req__btn" onClick={() => setImporting(true)}>
            Importar…
          </button>
          {shortcut && <kbd>{shortcut}</kbd>}
          <button className="row-btn req__btn" onClick={requestClose} aria-label="Fechar">
            ✕
          </button>
        </header>
        {loadError && (
          <p className="req__error req__error--top" role="alert">
            {loadError}
            <button className="row-btn" onClick={() => setLoadError(null)}>
              OK
            </button>
          </p>
        )}
        {historyOpen ? (
          <RequestHistory
            collections={cols.map((c) => c.name)}
            sentCount={sentCount}
            results={results}
            onResend={resend}
            onOpen={(entry) => {
              const exists = cols.some((c) => c.items.some((i) => i.id === entry.requestId));
              if (!exists) {
                showNotice("Essa requisição não está mais nas coleções.");
                return;
              }
              setSelected(entry.requestId);
              setHistoryOpen(false);
            }}
            onCopy={(t) => copy(t, "Corpo")}
            onNotice={showNotice}
            onBack={() => setHistoryOpen(false)}
          />
        ) : (
        <div className={`req__body${capture && item && result?.sentId ? " is-capturing" : ""}`}>
          <aside className="req__side">
            <input className="containers__search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrar…" spellCheck={false} aria-label="Filtrar requisições" />
            <div className="req__tree">
              {noCollections && <p className="req__hint req__side-empty">Nenhuma coleção ainda.</p>}
              {cols.map((c) => (
                <CollectionTree
                  key={c.name}
                  col={c}
                  selected={selected}
                  visible={visible}
                  onSelect={setSelected}
                  onAdd={() => addRequest(c.name)}
                  onAddFolder={() => addFolder(c.name)}
                  onRename={(name) => renameCollection(c, name)}
                  projects={projects}
                  onMove={(project) => moveCollection(c, project)}
                  onRemove={() => void removeCollection(c)}
                />
              ))}
              {cols.length > 0 && (
                <button className="req__new-col" onClick={newCollection}>
                  + Nova coleção
                </button>
              )}
              <div className="req-projects">
                <div className="req-projects__title" title="Coleções guardadas em .hydra/requisicoes/ dentro da pasta, para irem no git">
                  Pastas de projeto
                </div>
                {projects.map((p) => (
                  <div key={p.name} className="req-projects__item" title={p.path}>
                    <span>{p.name}</span>
                    <button
                      className="row-btn row-btn--quiet-danger"
                      aria-label={`Tirar a pasta ${p.name} da lista`}
                      title="Tirar da lista (os arquivos ficam no projeto)"
                      onClick={() => void removeProjectFolder(p.name)}
                    >
                      ✕
                    </button>
                  </div>
                ))}
                {addingProject ? (
                  <div className="req-projects__add">
                    <input
                      autoFocus
                      value={projectPath}
                      placeholder="Caminho da pasta"
                      spellCheck={false}
                      aria-label="Caminho da pasta do projeto"
                      onChange={(e) => setProjectPath(e.target.value)}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") void addProjectFolder(projectPath);
                        if (e.key === "Escape") setAddingProject(false);
                      }}
                    />
                    <div>
                      <button
                        className="row-btn"
                        onClick={() =>
                          void pickFolder("Pasta do projeto").then((p) => {
                            if (p) void addProjectFolder(p);
                          })
                        }
                      >
                        Escolher…
                      </button>
                      <button className="row-btn" onClick={() => setAddingProject(false)}>
                        Cancelar
                      </button>
                      <button className="row-btn row-btn--danger" onClick={() => void addProjectFolder(projectPath)}>
                        Adicionar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button className="req__new-col" onClick={() => setAddingProject(true)}>
                    + Pasta de projeto
                  </button>
                )}
              </div>
            </div>
          </aside>

          <section className="req__editor">
            {noCollections ? (
              <EmptyState
                icon="globe"
                title="Nenhuma coleção ainda"
                note={
                  httpFiles && httpFiles.length > 0 ? (
                    <>
                      Achamos <code>{httpFiles[0].name}</code> em {httpFiles[0].folder}.{" "}
                      <button className="empty__link" onClick={() => void openFound(httpFiles[0])}>
                        Abrir
                      </button>
                      {httpFiles.length > 1 && ` (e mais ${httpFiles.length - 1})`}
                    </>
                  ) : undefined
                }
                actions={
                  <>
                    <button className="row-btn row-btn--danger" onClick={() => setImporting(true)}>
                      Importar coleção
                    </button>
                    <button className="row-btn" onClick={() => addRequest()}>
                      Nova requisição
                    </button>
                  </>
                }
              >
                Importe do Postman, do Insomnia, um arquivo .http ou cole um curl. Ou comece do zero.
              </EmptyState>
            ) : !item ? (
              <div className="req__empty">
                <p>Escolha uma requisição ou crie uma nova.</p>
                <button className="row-btn" onClick={() => addRequest()}>
                  + Nova requisição
                </button>
              </div>
            ) : (
              <>
                <div className="req__title">
                  <input ref={nameRef} value={item.name} onChange={(e) => update(item.id, { name: e.target.value })} aria-label="Nome da requisição" spellCheck={false} />
                  <input
                    ref={folderRef}
                    className="req__folder"
                    list="req-folders"
                    title="Pasta: escreva outro nome para mover"
                    value={item.folder}
                    onChange={(e) => update(item.id, { folder: e.target.value })}
                    placeholder="pasta"
                    aria-label="Pasta"
                    spellCheck={false}
                  />
                  <datalist id="req-folders">
                    {[...new Set(found?.col.items.map((i) => i.folder).filter(Boolean))].map((f) => (
                      <option key={f} value={f} />
                    ))}
                  </datalist>
                  {cols.length > 1 && found && (
                    <select
                      className="req__move"
                      value={found.col.name}
                      onChange={(e) => moveToCollection(item.id, e.target.value)}
                      aria-label="Coleção"
                      title="Mover para outra coleção"
                    >
                      {cols.map((c) => (
                        <option key={c.name} value={c.name}>
                          {splitCollection(c.name).project ? `${splitCollection(c.name).base} (projeto ${splitCollection(c.name).project})` : c.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="req__line">
                  <select className={`req__method m-${item.method}`} value={item.method} onChange={(e) => update(item.id, { method: e.target.value })} aria-label="Método">
                    {METHODS.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                  <input
                    ref={urlRef}
                    className="req__url"
                    value={item.url}
                    onChange={(e) => update(item.id, { url: e.target.value })}
                    onPaste={(e) => {
                      const text = e.clipboardData.getData("text");
                      const parsed = /^\s*curl(\.exe)?\s/i.test(text) ? importText(text) : null;
                      const got = parsed?.collection.items[0];
                      if (got) {
                        e.preventDefault();
                        update(item.id, { method: got.method, url: got.url, headers: got.headers, body: got.body, auth: got.auth });
                        showNotice("curl colado como requisição");
                      }
                    }}
                    placeholder="https://… ou {{base_url}}/caminho (pode colar um curl)"
                    spellCheck={false}
                    aria-label="Endereço"
                  />
                  {result?.sending ? (
                    <button className="req__send req__send--cancel" onClick={cancel}>
                      Cancelar <kbd>Esc</kbd>
                    </button>
                  ) : (
                    <button className={`req__send${env?.protected && !SAFE.has(item.method) ? " req__send--danger" : ""}`} onClick={() => void send(item)}>
                      Enviar <kbd>Ctrl+Enter</kbd>
                    </button>
                  )}
                </div>
                <div className="req__preview">
                  {preview && <span title={preview}>→ {preview}</span>}
                  {missing.length > 0 && <span className="req__warn">sem valor: {missing.join(", ")}</span>}
                  {env?.readOnly && !SAFE.has(item.method) && <span className="req__warn">ambiente só leitura</span>}
                  {env?.protected && !SAFE.has(item.method) && <span className="req__warn">produção: pede confirmação</span>}
                  {(routes.length > 0 || currentRoute) && (
                    <label className="req__route">
                      rota
                      <select
                        value={currentRoute}
                        onChange={(e) => {
                          const next = { ...routeByEnv, [envName ?? ""]: e.target.value };
                          if (!e.target.value) delete next[envName ?? ""];
                          setRouteByEnv(next);
                          localStorage.setItem(ROUTE_KEY, JSON.stringify(next));
                        }}
                        aria-label="Por onde a requisição sai"
                      >
                        <option value="">direto</option>
                        {routes.map((r) => (
                          <option key={r.sessionId} value={routeId(r)}>
                            pelo SSH: {r.label}
                          </option>
                        ))}
                        {currentRoute && !routes.some((r) => routeId(r) === currentRoute) && (
                          <option value={currentRoute}>pelo SSH: {currentRoute} (desconectada)</option>
                        )}
                      </select>
                    </label>
                  )}
                </div>
                <div className="req__tabs" role="tablist">
                  {(
                    [
                      ["body", "Body"],
                      ["headers", `Headers${item.headers.length ? ` ${item.headers.length}` : ""}`],
                      ["params", `Params${queryParams(item.url).length ? ` ${queryParams(item.url).length}` : ""}`],
                      ["auth", item.auth.kind === "none" ? "Auth" : "Auth •"],
                    ] as [ReqTab, string][]
                  ).map(([id, text]) => (
                    <button key={id} role="tab" aria-selected={reqTab === id} className={reqTab === id ? "is-on" : ""} onClick={() => setReqTab(id)}>
                      {text}
                    </button>
                  ))}
                </div>
                <div className="req__pane">
                  {reqTab === "body" && <BodyEditor body={item.body} onChange={(body) => update(item.id, { body })} />}
                  {reqTab === "headers" && <KeyValues rows={item.headers} onChange={(headers) => update(item.id, { headers })} namePlaceholder="Header" />}
                  {reqTab === "params" && (
                    <KeyValues rows={queryParams(item.url)} onChange={(rows) => update(item.id, { url: withQuery(item.url, rows) })} namePlaceholder="Parâmetro" noToggle />
                  )}
                  {reqTab === "auth" && <AuthEditor auth={item.auth} onChange={(auth) => update(item.id, { auth })} />}
                </div>
                <footer className="req__foot">
                  <button className="row-btn" onClick={() => copy(curlFor(item), "curl")}>
                    Copiar como curl
                  </button>
                  <button className="row-btn" onClick={() => setCoding(true)} title="curl, JavaScript, Python, HTTPie ou PowerShell">
                    Gerar código…
                  </button>
                  <button
                    className="row-btn"
                    disabled={!onRunInTerminal}
                    title={hasSecret(item) ? "Os segredos ficam de fora: troque os {{nomes}} antes de rodar" : "Escreve o curl no painel com foco (sem apertar Enter)"}
                    onClick={() => {
                      onRunInTerminal?.(curlFor(item));
                    }}
                  >
                    Rodar no terminal
                  </button>
                  {onSaveSnippet && (
                    <button
                      className="row-btn"
                      title="Guarda o curl como snippet; as variáveis do ambiente viram {variáveis} preenchidas na hora"
                      onClick={() =>
                        onSaveSnippet({
                          name: item.name || `${item.method} ${item.url}`,
                          command: snippetFor(item),
                          group: "Requisições",
                          description: found ? `Da coleção ${found.col.name}` : "",
                        })
                      }
                    >
                      Salvar como snippet
                    </button>
                  )}
                  <span className="req__spacer" />
                  <button className="row-btn" onClick={() => addRequest(found?.col.name, item)} title="Ctrl+D">
                    Duplicar
                  </button>
                  <button className="row-btn row-btn--quiet-danger" onClick={() => removeRequest(item.id)}>
                    Excluir
                  </button>
                  <button className={`row-btn${found?.col.dirty ? " row-btn--danger" : ""}`} disabled={!found?.col.dirty} onClick={() => found && void save(found.col)} title="Ctrl+S">
                    {found?.col.dirty ? "Salvar •" : "Salvo"}
                  </button>
                </footer>
              </>
            )}
          </section>

          <section className="req__response">
            <ResponseView
              result={result}
              tab={resTab}
              onTab={setResTab}
              onCopy={(t) => copy(t, "Corpo")}
              onNotice={showNotice}
              onCancel={cancel}
              onRetry={item ? (timeoutS) => void send(item, false, env, undefined, timeoutS) : undefined}
              onManageEnvs={() => setManaging(true)}
              onTrustHost={(host) => void trustHost(host)}
              onFixHost={item ? (from, to) => fixHost(item, from, to) : undefined}
              routes={currentRoute ? [] : routes.slice(0, 3).map((r) => ({ id: routeId(r), label: r.label }))}
              onSendVia={item ? (id) => sendVia(item, id) : undefined}
              onPick={result?.sentId ? (path, value) => setCapture({ path, value }) : undefined}
              picked={capture?.path}
              rules={ruleByPath}
            />
          </section>
          {capture && item && found && result?.sentId && (
            <section className="req__capture">
              <CapturePanel
                path={capture.path}
                value={capture.value}
                sentId={result.sentId}
                envs={envs}
                envName={env?.name ?? null}
                collection={found.col.name}
                requestKey={keyOf(item)}
                requestName={item.name}
                rules={itemRules}
                onSaved={(message) => {
                  showNotice(message);
                  setCapture(null);
                  reloadEnvs();
                  listCaptures()
                    .then(setCaptures)
                    .catch(() => {});
                }}
                onDeleteRule={(rule) =>
                  void deleteCapture(rule.collection, rule.requestId, rule.variable)
                    .then(listCaptures)
                    .then(setCaptures)
                    .catch((e) => showNotice(String(e)))
                }
                onClose={() => setCapture(null)}
              />
            </section>
          )}
        </div>
        )}

        {confirmProd && (
          <ProdConfirm
            env={confirmProd.env?.name ?? ""}
            request={confirmProd.req}
            onCancel={() => setConfirmProd(null)}
            onConfirm={() => {
              const { req, env: useEnv } = confirmProd;
              setConfirmProd(null);
              void send(req, true, useEnv);
            }}
          />
        )}
        {confirmClose && (
          <div className="req__overlay" onMouseDown={() => setConfirmClose(false)}>
            <div className="req__confirm" onMouseDown={(e) => e.stopPropagation()}>
              <h3>Salvar as alterações?</h3>
              <p>{cols.filter((c) => c.dirty).map((c) => c.name).join(", ")} tem mudanças que não foram salvas.</p>
              <div className="req__confirm-actions">
                <button className="row-btn" onClick={() => setConfirmClose(false)}>
                  Cancelar
                </button>
                <button
                  className="row-btn row-btn--quiet-danger"
                  onClick={() => {
                    draftReady.current = false;
                    void saveDraft(null).finally(onClose);
                  }}
                >
                  Descartar
                </button>
                <button className="row-btn row-btn--danger" autoFocus onClick={() => void save().then((ok) => ok && onClose())}>
                  Salvar e fechar
                </button>
              </div>
            </div>
          </div>
        )}
        {coding && item && (
          <CodeDialog
            request={item}
            filled={fillRequest(item, scope)}
            hasSecret={hasSecret(item)}
            onCopy={(text, what) => copy(text, what)}
            onClose={() => setCoding(false)}
          />
        )}
        {importing && (
          <ImportDialog
            initial={typeof importing === "object" ? importing : undefined}
            envs={userEnvs}
            currentEnv={env?.name ?? null}
            onClose={() => setImporting(false)}
            onImport={async (imported, target) => {
              const { variables } = imported;
              // O nome vira nome de arquivo: só letras, números, espaço e _ . -
              const collection = { ...imported.collection, name: imported.collection.name.replace(/[^\p{L}\p{N} _.-]/gu, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "") || "Importadas" };
              const existing = cols.find((c) => c.name === collection.name);
              const col: Col = existing
                ? { ...existing, items: [...existing.items, ...collection.items], dirty: true }
                : { name: collection.name, saved: null, items: collection.items, dirty: true };
              if (variables.length) {
                const name = target ?? GLOBALS;
                const base = envs.find((e) => e.name === name) ?? { name, color: "", protected: false, readOnly: false, variables: [] };
                const merged = [...base.variables];
                for (const v of variables) if (!merged.some((m) => m.name === v.name)) merged.push(v);
                await saveEnvironment(
                  { ...base, variables: merged },
                  variables.filter((v) => v.secret && v.value).map((v) => ({ name: v.name, value: v.value! })),
                );
                reloadEnvs();
              }
              setCols((list) => (existing ? list.map((c) => (c === existing ? col : c)) : [...list, col]));
              await save(col);
              setSelected(collection.items[0]?.id ?? null);
              setImporting(false);
            }}
          />
        )}
        {managing && (
          <EnvironmentsDialog
            envs={envs}
            current={env?.name ?? null}
            onChanged={reloadEnvs}
            onUse={(name) => setEnvName(name)}
            onClose={() => setManaging(false)}
          />
        )}
      </div>
    </div>
  );
}

function withAuthQuery(item: RequestItem): string {
  const a = item.auth;
  if (a.kind !== "apiKey" || !a.inQuery) return item.url;
  return `${item.url}${item.url.includes("?") ? "&" : "?"}${a.name}=${a.value}`;
}

// ── Árvore ─────────────────────────────────────────────────────────────────

function CollectionTree(props: {
  col: Col;
  selected: string | null;
  visible: (i: RequestItem) => boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onAddFolder: () => void;
  onRename: (name: string) => void;
  onRemove: () => void;
  projects: Project[];
  /** null = neste computador. */
  onMove: (project: string | null) => void;
}) {
  const { col, selected, visible, onSelect } = props;
  const [open, setOpen] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const items = col.items.filter(visible);
  const folders = new Map<string, RequestItem[]>();
  for (const i of items) folders.set(i.folder, [...(folders.get(i.folder) ?? []), i]);
  const ordered = [...folders].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : 0));
  return (
    <div className="req-col">
      <div className="req-col__head">
        {renaming ? (
          <input
            autoFocus
            defaultValue={splitCollection(col.name).base}
            onBlur={(e) => {
              props.onRename(e.target.value);
              setRenaming(false);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") setRenaming(false);
            }}
            aria-label="Nome da coleção"
          />
        ) : (
          <button className="req-col__name" onClick={() => setOpen((o) => !o)} onDoubleClick={() => setRenaming(true)} title="Duplo clique para renomear">
            <span className={`req-col__caret${open ? " is-open" : ""}`}>▸</span>
            {splitCollection(col.name).base}
            {splitCollection(col.name).project && (
              <span className="req-col__project" title="Fica na pasta do projeto (.hydra/requisicoes), vai no git">
                {splitCollection(col.name).project}
              </span>
            )}
            {col.dirty && <span className="req__dot" title="Não salva" />}
          </button>
        )}
        <span className="req-col__count">{col.items.length}</span>
        {confirm ? (
          <>
            <button className="row-btn row-btn--danger" onClick={props.onRemove}>
              Excluir
            </button>
            <button className="row-btn" onClick={() => setConfirm(false)}>
              Não
            </button>
          </>
        ) : (
          <span className="req-col__actions">
            <button className="row-btn" onClick={props.onAdd} aria-label="Nova requisição nesta coleção" title="Nova requisição aqui">
              +
            </button>
            <button className="row-btn" onClick={props.onAddFolder} aria-label="Nova pasta nesta coleção" title="Nova pasta">
              ▤+
            </button>
            <button className="row-btn" onClick={() => setRenaming(true)} aria-label="Renomear coleção" title="Renomear">
              ✎
            </button>
            {(props.projects.length > 0 || splitCollection(col.name).project) && (
              <select
                className="row-btn req-col__where"
                value={splitCollection(col.name).project ?? ""}
                onChange={(e) => props.onMove(e.target.value || null)}
                aria-label="Onde a coleção fica"
                title="Onde a coleção fica: neste computador ou na pasta de um projeto (vai no git)"
              >
                <option value="">Neste computador</option>
                {props.projects.map((p) => (
                  <option key={p.name} value={p.name}>
                    Projeto {p.name}
                  </option>
                ))}
              </select>
            )}
            <button className="row-btn row-btn--quiet-danger" onClick={() => setConfirm(true)} aria-label="Excluir coleção" title="Excluir coleção">
              ✕
            </button>
          </span>
        )}
      </div>
      {open &&
        ordered.map(([folder, list]) => (
          <div key={folder} className="req-col__folder">
            {folder && <div className="req-col__folder-name">{folder}</div>}
            {list.map((i) => (
              <button key={i.id} className={`req-item${i.id === selected ? " is-selected" : ""}`} onClick={() => onSelect(i.id)} title={i.url}>
                <span className={`req-item__method m-${i.method}`}>{i.method}</span>
                <span className="req-item__name">{i.name}</span>
              </button>
            ))}
          </div>
        ))}
    </div>
  );
}

// ── Editores ───────────────────────────────────────────────────────────────

function KeyValues(props: { rows: KeyValue[]; onChange: (rows: KeyValue[]) => void; namePlaceholder: string; noToggle?: boolean }) {
  const { rows, onChange } = props;
  const set = (i: number, change: Partial<KeyValue>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...change } : r)));
  return (
    <div className="kv">
      {rows.map((r, i) => (
        <div key={i} className={`kv__row${r.enabled ? "" : " is-off"}`}>
          {!props.noToggle && <input type="checkbox" checked={r.enabled} onChange={(e) => set(i, { enabled: e.target.checked })} aria-label="Ligado" />}
          <input value={r.name} onChange={(e) => set(i, { name: e.target.value })} placeholder={props.namePlaceholder} spellCheck={false} />
          <input value={r.value} onChange={(e) => set(i, { value: e.target.value })} placeholder="valor ou {{variavel}}" spellCheck={false} />
          <button className="row-btn row-btn--quiet-danger" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Tirar">
            ✕
          </button>
        </div>
      ))}
      <button className="row-btn kv__add" onClick={() => onChange([...rows, { name: "", value: "", enabled: true }])}>
        + Adicionar
      </button>
    </div>
  );
}

/** Campos de um multipart: texto ou arquivo (escolhido pela janela do sistema; vale também colar o caminho). */
function MultipartFields({ rows, onChange }: { rows: KeyValue[]; onChange: (rows: KeyValue[]) => void }) {
  const set = (i: number, change: Partial<KeyValue>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const pick = async (i: number) => {
    const path = await pickFile("Arquivo para enviar");
    if (path) set(i, { value: path, file: true, name: rows[i].name || "arquivo" });
  };
  return (
    <div className="kv">
      {rows.map((r, i) => (
        <div key={i} className={`kv__row kv__row--multipart${r.enabled ? "" : " is-off"}`}>
          <input type="checkbox" checked={r.enabled} onChange={(e) => set(i, { enabled: e.target.checked })} aria-label="Ligado" />
          <input value={r.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Campo" spellCheck={false} />
          <button
            className="row-btn kv__type"
            title={r.file ? "É um arquivo: clique para virar texto" : "É texto: clique para virar arquivo"}
            onClick={() => set(i, { file: !r.file, value: "" })}
          >
            {r.file ? "Arquivo" : "Texto"}
          </button>
          <input
            value={r.value}
            onChange={(e) => set(i, { value: e.target.value })}
            placeholder={r.file ? "caminho do arquivo" : "valor ou {{variavel}}"}
            spellCheck={false}
            className={r.file ? "mono" : undefined}
          />
          {r.file ? (
            <button className="row-btn" onClick={() => void pick(i)}>
              Escolher…
            </button>
          ) : (
            <span />
          )}
          <button className="row-btn row-btn--quiet-danger" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Tirar">
            ✕
          </button>
        </div>
      ))}
      <div className="kv__adds">
        <button className="row-btn kv__add" onClick={() => onChange([...rows, { name: "", value: "", enabled: true }])}>
          + Texto
        </button>
        <button
          className="row-btn kv__add"
          onClick={async () => {
            const path = await pickFile("Arquivo para enviar");
            if (path) onChange([...rows, { name: "arquivo", value: path, enabled: true, file: true }]);
          }}
        >
          + Arquivo
        </button>
      </div>
    </div>
  );
}

function BodyEditor({ body, onChange }: { body: Body; onChange: (b: Body) => void }) {
  const text = body.kind === "json" || body.kind === "text" ? body.text : "";
  const [jsonError, setJsonError] = useState<string | null>(null);
  const setKind = (kind: Body["kind"]) => {
    if (kind === body.kind) return;
    if (kind === "none") onChange({ kind });
    else if (kind === "form" || kind === "multipart") {
      // Formulário ↔ multipart: os campos de texto passam de um para o outro.
      const fields = body.kind === "form" || body.kind === "multipart" ? body.fields.filter((f) => !f.file) : [];
      onChange({ kind, fields });
    } else onChange({ kind, text });
  };
  return (
    <div className="req-body">
      <div className="req-body__kinds">
        {(
          [
            ["none", "Nenhum"],
            ["json", "JSON"],
            ["form", "Formulário"],
            ["multipart", "Multipart"],
            ["text", "Texto"],
          ] as [Body["kind"], string][]
        ).map(([k, label]) => (
          <button key={k} className={`hchip${body.kind === k ? " is-on" : ""}`} onClick={() => setKind(k)}>
            {label}
          </button>
        ))}
        {body.kind === "json" && (
          <button
            className="row-btn"
            onClick={() => {
              try {
                // Variáveis sem aspas ({{n}}) quebram o JSON: troca por um marcador e volta depois.
                const marks: string[] = [];
                const safe = body.text.replace(/\{\{[^{}]*\}\}/g, (m) => `"\u0001${marks.push(m) - 1}"`);
                const pretty = JSON.stringify(JSON.parse(safe), null, 2).replace(/"\u0001(\d+)"/g, (_, i) => marks[Number(i)]);
                onChange({ kind: "json", text: pretty });
                setJsonError(null);
              } catch (e) {
                setJsonError(String(e).replace(/^SyntaxError: /, ""));
              }
            }}
          >
            Formatar
          </button>
        )}
        {jsonError && <span className="req__warn">{jsonError}</span>}
      </div>
      {body.kind === "none" && <p className="req__hint">Sem corpo.</p>}
      {(body.kind === "json" || body.kind === "text") && (
        <textarea
          className="req-body__text"
          value={body.text}
          onChange={(e) => onChange({ ...body, text: e.target.value })}
          spellCheck={false}
          placeholder={body.kind === "json" ? '{\n  "nome": "{{usuario}}"\n}' : ""}
          aria-label="Corpo"
        />
      )}
      {body.kind === "form" && <KeyValues rows={body.fields} onChange={(fields) => onChange({ kind: "form", fields })} namePlaceholder="Campo" />}
      {body.kind === "multipart" && <MultipartFields rows={body.fields} onChange={(fields) => onChange({ kind: "multipart", fields })} />}
      {(body.kind === "form" || body.kind === "multipart") && (
        <p className="req__hint">
          Content-Type automático:{" "}
          <code>{body.kind === "form" ? "application/x-www-form-urlencoded" : "multipart/form-data"}</code>
          {body.kind === "multipart" && " (com a fronteira gerada na hora de enviar)"}.
        </p>
      )}
    </div>
  );
}

function AuthEditor({ auth, onChange }: { auth: Auth; onChange: (a: Auth) => void }) {
  const setKind = (kind: Auth["kind"]) => {
    if (kind === auth.kind) return;
    if (kind === "none") onChange({ kind });
    else if (kind === "bearer") onChange({ kind, token: "" });
    else if (kind === "basic") onChange({ kind, user: "", password: "" });
    else onChange({ kind, name: "X-API-Key", value: "", inQuery: false });
  };
  const field = (label: string, value: string, set: (v: string) => void, placeholder = "{{variavel}}") => (
    <label className="req-auth__field">
      <span>{label}</span>
      <input value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} spellCheck={false} />
    </label>
  );
  return (
    <div className="req-auth">
      <div className="req-body__kinds">
        {(
          [
            ["none", "Nenhuma"],
            ["bearer", "Bearer"],
            ["basic", "Basic"],
            ["apiKey", "API key"],
          ] as [Auth["kind"], string][]
        ).map(([k, label]) => (
          <button key={k} className={`hchip${auth.kind === k ? " is-on" : ""}`} onClick={() => setKind(k)}>
            {label}
          </button>
        ))}
      </div>
      {auth.kind === "bearer" && field("Token", auth.token, (token) => onChange({ ...auth, token }))}
      {auth.kind === "basic" && (
        <>
          {field("Usuário", auth.user, (user) => onChange({ ...auth, user }), "usuário")}
          {field("Senha", auth.password, (password) => onChange({ ...auth, password }))}
        </>
      )}
      {auth.kind === "apiKey" && (
        <>
          {field("Nome", auth.name, (name) => onChange({ ...auth, name }), "X-API-Key")}
          {field("Valor", auth.value, (value) => onChange({ ...auth, value }))}
          <label className="req-auth__check">
            <input type="checkbox" checked={auth.inQuery} onChange={(e) => onChange({ ...auth, inQuery: e.target.checked })} /> Mandar na URL (em vez de header)
          </label>
        </>
      )}
      {auth.kind !== "none" && (
        <p className="req__hint">Use uma variável marcada como segredo, como {"{{token}}"}: o valor fica no cofre do sistema e não vai para o arquivo da coleção.</p>
      )}
    </div>
  );
}

// ── Confirmação de produção ────────────────────────────────────────────────

function ProdConfirm(props: { env: string; request: RequestItem; onCancel: () => void; onConfirm: () => void }) {
  const [typed, setTyped] = useState("");
  const ok = typed.trim().toLowerCase() === "producao";
  return (
    <div className="req__overlay" onMouseDown={props.onCancel}>
      <div className="req__confirm req__confirm--danger" onMouseDown={(e) => e.stopPropagation()}>
        <h3>
          {props.request.method} em {props.env}
        </h3>
        <p>
          Este ambiente é de produção e <b>{props.request.method}</b> altera dados. Para enviar <b>{props.request.name}</b>, digite <code>producao</code>.
        </p>
        <input
          autoFocus
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && ok) props.onConfirm();
            if (e.key === "Escape") props.onCancel();
          }}
          placeholder="producao"
          aria-label="Digite producao para confirmar"
        />
        <div className="req__confirm-actions">
          <button className="row-btn" onClick={props.onCancel}>
            Cancelar
          </button>
          <button className="row-btn row-btn--danger" disabled={!ok} onClick={props.onConfirm}>
            Enviar em produção
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Importar ───────────────────────────────────────────────────────────────

function CodeDialog(props: {
  request: RequestItem;
  /** A requisição com as variáveis trocadas (segredos continuam como {{nome}}). */
  filled: RequestItem | ReturnType<typeof fillRequest>;
  hasSecret: boolean;
  onCopy: (text: string, what: string) => void;
  onClose: () => void;
}) {
  const [lang, setLang] = useState<(typeof CODE_LANGS)[number]["id"]>("curl");
  const [withValues, setWithValues] = useState(true);
  const current = CODE_LANGS.find((l) => l.id === lang) ?? CODE_LANGS[0];
  const code = current.make(withValues ? props.filled : props.request);
  return (
    <div className="req__overlay" onMouseDown={props.onClose}>
      <div
        className="req__confirm req-code"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") props.onClose();
        }}
      >
        <h3>Gerar código</h3>
        <div className="req-code__langs" role="tablist">
          {CODE_LANGS.map((l) => (
            <button key={l.id} role="tab" aria-selected={l.id === lang} className={`hchip${l.id === lang ? " is-on" : ""}`} onClick={() => setLang(l.id)}>
              {l.label}
            </button>
          ))}
        </div>
        <label className="req-code__opt">
          <input type="checkbox" checked={withValues} onChange={(e) => setWithValues(e.target.checked)} />
          Trocar as variáveis pelos valores do ambiente
        </label>
        <pre className="req-code__out">{code}</pre>
        {props.hasSecret && (
          <p className="req__warn">Os segredos ficam de fora: aparecem como {"{{nome}}"}. Troque antes de rodar.</p>
        )}
        <div className="req__confirm-actions">
          <button className="row-btn" onClick={props.onClose}>
            Fechar
          </button>
          <button autoFocus className="row-btn row-btn--danger" onClick={() => props.onCopy(code, current.label)}>
            Copiar
          </button>
        </div>
      </div>
    </div>
  );
}

function ImportDialog(props: {
  /** Conteúdo já lido (um .http achado nas pastas do usuário). */
  initial?: { text: string; fileName: string };
  envs: Environment[];
  currentEnv: string | null;
  onClose: () => void;
  onImport: (imported: Imported, targetEnv: string | null) => Promise<void>;
}) {
  const [text, setText] = useState(props.initial?.text ?? "");
  const [fileName, setFileName] = useState(props.initial?.fileName ?? "");
  const [target, setTarget] = useState<string>(props.currentEnv ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = useMemo(() => (text.trim() ? importText(text, fileName) : null), [text, fileName]);
  const secrets = parsed?.variables.filter((v) => v.secret).length ?? 0;
  return (
    <div className="req__overlay" onMouseDown={props.onClose}>
      <div
        className="req__confirm req-import"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") props.onClose();
        }}
      >
        <h3>Importar requisições</h3>
        <p>Cole um curl, um arquivo .http ou o JSON exportado do Postman (v2.1) ou do Insomnia. Ou escolha o arquivo.</p>
        <textarea
          autoFocus
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setFileName("");
          }}
          spellCheck={false}
          placeholder={"curl -X POST https://api.exemplo.dev/login -H 'Content-Type: application/json' -d '{\"usuario\":\"ana\"}'"}
          aria-label="Texto para importar"
        />
        <div className="req-import__row">
          <label className="row-btn req-import__file">
            Escolher arquivo…
            <input
              type="file"
              accept=".json,.http,.rest,.txt"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (file.size > 20 * 1024 * 1024) {
                  setError("Arquivo grande demais (máximo 20 MB).");
                  return;
                }
                void file.text().then((t) => {
                  setText(t);
                  setFileName(file.name);
                });
              }}
            />
          </label>
          {fileName && <span className="req__hint">{fileName}</span>}
        </div>
        {text.trim() && !parsed && <p className="req__warn">Não reconheci o formato. Veja se é um curl, um .http ou um JSON do Postman/Insomnia.</p>}
        {parsed && (
          <div className="req-import__summary">
            <p>
              <b>{parsed.collection.items.length}</b> requisição(ões) na coleção <b>{parsed.collection.name}</b>
              {parsed.variables.length > 0 && (
                <>
                  {" "}
                  e <b>{parsed.variables.length}</b> variável(is)
                  {secrets > 0 && <>, {secrets} delas segredo (vão para o cofre, não para o arquivo)</>}
                </>
              )}
              .
            </p>
            {parsed.variables.length > 0 && (
              <label className="req-auth__field">
                <span>Variáveis vão para</span>
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">Globais (valem em todos os ambientes)</option>
                  {props.envs.map((e) => (
                    <option key={e.name} value={e.name}>
                      {e.name}
                    </option>
                  ))}
                  {!props.envs.some((e) => e.name === parsed.collection.name) && (
                    <option value={`\u0001${parsed.collection.name}`}>Novo ambiente: {parsed.collection.name}</option>
                  )}
                </select>
              </label>
            )}
            {parsed.notes.map((n) => (
              <p key={n} className="req__warn">
                {n}
              </p>
            ))}
          </div>
        )}
        {error && <p className="req__error">{error}</p>}
        <div className="req__confirm-actions">
          <button className="row-btn" onClick={props.onClose}>
            Cancelar
          </button>
          <button
            className="row-btn row-btn--danger"
            disabled={!parsed || busy || parsed.collection.items.length === 0}
            onClick={() => {
              if (!parsed) return;
              setBusy(true);
              const env = target.startsWith("\u0001") ? target.slice(1) : target || null;
              props.onImport(parsed, env).catch((e) => {
                setError(String(e));
                setBusy(false);
              });
            }}
          >
            {busy ? "Importando…" : "Importar"}
          </button>
        </div>
      </div>
    </div>
  );
}

function parseDraft(text: string | null): { name: string; saved: string | null; content: string }[] {
  if (!text) return [];
  try {
    const list = JSON.parse(text) as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (d): d is { name: string; saved: string | null; content: string } =>
        !!d && typeof d.name === "string" && typeof d.content === "string" && (d.saved === null || typeof d.saved === "string"),
    );
  } catch {
    return [];
  }
}
