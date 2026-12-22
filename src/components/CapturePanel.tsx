// SPDX-License-Identifier: GPL-3.0-or-later
// "Salvar em variável": guarda um valor da resposta num ambiente, uma vez ou sempre.
import { useEffect, useState } from "react";
import { GLOBALS, saveCapture, type Capture, type Environment } from "../core/requests";
import { captureText, suggestName } from "../http/response";

interface Props {
  /** Caminho clicado e o valor que estava lá. */
  path: string;
  value: unknown;
  /** Id do envio: o núcleo tira o valor do corpo guardado. */
  sentId: string;
  envs: Environment[];
  /** Ambiente em uso no envio. */
  envName: string | null;
  collection: string;
  /** Pasta e nome da requisição; vazio quando não dá para ligar uma regra (ex.: reenvio do histórico). */
  requestKey: string;
  requestName: string;
  /** Regras que já existem para esta requisição. */
  rules: Capture[];
  onSaved: (message: string) => void;
  onDeleteRule: (rule: Capture) => void;
  onClose: () => void;
}

const SECRET_NAME = /token|secret|segredo|senha|password|passwd|key|chave|auth|cookie|session|sess[aã]o/i;
const IN_USE = "";

export function CapturePanel(props: Props) {
  const existing = props.rules.find((r) => r.path === props.path);
  const [path, setPath] = useState(props.path);
  const [name, setName] = useState(existing?.variable ?? suggestName(props.path));
  const [where, setWhere] = useState(existing?.environment ?? IN_USE);
  const [always, setAlways] = useState(!!existing);
  const [secret, setSecret] = useState(existing?.secret ?? SECRET_NAME.test(props.path));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Outro valor clicado: recomeça com ele.
  useEffect(() => {
    const rule = props.rules.find((r) => r.path === props.path);
    setPath(props.path);
    setName(rule?.variable ?? suggestName(props.path));
    setWhere(rule?.environment ?? IN_USE);
    setAlways(!!rule);
    setSecret(rule?.secret ?? SECRET_NAME.test(props.path));
    setError(null);
  }, [props.path]);

  const variable = name.trim().replace(/^\{\{\s*|\s*\}\}$/g, "");
  const named = props.envs.filter((e) => e.name !== GLOBALS);
  const envLabel = (n: string) => (n === GLOBALS ? "Globais" : n);
  const valueText = path === props.path ? captureText(props.value) : null;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const capture: Capture = {
        collection: props.collection,
        requestId: props.requestKey,
        requestName: props.requestName,
        path: path.trim(),
        variable,
        environment: where === IN_USE ? null : where,
        secret,
      };
      const saved = await saveCapture(props.sentId, capture, always && !!props.requestKey, props.envName);
      props.onSaved(
        `{{${variable}}} guardada em ${envLabel(saved.environment)}${secret ? " (no cofre)" : ""}` +
          (always && props.requestKey ? `; atualiza sempre que "${props.requestName}" rodar` : ""),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="capture" role="dialog" aria-label="Salvar em variável">
      <div className="capture__head">
        <h3>Salvar em variável</h3>
        <button className="req__icon-btn" onClick={props.onClose} aria-label="Fechar" title="Fechar (Esc)">
          ✕
        </button>
      </div>
      <label className="capture__field">
        <span>Caminho na resposta</span>
        <input value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} />
      </label>
      <div className="capture__field">
        <span>Valor de agora</span>
        <code className={`capture__value${secret ? " is-secret" : ""}`}>
          {valueText === null ? "(vem do caminho acima)" : secret ? "•".repeat(12) + " 🔒" : valueText || '""'}
        </code>
      </div>
      <label className="capture__field">
        <span>Nome da variável</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          spellCheck={false}
          placeholder="token"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Enter" && variable && path.trim()) void save();
          }}
        />
        <small>
          Use como {"{{"}
          {variable || "nome"}
          {"}}"}
        </small>
      </label>
      <label className="capture__field">
        <span>Guardar em</span>
        <select value={where} onChange={(e) => setWhere(e.target.value)}>
          <option value={IN_USE}>
            {props.envName
              ? `Ambiente em uso no envio (${props.envName})`
              : "Ambiente em uso no envio (Globais, sem ambiente)"}
          </option>
          {named.map((e) => (
            <option key={e.name} value={e.name}>
              Ambiente {e.name}
              {e.name === props.envName ? " (ativo)" : ""}
            </option>
          ))}
          <option value={GLOBALS}>Globais (valem em todos)</option>
        </select>
      </label>
      <div className="capture__toggle">
        <span>
          Atualizar sempre que "{props.requestName || "esta requisição"}" rodar
          <small>
            {props.requestKey
              ? "O valor novo entra sozinho, sem copiar e colar"
              : "Abra a requisição na coleção para ligar esta opção"}
          </small>
        </span>
        <button
          role="switch"
          aria-checked={always}
          aria-label="Atualizar sempre que a requisição rodar"
          className={`switch${always ? " is-on" : ""}`}
          disabled={!props.requestKey}
          onClick={() => setAlways((v) => !v)}
        >
          <span />
        </button>
      </div>
      <div className="capture__toggle">
        <span>
          É segredo
          <small>Vai para o cofre do sistema e não é indexado pela busca</small>
        </span>
        <button
          role="switch"
          aria-checked={secret}
          aria-label="É segredo"
          className={`switch${secret ? " is-on" : ""}`}
          onClick={() => setSecret((v) => !v)}
        >
          <span />
        </button>
      </div>
      {error && <p className="req__error">{error}</p>}
      <button className="capture__save" disabled={saving || !variable || !path.trim()} onClick={() => void save()}>
        {saving ? "Salvando…" : "Salvar variável"}
      </button>

      {props.rules.length > 0 && (
        <div className="capture__rules">
          <h4>Atualizadas sempre que "{props.requestName}" roda</h4>
          {props.rules.map((r) => (
            <div key={r.variable} className="capture__rule">
              <code>{`{{${r.variable}}}`}</code>
              <span title={r.path}>← {r.path}</span>
              <span className="capture__rule-env">
                {r.environment ? envLabel(r.environment) : "ambiente em uso"}
                {r.secret ? " · cofre" : ""}
              </span>
              <button
                className="req__icon-btn"
                onClick={() => props.onDeleteRule(r)}
                aria-label={`Parar de atualizar ${r.variable}`}
                title="Parar de atualizar (a variável continua no ambiente)"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
