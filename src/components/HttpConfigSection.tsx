// SPDX-License-Identifier: GPL-3.0-or-later
// Configurações › Requisições HTTP (docs/telas/ConfigHttp.webp). Grava em [http] no config.toml.
import { useEffect, useState } from "react";
import { setConfigValue, type HttpConfig, type Settings } from "../core";
import { pickFile } from "../core/dialog";
import { checkClientCert, setClientCerts, type ClientCert } from "../core/settings";
import { clearCookies } from "../core/requests";

interface Props {
  settings: Settings | null;
  onError: (error: string | null) => void;
}

const TIMEOUTS = [10, 30, 60, 120, 300];
const SIZES = [5, 10, 20, 50, 100, 200];
const HISTORY = [0, 100, 500, 1000, 5000];

const DEFAULTS: HttpConfig = {
  timeout: 30,
  followRedirects: true,
  cookies: true,
  userAgent: "",
  maxBodyMb: 20,
  verifyTls: true,
  insecureHosts: ["localhost"],
  proxy: "sistema",
  proxyUrl: "",
  noProxy: ["localhost", "127.0.0.1"],
  historyPerCollection: 500,
  indexResponses: true,
  clientCerts: [],
};

const PEM_FILTERS = [
  { name: "PEM", extensions: ["pem", "crt", "cer", "key"] },
  { name: "Todos", extensions: ["*"] },
];

/** Nome do arquivo, para a lista não ficar com caminhos enormes. */
function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** Certificados de cliente (mTLS): host → arquivos PEM. Só os caminhos vão para o config.toml. */
function ClientCerts({ certs, onError }: { certs: ClientCert[]; onError: (e: string | null) => void }) {
  const [adding, setAdding] = useState(false);
  const [hosts, setHosts] = useState("");
  const [cert, setCert] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setAdding(false);
    setHosts("");
    setCert("");
    setKey("");
  };

  const add = async () => {
    const list = splitList(hosts.toLowerCase());
    if (!list.length) return onError("Diga para quais hosts vale o certificado (ex.: api.interna, *.banco.local).");
    const bad = list.find((h) => !/^(\*\.)?[a-z0-9.-]+$/.test(h));
    if (bad) return onError(`Host inválido: ${bad}. Use um nome (api.interna) ou *.dominio`);
    if (!cert.trim()) return onError("Escolha o arquivo do certificado.");
    setBusy(true);
    try {
      await checkClientCert(cert.trim(), key.trim());
      await setClientCerts([...certs, { hosts: list, cert: cert.trim(), key: key.trim() }]);
      onError(null);
      reset();
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = (i: number) =>
    void setClientCerts(certs.filter((_, j) => j !== i))
      .then(() => onError(null))
      .catch((e) => onError(String(e)));

  const choose = async (title: string, set: (p: string) => void) => {
    const path = await pickFile(title, PEM_FILTERS);
    if (path) set(path);
  };

  return (
    <div className="config__block">
      <span>Certificado de cliente (mTLS)</span>
      {certs.length > 0 && (
        <ul className="http-certs">
          {certs.map((c, i) => (
            <li key={i}>
              <code>{c.hosts.join(", ")}</code>
              <span title={c.key ? `${c.cert}\n${c.key}` : c.cert}>
                {fileName(c.cert)}
                {c.key && ` + ${fileName(c.key)}`}
              </span>
              <button aria-label={`Tirar o certificado de ${c.hosts.join(", ")}`} onClick={() => remove(i)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <div className="http-certs__form">
          <label>
            <span>Hosts</span>
            <input
              value={hosts}
              placeholder="api.interna, *.banco.local"
              spellCheck={false}
              onChange={(e) => setHosts(e.target.value)}
            />
          </label>
          <label>
            <span>Certificado (PEM)</span>
            <input value={cert} spellCheck={false} onChange={(e) => setCert(e.target.value)} />
            <button
              type="button"
              className="row-btn"
              onClick={() => void choose("Certificado de cliente (PEM)", setCert)}
            >
              Escolher…
            </button>
          </label>
          <label>
            <span>Chave (PEM)</span>
            <input
              value={key}
              placeholder="Vazio se vier junto com o certificado"
              spellCheck={false}
              onChange={(e) => setKey(e.target.value)}
            />
            <button type="button" className="row-btn" onClick={() => void choose("Chave privada (PEM)", setKey)}>
              Escolher…
            </button>
          </label>
          <div className="http-certs__actions">
            <button type="button" className="row-btn" onClick={reset}>
              Cancelar
            </button>
            <button type="button" className="row-btn row-btn--danger" disabled={busy} onClick={() => void add()}>
              {busy ? "Conferindo…" : "Adicionar"}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="row-btn http-certs__add" onClick={() => setAdding(true)}>
          + Certificado
        </button>
      )}
      <small>
        Só os caminhos ficam salvos; os arquivos continuam onde você guardou. Vale só para os hosts escolhidos e não
        segue redirecionamento para outro host.
      </small>
    </div>
  );
}

/** Lista separada por vírgula: tira espaços e repetidos. */
function splitList(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ].slice(0, 20);
}

export function HttpConfigSection({ settings, onError }: Props) {
  const http = settings?.config.http ?? DEFAULTS;
  const [userAgent, setUserAgent] = useState(http.userAgent);
  const [proxyUrl, setProxyUrl] = useState(http.proxyUrl);
  const [noProxy, setNoProxy] = useState(http.noProxy.join(", "));
  const [newHost, setNewHost] = useState("");
  const [cookieNote, setCookieNote] = useState<string | null>(null);
  useEffect(() => setUserAgent(http.userAgent), [http.userAgent]);
  useEffect(() => setProxyUrl(http.proxyUrl), [http.proxyUrl]);
  useEffect(() => setNoProxy(http.noProxy.join(", ")), [http.noProxy]);

  const save = (key: string, value: string | number | boolean | string[]) =>
    void setConfigValue("http", key, value)
      .then(() => onError(null))
      .catch((e) => onError(String(e)));

  const addHost = () => {
    const host = newHost.trim().toLowerCase();
    if (!host) return;
    if (!/^(\*\.)?[a-z0-9.-]+$/.test(host)) {
      onError(`Host inválido: ${host}. Use um nome (api.interno) ou *.dominio`);
      return;
    }
    if (!http.insecureHosts.includes(host)) save("hosts_sem_verificacao", [...http.insecureHosts, host]);
    setNewHost("");
  };

  return (
    <>
      <div className="config__head">
        <div>
          <h1>Requisições HTTP</h1>
          <p>Como o cliente HTTP envia as requisições: tempo limite, certificados, proxy e histórico.</p>
        </div>
      </div>
      <div className="config__cols">
        <section className="config__card">
          <h3>Envio</h3>
          <label className="config__row">
            <span>
              Tempo limite
              <small>Desiste se o servidor não responder</small>
            </span>
            <select value={http.timeout} onChange={(e) => save("tempo_limite", Number(e.target.value))}>
              {[...new Set([...TIMEOUTS, http.timeout])]
                .sort((a, b) => a - b)
                .map((s) => (
                  <option key={s} value={s}>
                    {s >= 60 && s % 60 === 0 ? `${s / 60} ${s === 60 ? "minuto" : "minutos"}` : `${s} segundos`}
                  </option>
                ))}
            </select>
          </label>
          <Toggle
            label="Seguir redirecionamentos"
            hint="Até 10 saltos"
            on={http.followRedirects}
            onChange={(v) => save("seguir_redirecionamentos", v)}
          />
          <div className="config__row">
            <span>
              Guardar cookies por ambiente
              <small>{cookieNote ?? "Voltam sozinhos nas próximas requisições, enquanto o app está aberto"}</small>
            </span>
            <span className="config__inline">
              {http.cookies && (
                <button
                  className="row-btn"
                  onClick={() =>
                    void clearCookies(null).then(() => {
                      setCookieNote("Cookies esquecidos em todos os ambientes.");
                      window.setTimeout(() => setCookieNote(null), 2500);
                    })
                  }
                >
                  Esquecer
                </button>
              )}
              <button
                role="switch"
                aria-checked={http.cookies}
                aria-label="Guardar cookies por ambiente"
                className={`switch${http.cookies ? " is-on" : ""}`}
                onClick={() => save("cookies_por_ambiente", !http.cookies)}
              >
                <span />
              </button>
            </span>
          </div>
          <label className="config__row">
            <span>
              User-Agent
              <small>Enviado em toda requisição; vazio volta ao padrão</small>
            </span>
            <input
              value={userAgent}
              placeholder="HydraShell/0.1"
              spellCheck={false}
              onChange={(e) => setUserAgent(e.target.value)}
              onBlur={() => userAgent.trim() !== http.userAgent && save("user_agent", userAgent.trim())}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          </label>
          <label className="config__row">
            <span>
              Tamanho máximo da resposta
              <small>Acima disso, mostra só o começo</small>
            </span>
            <select value={http.maxBodyMb} onChange={(e) => save("tamanho_maximo_mb", Number(e.target.value))}>
              {[...new Set([...SIZES, http.maxBodyMb])]
                .sort((a, b) => a - b)
                .map((s) => (
                  <option key={s} value={s}>
                    {s} MB
                  </option>
                ))}
            </select>
          </label>
        </section>

        <section className="config__card">
          <h3>Certificados (TLS)</h3>
          <Toggle
            label="Verificar certificados"
            hint="Recomendado. Desligar só para testes"
            on={http.verifyTls}
            onChange={(v) => save("verificar_certificados", v)}
          />
          <div className="config__block">
            <span>Aceitar certificado próprio nestes hosts</span>
            <div className="http-hosts">
              {http.insecureHosts.map((h) => (
                <span key={h} className="http-hosts__chip">
                  <code>{h}</code>
                  <button
                    aria-label={`Tirar ${h}`}
                    onClick={() =>
                      save(
                        "hosts_sem_verificacao",
                        http.insecureHosts.filter((x) => x !== h),
                      )
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
              <input
                className="http-hosts__add"
                value={newHost}
                placeholder="+ Host"
                spellCheck={false}
                aria-label="Novo host"
                onChange={(e) => setNewHost(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addHost()}
                onBlur={addHost}
              />
            </div>
            <small>Mostra um aviso amarelo na resposta quando usado. Aceita *.dominio.</small>
          </div>
          <ClientCerts certs={http.clientCerts ?? []} onError={onError} />
        </section>

        <section className="config__card">
          <h3>Proxy</h3>
          <div className="http-seg" role="radiogroup" aria-label="Proxy">
            {(
              [
                ["sistema", "Do sistema"],
                ["nenhum", "Nenhum"],
                ["manual", "Manual"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                role="radio"
                aria-checked={http.proxy === v}
                className={http.proxy === v ? "is-on" : ""}
                onClick={() => save("proxy", v)}
              >
                {label}
              </button>
            ))}
          </div>
          {http.proxy === "manual" && (
            <label className="config__row">
              <span>
                Endereço do proxy
                <small>http://, https:// ou socks5://</small>
              </span>
              <input
                value={proxyUrl}
                placeholder="http://proxy.empresa:3128"
                spellCheck={false}
                onChange={(e) => setProxyUrl(e.target.value)}
                onBlur={() => proxyUrl.trim() !== http.proxyUrl && save("proxy_endereco", proxyUrl.trim())}
                onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              />
            </label>
          )}
          {http.proxy === "manual" && (
            <label className="config__row">
              <span>Não usar proxy para</span>
              <input
                value={noProxy}
                spellCheck={false}
                onChange={(e) => setNoProxy(e.target.value)}
                onBlur={() => {
                  const list = splitList(noProxy);
                  if (list.join(",") !== http.noProxy.join(",")) save("sem_proxy_para", list);
                }}
                onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              />
            </label>
          )}
          <p className="config__note">
            {http.proxy === "sistema"
              ? "Usa o proxy do Windows e as variáveis HTTP_PROXY e HTTPS_PROXY."
              : http.proxy === "nenhum"
                ? "Vai direto, mesmo que o sistema tenha um proxy."
                : "Todas as requisições passam pelo endereço acima, menos as da lista."}
          </p>
        </section>

        <section className="config__card">
          <h3>Histórico e busca</h3>
          <label className="config__row">
            <span>
              Guardar no histórico
              <small>Por coleção, cifrado</small>
            </span>
            <select
              value={http.historyPerCollection}
              onChange={(e) => save("historico_por_colecao", Number(e.target.value))}
            >
              {[...new Set([...HISTORY, http.historyPerCollection])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "Não guardar" : `Últimas ${n}`}
                  </option>
                ))}
            </select>
          </label>
          <Toggle
            label="Indexar respostas para a busca"
            hint="Segredos e campos de senha nunca entram"
            on={http.indexResponses}
            onChange={(v) => save("indexar_respostas", v)}
          />
          <p className="config__note">Segredos dos ambientes ficam no cofre do sistema e nunca aparecem na tela.</p>
        </section>
      </div>
    </>
  );
}

function Toggle({
  label,
  hint,
  on,
  onChange,
}: {
  label: string;
  hint: string;
  on: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="config__row">
      <span>
        {label}
        <small>{hint}</small>
      </span>
      <button
        role="switch"
        aria-checked={on}
        aria-label={label}
        className={`switch${on ? " is-on" : ""}`}
        onClick={() => onChange(!on)}
      >
        <span />
      </button>
    </div>
  );
}
