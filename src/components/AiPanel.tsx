// SPDX-License-Identifier: GPL-3.0-or-later
// IA: explicar o último comando da aba ou sugerir um comando. Nada roda sozinho: o comando
// sugerido vai para o terminal sem Enter, e quem aperta Enter é a pessoa.
import { useEffect, useRef, useState } from "react";
import { aiExplain, aiStatus, aiSuggest, type AiStatus, type AiSuggestion } from "../core";
import "./AiPanel.css";

export type AiMode = "explicar" | "sugerir";

interface Props {
  mode: AiMode;
  /** Explicar: o comando e o que ele mostrou. */
  command?: string;
  output?: string;
  /** Shell, sistema e conexão da aba, para a IA usar a sintaxe certa. */
  context: string;
  onPaste: (command: string) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

const PROVIDER_NAME: Record<string, string> = { ollama: "Ollama, no seu computador", claude: "Claude, na nuvem" };

export function AiPanel({ mode, command = "", output = "", context, onPaste, onOpenSettings, onClose }: Props) {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<AiSuggestion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [request, setRequest] = useState("");
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const started = useRef(false);

  useEffect(() => {
    void aiStatus()
      .then(setStatus)
      .catch((e) => setError(String(e)));
  }, []);

  const ready = !!status && status.provider !== "desligada" && (status.provider !== "claude" || status.hasKey);

  // Explicar começa sozinho assim que se sabe que a IA está ligada (foi a pessoa que pediu).
  useEffect(() => {
    if (mode !== "explicar" || !ready || started.current) return;
    started.current = true;
    setBusy(true);
    aiExplain(command, output, context)
      .then(setAnswer)
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  }, [mode, ready, command, output, context]);

  useEffect(() => {
    if (mode === "sugerir" && ready) inputRef.current?.focus();
  }, [mode, ready]);

  const suggest = () => {
    if (!request.trim() || busy) return;
    setBusy(true);
    setError(null);
    setSuggestion(null);
    aiSuggest(request, context)
      .then(setSuggestion)
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  };

  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });

  return (
    <div className="dialog-backdrop dialog-backdrop--top" onMouseDown={onClose}>
      <div
        className="ai"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-title"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="ai__head">
          <h2 id="ai-title">{mode === "explicar" ? "Explicar o último comando" : "Sugerir um comando"}</h2>
          {status && status.provider !== "desligada" && (
            <span className="ai__provider">
              {PROVIDER_NAME[status.provider]} · {status.model}
            </span>
          )}
          <button className="ai__close" aria-label="Fechar" onClick={onClose}>
            ×
          </button>
        </div>

        {status && !ready && (
          <div className="ai__off">
            <p>
              {status.provider === "claude"
                ? "Falta a chave da API da Claude."
                : "A IA está desligada. Você pode usar o Ollama, que roda no seu computador, ou a Claude, na nuvem."}
            </p>
            <button className="dialog__button dialog__button--danger" onClick={onOpenSettings}>
              Abrir Configurações › IA
            </button>
          </div>
        )}

        {ready && mode === "explicar" && (
          <div className="ai__body">
            <pre className="ai__cmd">{command || "(sem comando: a saída da tela)"}</pre>
            {busy && <p className="ai__wait">Pensando…</p>}
            {answer && <Answer text={answer} />}
          </div>
        )}

        {ready && mode === "sugerir" && (
          <div className="ai__body">
            <form
              className="ai__ask"
              onSubmit={(e) => {
                e.preventDefault();
                suggest();
              }}
            >
              <input
                ref={inputRef}
                value={request}
                spellCheck={false}
                placeholder="O que você quer fazer? Ex.: achar os 10 maiores arquivos desta pasta"
                onChange={(e) => setRequest(e.target.value)}
              />
              <button className="dialog__button dialog__button--danger" disabled={busy || !request.trim()}>
                {busy ? "Pensando…" : "Sugerir"}
              </button>
            </form>
            {suggestion && (
              <>
                {suggestion.command && <pre className="ai__cmd ai__cmd--big">{suggestion.command}</pre>}
                {suggestion.explanation && <Answer text={suggestion.explanation} />}
              </>
            )}
          </div>
        )}

        {error && <p className="form-error ai__error">{error}</p>}

        <div className="dialog__footer">
          <span className="dialog__hint">
            {mode === "sugerir" ? "O comando vai para o terminal sem Enter: confira antes de rodar." : ""}
          </span>
          {mode === "explicar" && answer && (
            <button className="dialog__button" onClick={() => copy(answer)}>
              {copied ? "Copiado" : "Copiar resposta"}
            </button>
          )}
          {mode === "sugerir" && suggestion?.command && (
            <>
              <button className="dialog__button" onClick={() => copy(suggestion.command)}>
                {copied ? "Copiado" : "Copiar"}
              </button>
              <button className="dialog__button dialog__button--danger" onClick={() => onPaste(suggestion.command)}>
                Colar no terminal
              </button>
            </>
          )}
          {!(mode === "sugerir" && suggestion?.command) && (
            <button className="dialog__button" onClick={onClose}>
              Fechar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Texto da IA: parágrafos e blocos ``` de código. */
function Answer({ text }: { text: string }) {
  const parts = text.split(/```[^\n]*\n?/);
  return (
    <div className="ai__answer">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <pre key={i} className="ai__cmd">
            {part.trim()}
          </pre>
        ) : (
          part
            .split(/\n{2,}/)
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p, j) => <p key={`${i}-${j}`}>{p}</p>)
        ),
      )}
    </div>
  );
}
