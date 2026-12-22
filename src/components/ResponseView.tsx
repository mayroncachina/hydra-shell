// SPDX-License-Identifier: GPL-3.0-or-later
// Painel da resposta: corpo (formatado, bruto ou prévia), headers, cookies e tempo.
import { useEffect, useMemo, useState } from "react";
import { pickSavePath } from "../core";
import {
  peerCertificate,
  saveResponseBody,
  type HttpError,
  type HttpProgress,
  type HttpResponse,
  type PeerCert,
} from "../core/requests";
import { hostOf } from "../http/vars";
import {
  cellText,
  cookiesOf,
  fileNameFor,
  filterPath,
  formatSize,
  headerOf,
  jsonLines,
  parseJson,
  previewKind,
  tableOf,
} from "../http/response";
import "./ResponseView.css";

/** Erro do envio com o que a tela precisa para explicar. */
export interface Failure extends HttpError {
  method: string;
  /** Endereço como a tela mostra (segredos trocados por ••••). */
  url: string;
  env: string | null;
  /** Host parecido conhecido ("Você quis dizer…?"). */
  suggestion?: { host: string; source: string } | null;
  /** O host aparece escrito no endereço (dá para corrigir direto). */
  literalHost?: boolean;
}

export interface ResponseResult {
  response?: HttpResponse;
  /** Id com que foi enviada: serve para salvar o corpo. */
  sentId?: string;
  error?: string;
  sending?: string;
  failure?: Failure;
  /** Fases do envio em andamento, na ordem em que chegaram. */
  progress?: HttpProgress[];
  startedAt?: number;
  /** O endereço é https (a conexão inclui o TLS). */
  secure?: boolean;
}

export type ResTab = "corpo" | "headers" | "cookies" | "tempo";
type BodyView = "formatado" | "bruto" | "previa";

interface Props {
  result?: ResponseResult;
  tab: ResTab;
  onTab: (t: ResTab) => void;
  onCopy: (text: string) => void;
  onNotice: (text: string) => void;
  /** Sem a aba Tempo (o histórico não guarda as fases). */
  noTiming?: boolean;
  /** Cancela o envio em andamento. */
  onCancel?: () => void;
  /** Envia de novo; `timeoutS` muda o tempo limite só desta vez. */
  onRetry?: (timeoutS?: number) => void;
  onManageEnvs?: () => void;
  /** Aceitar certificado próprio para o host. */
  onTrustHost?: (host: string) => void;
  /** Trocar o host escrito no endereço e enviar. */
  onFixHost?: (from: string, to: string) => void;
  /** Conexões SSH abertas por onde dá para mandar de novo (conexão recusada). */
  routes?: { id: string; label: string }[];
  onSendVia?: (id: string) => void;
  /** Clicar num valor do JSON: guardar em variável. */
  onPick?: (path: string, value: unknown) => void;
  /** Caminho escolhido agora, para destacar. */
  picked?: string | null;
  /** Caminhos com regra de captura: caminho → variável. */
  rules?: Record<string, string>;
}

export function ResponseView({
  result,
  tab,
  onTab,
  onCopy,
  onNotice,
  noTiming,
  onCancel,
  onRetry,
  onManageEnvs,
  onTrustHost,
  onFixHost,
  routes,
  onSendVia,
  onPick,
  picked,
  rules,
}: Props) {
  const res = result?.response;
  const json = useMemo(() => (res ? parseJson(res) : null), [res]);
  const [view, setView] = useState<BodyView>("formatado");
  const [path, setPath] = useState("");
  const lines = useMemo(() => (onPick && json?.ok ? jsonLines(json.value) : null), [onPick, json]);

  if (result?.sending) return <Sending result={result} onCancel={onCancel} />;
  if (result?.failure && result.failure.kind !== "outro") {
    return (
      <FailureCard
        failure={result.failure}
        result={result}
        onRetry={onRetry}
        onManageEnvs={onManageEnvs}
        onTrustHost={onTrustHost}
        onFixHost={onFixHost}
        routes={routes}
        onSendVia={onSendVia}
      />
    );
  }
  if (result?.error) {
    return (
      <div className="req-res">
        <div className="req-res__bar">
          <span className="req-res__label">RESPOSTA</span>
          <span className="req-res__status s-err">Erro</span>
        </div>
        <p className="req__error">{result.error}</p>
      </div>
    );
  }
  if (!res || !json) {
    return (
      <div className="req__empty">
        <p>A resposta aparece aqui.</p>
        <p className="req__hint">Ctrl+Enter envia; Esc cancela.</p>
      </div>
    );
  }

  const value = json.ok ? json.value : undefined;
  const preview = previewKind(res, value);
  const shown: BodyView = view === "previa" && !preview ? "formatado" : view;
  const cookies = cookiesOf(res);
  const cls = res.status < 300 ? "s-ok" : res.status < 400 ? "s-redir" : "s-err";
  const filtered = json.ok && path.trim() ? filterPath(value, path) : value;
  const bodyText = json.ok ? (filtered === undefined ? "" : JSON.stringify(filtered, null, 2)) : res.body;

  const save = async () => {
    if (!result?.sentId) return;
    const target = await pickSavePath("Salvar o corpo da resposta", fileNameFor(res));
    if (!target) return;
    try {
      const n = await saveResponseBody(result.sentId, target);
      onNotice(`Salvo: ${formatSize(n)} em ${target}`);
    } catch (e) {
      onNotice(String(e));
    }
  };

  const tabs: [ResTab, string][] = [
    ["corpo", "Corpo"],
    ["headers", `Headers ${res.headers.length}`],
    ["cookies", cookies.length ? `Cookies ${cookies.length}` : "Cookies"],
    ["tempo", "Tempo"],
  ].filter(([t]) => !noTiming || t !== "tempo") as [ResTab, string][];

  return (
    <div className="req-res">
      <div className="req-res__bar">
        <span className="req-res__label">RESPOSTA</span>
        <span className={`req-res__status ${cls}`}>
          {res.status} {res.statusText}
        </span>
        <span className="req-res__meta" title={res.url}>
          {res.timeMs} ms · {formatSize(res.size)} · {res.version}
        </span>
      </div>
      <div className="res-tabs" role="tablist">
        {tabs.map(([t, label]) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={`res-tabs__tab${tab === t ? " is-on" : ""}`}
            onClick={() => onTab(t)}
          >
            {label}
          </button>
        ))}
      </div>
      {res.truncated && (
        <p className="req__warn req-res__note">
          Resposta grande: mostrando só o começo. O limite fica em Configurações › Requisições HTTP.
        </p>
      )}
      {res.insecure && (
        <p className="req__warn req-res__note">
          Certificado não verificado, como pedem as Configurações › Requisições HTTP.
        </p>
      )}

      {tab === "corpo" && (
        <>
          <div className="res-tools">
            <div className="res-tools__views">
              {(
                [
                  ["formatado", "Formatado"],
                  ["bruto", "Bruto"],
                  ["previa", preview === "imagem" ? "Imagem" : preview === "html" ? "Página" : "Tabela"],
                ] as [BodyView, string][]
              )
                .filter(([v]) => v !== "previa" || preview)
                .map(([v, label]) => (
                  <button key={v} className={`hchip${shown === v ? " is-on" : ""}`} onClick={() => setView(v)}>
                    {label}
                  </button>
                ))}
            </div>
            {json.ok && shown === "formatado" && (
              <input
                className="res-tools__path"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="filtrar: itens[*].id"
                title="Caminho no JSON: itens[0].cliente, itens[*].id ou $.total"
                spellCheck={false}
                aria-label="Filtrar por caminho"
              />
            )}
            <button className="row-btn" onClick={() => onCopy(shown === "bruto" ? res.body : bodyText)}>
              Copiar
            </button>
            <button
              className="row-btn"
              disabled={!result?.sentId}
              onClick={() => void save()}
              title="Grava o corpo como veio do servidor"
            >
              Salvar…
            </button>
          </div>
          {shown === "formatado" && lines && onPick && !path.trim() && (
            <>
              <p className="res-pick__hint">Clique num valor para guardar em uma variável.</p>
              <JsonPick lines={lines} onPick={onPick} picked={picked ?? null} rules={rules ?? {}} />
            </>
          )}
          {shown === "formatado" && !(lines && onPick && !path.trim()) && (
            <pre className="req-res__body">
              {json.ok ? (
                filtered === undefined ? (
                  <span className="res-empty">Nada nesse caminho.</span>
                ) : (
                  <JsonText text={bodyText} />
                )
              ) : (
                res.body || "(sem corpo)"
              )}
            </pre>
          )}
          {shown === "bruto" && <pre className="req-res__body">{res.body || "(sem corpo)"}</pre>}
          {shown === "previa" && preview === "imagem" && (
            <div className="req-res__body res-image">
              <img
                src={`data:${headerOf(res, "content-type").split(";")[0]};base64,${res.image}`}
                alt="Imagem da resposta"
              />
            </div>
          )}
          {shown === "previa" && preview === "html" && (
            // Sem scripts, sem formulários e sem acesso ao app: só para ver.
            <iframe className="req-res__body res-html" sandbox="" srcDoc={res.body} title="Prévia da página" />
          )}
          {shown === "previa" && preview === "tabela" && <JsonTable value={value} />}
        </>
      )}

      {tab === "headers" && (
        <div className="req-res__headers">
          {res.headers.map(([k, v], i) => (
            <div key={i}>
              <span>{k}</span>
              <code>{v}</code>
            </div>
          ))}
        </div>
      )}

      {tab === "cookies" &&
        (cookies.length ? (
          <div className="res-cookies">
            {cookies.map((c, i) => (
              <div key={i} className="res-cookie">
                <div className="res-cookie__head">
                  <b>{c.name}</b>
                  <code>{c.value}</code>
                </div>
                <div className="res-cookie__attrs">
                  <span>Domínio: {c.domain ?? "o mesmo do pedido"}</span>
                  <span>Caminho: {c.path ?? "—"}</span>
                  <span>Expira: {c.expires ?? "ao fechar (sessão)"}</span>
                  {c.httpOnly && <span className="res-cookie__flag">HttpOnly</span>}
                  {c.secure && <span className="res-cookie__flag">Secure</span>}
                  {c.sameSite && <span className="res-cookie__flag">SameSite={c.sameSite}</span>}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="res-empty res-pad">O servidor não mandou cookies (nenhum Set-Cookie).</p>
        ))}

      {tab === "tempo" && <TimingView res={res} />}
    </div>
  );
}

function TimingView({ res }: { res: HttpResponse }) {
  const t = res.timing;
  const phases: [string, number | null, string][] = [
    ["DNS", t.dnsMs, "Resolver o nome do servidor"],
    ["Conexão", t.connectMs, "TCP e, em https, o TLS"],
    ["Espera", t.waitMs, "Enviar e esperar o primeiro byte da resposta"],
    ["Download", t.downloadMs, "Receber o corpo"],
  ];
  const total = Math.max(1, res.timeMs);
  let offset = 0;
  return (
    <div className="res-timing">
      {phases.map(([name, ms, hint]) => {
        const start = offset;
        if (ms !== null) offset += ms;
        return (
          <div key={name} className="res-timing__row" title={hint}>
            <span className="res-timing__name">{name}</span>
            <span className="res-timing__track">
              {ms !== null && (
                <span
                  className={`res-timing__bar res-timing__bar--${name === "Conexão" ? "conexao" : name.toLowerCase()}`}
                  style={{ left: `${(start / total) * 100}%`, width: `max(2px, ${(ms / total) * 100}%)` }}
                />
              )}
            </span>
            <span className="res-timing__ms">{ms === null ? "—" : `${ms} ms`}</span>
          </div>
        );
      })}
      <div className="res-timing__row res-timing__row--total">
        <span className="res-timing__name">Total</span>
        <span />
        <span className="res-timing__ms">{res.timeMs} ms</span>
      </div>
      <p className="req__hint">
        {t.dnsMs === null && "Sem DNS: o endereço já é um IP. "}
        {res.version} · {res.url}
      </p>
    </div>
  );
}

function JsonTable({ value }: { value: unknown }) {
  const table = tableOf(value);
  if (!table) return null;
  return (
    <div className="req-res__body res-table">
      <table>
        <thead>
          <tr>
            {table.columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
            <tr key={i}>
              {row.map((v, j) => (
                <td key={j}>{cellText(v)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Cores do JSON formatado, sem biblioteca. */
const FAILURE_TITLE: Record<HttpError["kind"], string> = {
  tempo: "Tempo esgotado",
  dns: "Endereço não encontrado",
  certificado: "Certificado não confiável",
  recusada: "Conexão recusada",
  variavel: "Variável sem valor",
  cancelado: "Cancelado",
  outro: "Falha ao enviar",
};

/** Erro com diagnóstico: o que aconteceu, até onde chegou e o que fazer. */
function FailureCard({
  failure: f,
  result,
  onRetry,
  onManageEnvs,
  onTrustHost,
  onFixHost,
  routes = [],
  onSendVia,
}: {
  failure: Failure;
  result: ResponseResult;
  onRetry?: (timeoutS?: number) => void;
  onManageEnvs?: () => void;
  onTrustHost?: (host: string) => void;
  onFixHost?: (from: string, to: string) => void;
  routes?: { id: string; label: string }[];
  onSendVia?: (id: string) => void;
}) {
  const host = hostOf(f.url);
  const [cert, setCert] = useState<PeerCert | "lendo" | { error: string } | null>(null);
  const showCert = () => {
    if (cert && cert !== "lendo") return setCert(null);
    setCert("lendo");
    peerCertificate(f.url)
      .then(setCert)
      .catch((e) => setCert({ error: String(e) }));
  };
  let port = "";
  try {
    const u = new URL(f.url);
    port = u.port || (u.protocol === "https:" ? "443" : "80");
  } catch {
    /* endereço que nem chegou a ser lido */
  }
  const steps = result.progress ?? [];
  const last = (phase: HttpProgress["phase"]) => [...steps].reverse().find((p) => p.phase === phase);
  const dns = last("dns");
  const connect = last("conexao");
  const rows: { ok: boolean; label: string; value: string }[] = [];
  if (f.kind === "tempo" || f.kind === "recusada") {
    if (dns) rows.push({ ok: true, label: "Endereço encontrado", value: `${dns.ms} ms` });
    if (f.kind === "tempo") {
      if (connect)
        rows.push({
          ok: true,
          label: result.secure ? "Conectado e seguro (TLS)" : "Conectado",
          value: `${connect.ms} ms`,
        });
      rows.push({
        ok: false,
        label: connect ? "Resposta do servidor" : "Conexão",
        value: `nada em ${f.timeoutS} s`,
      });
    } else {
      rows.push({ ok: false, label: `Porta ${port}`, value: "recusada" });
    }
  }
  if (f.kind === "dns") rows.push({ ok: false, label: `DNS: ${host}`, value: "não existe" });
  const title =
    f.kind === "tempo"
      ? `${FAILURE_TITLE.tempo} · ${f.timeoutS} s`
      : f.kind === "recusada"
        ? `${FAILURE_TITLE.recusada} · ${host}:${port}`
        : FAILURE_TITLE[f.kind];
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1";
  return (
    <div className="req-res">
      <div className="req-res__bar">
        <span className="req-res__label">RESPOSTA</span>
        <span className="req-res__status s-err">{f.kind === "cancelado" ? "Cancelado" : "Erro"}</span>
      </div>
      <div className={`res-fail res-fail--${f.kind}`}>
        <h3 className="res-fail__title">{title}</h3>
        <code className="res-fail__url">
          <b className={`m-${f.method}`}>{f.method}</b> {f.url}
        </code>
        {rows.length > 0 && (
          <ul className="res-fail__steps">
            {rows.map((r) => (
              <li key={r.label} className={r.ok ? "is-ok" : "is-bad"}>
                <span>{r.ok ? "✓" : "✕"}</span>
                <span>{r.label}</span>
                <code>{r.value}</code>
              </li>
            ))}
          </ul>
        )}
        <p className="res-fail__text">
          {f.kind === "tempo" &&
            (connect
              ? "O servidor recebeu o pedido mas não respondeu. Pode estar lento ou travado num serviço de que depende."
              : "Não deu para conectar a tempo. O servidor pode estar fora do ar, ou um firewall está segurando a conexão.")}
          {f.kind === "dns" &&
            (f.suggestion ? (
              <>
                Você quis dizer <b>{f.suggestion.host}</b>?{" "}
                <span className="res-fail__muted">({f.suggestion.source})</span>
              </>
            ) : (
              "Esse nome não existe para o DNS. Confira se está escrito certo, ou se precisa de VPN para chegar nele."
            ))}
          {f.kind === "certificado" && (
            <>
              {certReason(f.message)}
              Ninguém garante que esse servidor é quem diz ser. Comum em ambientes internos; perigoso na internet.
            </>
          )}
          {f.kind === "recusada" &&
            (local
              ? `Nada está rodando na porta ${port}. A API local está de pé?`
              : routes.length > 0 && onSendVia
                ? `Nada respondeu na porta ${port}. O serviço pode estar parado, ou só aceita conexões de dentro da rede: nesse caso mande pelo SSH de uma aba aberta.`
                : `Nada respondeu na porta ${port}. O serviço pode estar parado, ou só aceita conexões de dentro da rede: nesse caso abra uma conexão SSH com um servidor de lá e escolha a rota "pelo SSH", ou use um túnel.`)}
          {f.kind === "variavel" && (
            <>
              {f.env ? (
                <>
                  Em <b>{f.env}</b>,{" "}
                </>
              ) : (
                "Sem ambiente, "
              )}
              {f.missing.map((m, i) => (
                <span key={m}>
                  {i > 0 && ", "}
                  <code>{`{{${m}}}`}</code>
                </span>
              ))}{" "}
              {f.missing.length === 1 ? "está vazia" : "estão vazias"}. A requisição não foi enviada.
              <span className="res-fail__muted">
                {" "}
                Nada sai com variável vazia: evita mandar texto como {"{{token}}"} para o servidor por engano.
              </span>
            </>
          )}
          {f.kind === "cancelado" && "Você cancelou o envio. Nada mais chega desta vez."}
        </p>
        {cert && cert !== "lendo" && ("error" in cert ? <p className="req__error">{cert.error}</p> : <CertDetails cert={cert} host={host} />)}
        <div className="res-fail__actions">
          {f.kind === "dns" && f.suggestion && f.literalHost && onFixHost && (
            <button className="row-btn row-btn--danger" onClick={() => onFixHost(host, f.suggestion!.host)}>
              Corrigir e enviar
            </button>
          )}
          {(f.kind === "variavel" || (f.kind === "dns" && f.suggestion && !f.literalHost)) && onManageEnvs && (
            <button className={`row-btn${f.kind === "variavel" ? " row-btn--danger" : ""}`} onClick={onManageEnvs}>
              {f.kind === "variavel" ? `Preencher${f.env ? ` em ${f.env}` : ""}` : "Abrir ambientes"}
            </button>
          )}
          {f.kind === "recusada" &&
            !local &&
            onSendVia &&
            routes.map((r, i) => (
              <button key={r.id} className={`row-btn${i === 0 ? " row-btn--danger" : ""}`} onClick={() => onSendVia(r.id)}>
                Enviar pelo SSH de {r.label}
              </button>
            ))}
          {f.kind === "certificado" && (
            <button className="row-btn" onClick={showCert} disabled={cert === "lendo"}>
              {cert === "lendo" ? "Lendo o certificado…" : cert ? "Esconder certificado" : "Ver certificado"}
            </button>
          )}
          {f.kind === "certificado" && onTrustHost && host && (
            <button className="row-btn" onClick={() => onTrustHost(host)}>
              Aceitar só para {host}
            </button>
          )}
          {f.kind !== "variavel" && onRetry && (
            <button className={`row-btn${f.kind === "tempo" ? " row-btn--danger" : ""}`} onClick={() => onRetry()}>
              Tentar de novo
            </button>
          )}
          {f.kind === "tempo" && onRetry && f.timeoutS < 120 && (
            <button className="row-btn" onClick={() => onRetry(120)}>
              Esperar até 2 min
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** "(vencido)" no fim da mensagem do núcleo vira uma frase. */
function certReason(message: string): string {
  const why = /\(([^)]*)\)/.exec(message)?.[1];
  return why ? `O certificado deste endereço não é confiável: ${why}${why.endsWith("?") ? "" : "."} ` : "";
}

/** O certificado que o servidor mostrou, para decidir antes de aceitar. */
function CertDetails({ cert, host }: { cert: PeerCert; host: string }) {
  const now = Date.now();
  const day = (ms: number) => new Date(ms).toLocaleDateString("pt-BR");
  const expired = cert.notAfter < now;
  const early = cert.notBefore > now;
  const plainHost = host.replace(/:\d+$/, "").toLowerCase();
  const covers = cert.names.some((n) =>
    n.startsWith("*.") ? plainHost.endsWith(n.slice(1).toLowerCase()) && plainHost.split(".").length === n.split(".").length : n.toLowerCase() === plainHost,
  );
  const rows: [string, React.ReactNode, boolean?][] = [
    ["Para", cert.subject || "(sem nome)"],
    ["Emitido por", cert.selfSigned ? `${cert.issuer} (ele mesmo: autoassinado)` : cert.issuer, cert.selfSigned],
    [
      "Vale",
      `de ${day(cert.notBefore)} até ${day(cert.notAfter)}${expired ? " (vencido)" : early ? " (ainda não começou)" : ""}`,
      expired || early,
    ],
    [
      "Nomes",
      cert.names.length ? `${cert.names.join(", ")}${covers ? "" : ` (não inclui ${plainHost})`}` : "nenhum",
      !covers,
    ],
    ["SHA-256", <code key="h">{cert.sha256}</code>],
  ];
  return (
    <dl className="res-cert">
      {rows.map(([label, value, bad]) => (
        <div key={label} className={bad ? "is-bad" : ""}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "Enviando": as fases que já passaram, a atual e quanto falta para o tempo limite. */
function Sending({ result, onCancel }: { result: ResponseResult; onCancel?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(t);
  }, []);
  const steps = result.progress ?? [];
  const find = (phase: HttpProgress["phase"]) => [...steps].reverse().find((p) => p.phase === phase);
  const limit = find("inicio")?.ms ?? 0;
  const dns = find("dns");
  const connect = find("conexao");
  const answer = find("resposta");
  const down = find("baixando");
  const elapsed = now - (result.startedAt ?? now);
  const title = answer
    ? `Recebendo a resposta…${down ? ` ${formatSize(down.bytes)}` : ""}`
    : connect
      ? "Esperando o servidor…"
      : "Conectando…";
  const rows: { done: boolean; label: string; value: string }[] = [];
  if (dns) rows.push({ done: true, label: "Endereço encontrado (DNS)", value: `${dns.ms} ms` });
  if (connect)
    rows.push({
      done: true,
      label: result.secure ? "Conectado, com conexão segura (TLS)" : "Conectado",
      value: `${connect.ms} ms`,
    });
  const waited = `${Math.round(elapsed / 100) / 10} s`;
  if (answer) rows.push({ done: true, label: "Servidor respondeu", value: `${answer.ms} ms` });
  else if (connect) rows.push({ done: false, label: "Pedido enviado, esperando resposta", value: waited });
  else if (elapsed > 400)
    rows.push({ done: false, label: dns ? "Conectando" : "Procurando o endereço", value: waited });
  const left = limit ? Math.max(0, Math.ceil((limit - elapsed) / 1000)) : null;
  return (
    <div className="req__empty res-sending" aria-live="polite">
      <span className="req__spinner" />
      <p className="res-sending__title">{title}</p>
      {rows.length > 0 && (
        <ul className="res-sending__steps">
          {rows.map((r) => (
            <li key={r.label} className={r.done ? "is-done" : ""}>
              <span className="res-sending__check">{r.done ? "✓" : ""}</span>
              <span>{r.label}</span>
              <code>{r.value}</code>
            </li>
          ))}
        </ul>
      )}
      {limit > 0 && (
        <div className="res-sending__limit">
          <div className="res-sending__bar">
            <span style={{ width: `${Math.min(100, (elapsed / limit) * 100)}%` }} />
          </div>
          <small>Desiste em {left} s · muda em Configurações › Requisições HTTP</small>
        </div>
      )}
      {onCancel && (
        <button className="row-btn" onClick={onCancel}>
          Cancelar <kbd>Esc</kbd>
        </button>
      )}
      <p className="req__hint">Pode continuar usando o app. A resposta aparece aqui quando chegar.</p>
    </div>
  );
}

function JsonPick({
  lines,
  onPick,
  picked,
  rules,
}: {
  lines: NonNullable<ReturnType<typeof jsonLines>>;
  onPick: (path: string, value: unknown) => void;
  picked: string | null;
  rules: Record<string, string>;
}) {
  return (
    <div className="req-res__body res-pick" role="list">
      {lines.map((l, i) => {
        const leaf = l.kind !== "punct" && l.path !== null;
        const rule = l.path !== null ? rules[l.path] : undefined;
        const content = (
          <>
            {"  ".repeat(l.indent)}
            {l.key !== null && (
              <>
                <span className="j-key">{JSON.stringify(l.key)}</span>:{" "}
              </>
            )}
            <span className={l.kind === "punct" ? "" : `j-${l.kind}`}>{l.text}</span>
            {l.comma && ","}
            {rule && <span className="res-pick__rule"> ← {`{{${rule}}}`}</span>}
          </>
        );
        return leaf ? (
          <button
            key={i}
            role="listitem"
            className={`res-pick__line is-leaf${picked === l.path ? " is-picked" : ""}`}
            onClick={() => onPick(l.path!, l.value)}
            title={`Guardar ${l.path} em uma variável`}
          >
            {content}
          </button>
        ) : (
          <div key={i} role="listitem" className="res-pick__line">
            {content}
          </div>
        );
      })}
    </div>
  );
}

export function JsonText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  const re = /("(?:[^"\\]|\\.)*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1]) {
      parts.push(
        <span key={k++} className={m[2] ? "j-key" : "j-str"}>
          {m[1]}
        </span>,
      );
      if (m[2]) parts.push(m[2]);
    } else if (m[3])
      parts.push(
        <span key={k++} className="j-lit">
          {m[3]}
        </span>,
      );
    else
      parts.push(
        <span key={k++} className="j-num">
          {m[4]}
        </span>,
      );
    last = re.lastIndex;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}
