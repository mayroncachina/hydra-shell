// SPDX-License-Identifier: GPL-3.0-or-later
// Configurações › Sincronização, como em docs/telas/ConfigSync.webp.
// A frase de recuperação só entra (vai para o cofre); a tela nunca a recebe de volta.
import { useEffect, useState } from "react";
import {
  syncDisable,
  syncEnable,
  syncExport,
  syncImport,
  syncNow,
  syncRemoveDevice,
  syncSetItem,
  syncStatus,
  syncCloudFolders,
  type CloudFolder,
  type SyncItem,
  type SyncMode,
  type SyncOutcome,
  type SyncStatus,
} from "../core";
import "./SyncSection.css";

const ITEMS: { id: SyncItem; label: string; hint?: string }[] = [
  { id: "conexoes", label: "Conexões SSH e grupos", hint: "Hosts, usuários, portas e ícones" },
  { id: "config", label: "Configurações e temas" },
  { id: "atalhos", label: "Atalhos de teclado e macros" },
  { id: "snippets", label: "Snippets", hint: "Comandos guardados; os valores das variáveis não vão" },
];

const ITEM_NAMES: Record<SyncItem, string> = {
  conexoes: "conexões",
  config: "configurações",
  atalhos: "atalhos",
  snippets: "snippets",
  segredos: "senhas e chaves",
};

const MODES: { id: SyncMode; label: string; hint: string }[] = [
  { id: "pasta", label: "Pasta na nuvem", hint: "Google Drive, OneDrive, Dropbox ou iCloud: vira um backup online" },
  { id: "git", label: "Repositório git privado", hint: "O Hydra Shell puxa e envia com o seu git" },
  { id: "arquivo", label: "Arquivo exportado", hint: "Um .hydra cifrado para levar manualmente" },
];

export function SyncSection() {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [mode, setMode] = useState<SyncMode>("pasta");
  const [target, setTarget] = useState("");
  const [phrase, setPhrase] = useState("");
  const [importPath, setImportPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [clouds, setClouds] = useState<CloudFolder[]>([]);
  useEffect(() => {
    syncCloudFolders()
      .then(setClouds)
      .catch(() => {});
  }, []);

  const apply = (s: SyncStatus) => {
    setStatus(s);
    setPhrase("");
    if (s.outcome) setMessage({ ok: true, text: describe(s.outcome) });
  };

  useEffect(() => {
    void syncStatus().then((s) => {
      setStatus(s);
      setMode(s.mode);
      setTarget(s.mode === "git" ? s.gitUrl : s.folder);
    });
  }, []);

  const run = (task: () => Promise<SyncStatus | string>, done?: (r: string) => string) => {
    setBusy(true);
    setMessage(null);
    task()
      .then((r) => {
        if (typeof r === "string") {
          setPhrase("");
          setMessage({ ok: true, text: done ? done(r) : r });
        } else {
          apply(r);
          if (r.lastError && r.enabled) setMessage({ ok: false, text: r.lastError });
        }
      })
      .catch((e) => setMessage({ ok: false, text: String(e) }))
      .finally(() => setBusy(false));
  };

  const pickMode = (m: SyncMode) => {
    setMode(m);
    setMessage(null);
    if (status) setTarget(m === "git" ? status.gitUrl : m === "pasta" ? status.folder : "");
  };

  const on = !!status?.enabled;
  const needsPhrase = !status?.hasPhrase;

  return (
    <>
      <div className="config__head">
        <div>
          <h1>Sincronização e backup</h1>
          <p>Guarde conexões, configurações e atalhos na nuvem (Google Drive, OneDrive, Dropbox) e leve para outros computadores.</p>
        </div>
      </div>

      <section className={`config__card sync__status${on ? " is-on" : ""}`}>
        <span className="sync__badge" aria-hidden>
          {on ? "✓" : "○"}
        </span>
        <span className="sync__status-text">
          <strong>{on ? "Sincronização ligada" : "Sincronização desligada"}</strong>
          <small>
            {on
              ? `${status?.lastSync ? `Última vez ${ago(status.lastSync)}` : "Ainda não sincronizou"} · cifrado de ponta a ponta com sua frase de recuperação`
              : "Nada sai deste computador até você escolher onde guardar e uma frase de recuperação."}
          </small>
        </span>
        {on && (
          <span className="config__inline">
            <button className="row-btn" disabled={busy} onClick={() => run(syncNow)}>
              {busy ? "Sincronizando…" : "Sincronizar agora"}
            </button>
            <button className="row-btn" disabled={busy} onClick={() => run(() => syncDisable(false))}>
              Desligar
            </button>
          </span>
        )}
      </section>

      {message && <p className={message.ok ? "config__hint" : "req__error"}>{message.text}</p>}
      {!message && on && status?.lastError && <p className="req__error">{status.lastError}</p>}

      <div className="config__cols">
        <section className="config__card">
          <h3>O que sincronizar</h3>
          {ITEMS.map((item) => {
            const checked = status?.items[item.id] ?? true;
            return (
              <div key={item.id} className="config__row">
                <span>
                  {item.label}
                  {item.hint && <small>{item.hint}</small>}
                </span>
                <button
                  role="switch"
                  aria-checked={checked}
                  aria-label={item.label}
                  className={`switch${checked ? " is-on" : ""}`}
                  onClick={() => run(() => syncSetItem(item.id, !checked))}
                >
                  <span />
                </button>
              </div>
            );
          })}
          {(() => {
            const checked = status?.items.segredos ?? false;
            return (
              <div className="config__row">
                <span>
                  Senhas e chaves SSH
                  <small>
                    Vão cifradas com a sua frase de recuperação: sem ela, ninguém abre o backup. Chaves que já
                    existem num computador não são sobrescritas.
                  </small>
                </span>
                <button
                  role="switch"
                  aria-checked={checked}
                  aria-label="Senhas e chaves SSH"
                  className={`switch${checked ? " is-on" : ""}`}
                  onClick={() => run(() => syncSetItem("segredos", !checked))}
                >
                  <span />
                </button>
              </div>
            );
          })()}
          <div className="config__row">
            <span>
              Histórico de comandos
              <small>Não vai: pode conter dados sensíveis</small>
            </span>
            <button role="switch" aria-checked={false} aria-label="Histórico de comandos" className="switch" disabled>
              <span />
            </button>
          </div>
        </section>

        <section className="config__card">
          <h3>Onde guardar</h3>
          <div className="sync__modes" role="radiogroup" aria-label="Onde guardar">
            {MODES.map((m) => (
              <button
                key={m.id}
                role="radio"
                aria-checked={mode === m.id}
                className={`sync__mode${mode === m.id ? " is-active" : ""}`}
                onClick={() => pickMode(m.id)}
              >
                <span className="sync__dot" aria-hidden />
                <span>
                  {m.label}
                  <small>
                    {on && status?.mode === m.id ? (m.id === "git" ? status.gitUrl : status.folder) : m.hint}
                  </small>
                </span>
              </button>
            ))}
          </div>

          {mode !== "arquivo" && (
            <>
              <label className="sync__field">
                <span>{mode === "pasta" ? "Pasta" : "Endereço do repositório"}</span>
                <input
                  value={target}
                  spellCheck={false}
                  placeholder={
                    mode === "pasta" ? "C:\\Users\\voce\\OneDrive\\Hydra" : "git@github.com:voce/hydra-config.git"
                  }
                  onChange={(e) => setTarget(e.target.value)}
                />
              </label>
              {mode === "pasta" && (
                <div className="sync__clouds">
                  {clouds.length > 0 ? (
                    <>
                      <span>Achei no computador:</span>
                      {clouds.map((c) => (
                        <button
                          key={c.path}
                          type="button"
                          className={`sync__cloud${target === c.path ? " is-on" : ""}`}
                          title={c.path}
                          onClick={() => setTarget(c.path)}
                        >
                          {c.service}
                        </button>
                      ))}
                    </>
                  ) : (
                    <span>
                      Para usar o Google Drive, instale o Google Drive para computador e escolha uma pasta dentro de
                      "Meu Drive".
                    </span>
                  )}
                </div>
              )}
              <PhraseField value={phrase} onChange={setPhrase} hasPhrase={!needsPhrase} />
              <button
                className="row-btn sync__go"
                disabled={busy || !target.trim() || (needsPhrase && !phrase)}
                onClick={() => run(() => syncEnable(mode, target, phrase))}
              >
                {on && status?.mode === mode ? "Salvar e sincronizar" : "Ligar a sincronização"}
              </button>
            </>
          )}

          {mode === "arquivo" && (
            <>
              <PhraseField value={phrase} onChange={setPhrase} hasPhrase={!needsPhrase} />
              <button
                className="row-btn sync__go"
                disabled={busy || (needsPhrase && !phrase)}
                onClick={() =>
                  run(
                    () => syncExport(phrase),
                    (p) => `Exportado para ${p}`,
                  )
                }
              >
                Exportar para Downloads
              </button>
              <label className="sync__field">
                <span>Importar um .hydra</span>
                <input
                  value={importPath}
                  spellCheck={false}
                  placeholder="Caminho do arquivo (arraste do Explorer ou cole)"
                  onChange={(e) => setImportPath(e.target.value)}
                />
              </label>
              <button
                className="row-btn sync__go"
                disabled={busy || !importPath.trim() || (needsPhrase && !phrase)}
                onClick={() => run(() => syncImport(importPath, phrase))}
              >
                Importar
              </button>
            </>
          )}

          <p className="config__hint">
            Em caso de conflito, a mudança mais recente vence e a outra fica guardada no histórico (pasta de
            configuração › sincronizacao › historico).
          </p>
        </section>
      </div>

      {status && status.devices.length > 0 && (
        <section className="config__card">
          <h3>Dispositivos ({status.devices.length})</h3>
          {status.devices.map((d) => {
            const me = d.id === status.deviceId;
            const old = Date.now() - d.lastSync > 3 * 86_400_000;
            return (
              <div key={d.id} className="config__row">
                <span>
                  {d.name}
                  <small>
                    {d.os} · Hydra Shell {d.app}
                  </small>
                </span>
                <span className="config__inline">
                  <span className={`sync__seen${me ? " is-me" : old ? " is-old" : ""}`}>
                    ● {me ? "este computador" : old ? ago(d.lastSync) : "sincronizado"}
                  </span>
                  {!me && status.mode !== "arquivo" && (
                    <button className="row-btn" disabled={busy} onClick={() => run(() => syncRemoveDevice(d.id))}>
                      Remover
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </section>
      )}

      {on && (
        <p className="config__hint">
          Para usar outra frase neste computador,{" "}
          <button className="link-btn" disabled={busy} onClick={() => run(() => syncDisable(true))}>
            desligue e esqueça a frase
          </button>
          .
        </p>
      )}
    </>
  );
}

function PhraseField({
  value,
  onChange,
  hasPhrase,
}: {
  value: string;
  onChange: (v: string) => void;
  hasPhrase: boolean;
}) {
  return (
    <label className="sync__field">
      <span>
        Frase de recuperação
        <small>
          {hasPhrase
            ? "Já guardada no cofre deste computador; deixe vazio para usar a mesma"
            : "Pelo menos 10 caracteres. Use a mesma em todos os computadores; sem ela, ninguém abre os dados, nem nós"}
        </small>
      </span>
      <input
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        value={value}
        placeholder={hasPhrase ? "•••••••• (guardada)" : "uma frase longa que só você sabe"}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function describe(o: SyncOutcome): string {
  const list = (items: SyncItem[]) => items.map((i) => ITEM_NAMES[i]).join(", ");
  const parts = [];
  if (o.received.length) parts.push(`Recebido: ${list(o.received)}.`);
  if (o.sent.length) parts.push(`Enviado: ${list(o.sent)}.`);
  if (o.conflicts.length) parts.push(`Conflito em ${list(o.conflicts)}: valeu a mudança mais recente.`);
  return parts.length ? parts.join(" ") : "Tudo igual nos dois lados.";
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "agora há pouco";
  const m = Math.round(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "há 1 dia" : `há ${d} dias`;
}
