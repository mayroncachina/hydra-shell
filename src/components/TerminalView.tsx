// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef, useState } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { openUrl } from "@tauri-apps/plugin-opener";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import {
  openSession,
  type ConnectionState,
  type DockerSession,
  type RemoteInfo,
  type SerialOptions,
  type SshTarget,
  type TerminalSession,
} from "../core";
import { splitPrompt } from "../prompt";
import { ICON_FONT, terminalFontStack } from "../theme/terminal";

export interface TerminalAppearance {
  fontFamily: string;
  fontSize: number;
  cursor: string;
  scrollback: number;
  theme: ITheme;
}

export interface TerminalHandle {
  term: Terminal;
  session: TerminalSession;
  renderer: "webgl" | "dom";
}

interface Props {
  shellId: string;
  /** Sessão SSH no lugar do shell local. Lido só ao abrir a aba. */
  ssh?: SshTarget;
  docker?: DockerSession;
  /** Porta serial no lugar do shell local. Lido só ao abrir a aba. */
  serial?: SerialOptions;
  active: boolean;
  appearance: TerminalAppearance;
  /** "dom" desliga o WebGL (para comparar no modo de medição). */
  renderer?: "webgl" | "dom";
  /** Recebe cada pedaço de saída antes de ir para a tela (modo de medição). */
  onOutput?: (bytes: Uint8Array) => void;
  onReady?: (handle: TerminalHandle) => void;
  onSession: (session: TerminalSession | null) => void;
  onTitle: (title: string) => void;
  onExit: (code: number | null) => void;
  onInfo?: (info: RemoteInfo) => void;
  onState?: (state: ConnectionState) => void;
  /** O que for digitado passa por aqui (broadcast) em vez de ir direto para a sessão. */
  onInput?: (data: string) => void;
  /** Um comando foi rodado (Enter numa linha com prompt). */
  onCommand?: (command: string) => void;
  /** O shell voltou ao prompt vazio (o programa que rodava terminou). */
  onPrompt?: () => void;
  /** Sugestão para o que está digitado (comando inteiro), ou null. */
  suggest?: (typed: string) => string | null;
  /** A tecla que aceita a sugestão. */
  isAcceptKey?: (e: KeyboardEvent) => boolean;
}

const isWindows = navigator.userAgent.includes("Windows");

/** Ações do terminal que o App manda para o painel com foco (atalhos de `atalhos.toml`). */
export type TerminalAction = "terminal.copiar" | "terminal.colar" | "terminal.buscar" | "terminal.limpar";
export const TERMINAL_ACTION_EVENT = "hydra:terminal";

/** Manda uma ação para o terminal com foco. */
/** Filtro de colagem (os plugins podem mudar ou barrar o texto). `null` cancela. */
export type PasteFilter = (text: string) => Promise<string | null>;
let pasteFilter: PasteFilter | null = null;
export function setPasteFilter(filter: PasteFilter | null) {
  pasteFilter = filter;
}
async function filterPaste(text: string): Promise<string | null> {
  if (!pasteFilter) return text;
  try {
    return await pasteFilter(text);
  } catch {
    return text;
  }
}

export function sendTerminalAction(action: TerminalAction) {
  window.dispatchEvent(new CustomEvent<TerminalAction>(TERMINAL_ACTION_EVENT, { detail: action }));
}

const CURSOR: Record<string, "block" | "bar" | "underline"> = {
  bloco: "block",
  barra: "bar",
  sublinhado: "underline",
};

const fontStack = terminalFontStack;

export function TerminalView({
  shellId,
  ssh,
  docker,
  serial,
  active,
  appearance,
  renderer = "webgl",
  onOutput,
  onReady,
  onSession,
  onTitle,
  onExit,
  onInfo,
  onState,
  onInput,
  onCommand,
  onPrompt,
  suggest,
  isAcceptKey,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  // Guarda os valores mais recentes sem reabrir a sessão.
  const latest = useRef({
    onSession,
    onTitle,
    onExit,
    onInfo,
    onState,
    onInput,
    onCommand,
    onPrompt,
    suggest,
    isAcceptKey,
    onOutput,
    onReady,
    appearance,
    ssh,
    docker,
    serial,
  });
  latest.current = {
    onSession,
    onTitle,
    onExit,
    onInfo,
    onState,
    onInput,
    onCommand,
    onPrompt,
    suggest,
    isAcceptKey,
    onOutput,
    onReady,
    appearance,
    ssh,
    docker,
    serial,
  };
  const ghostRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const [find, setFind] = useState<{ open: boolean; text: string; index: number; count: number }>({
    open: false,
    text: "",
    index: 0,
    count: 0,
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let session: TerminalSession | null = null;
    const look = latest.current.appearance;

    const term = new Terminal({
      fontFamily: fontStack(look.fontFamily),
      fontSize: look.fontSize,
      cursorStyle: CURSOR[look.cursor] ?? "block",
      scrollback: look.scrollback,
      theme: look.theme,
      cursorBlink: true,
      allowProposedApi: true,
      windowsPty: isWindows ? { backend: "conpty" } : undefined,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    const searchAddon = new SearchAddon();
    term.loadAddon(searchAddon);
    searchRef.current = searchAddon;
    searchAddon.onDidChangeResults(({ resultIndex, resultCount }) =>
      setFind((f) => ({ ...f, index: resultIndex, count: resultCount })),
    );
    // Links: Ctrl+clique abre no navegador (clique simples fica para selecionar texto).
    term.loadAddon(
      new WebLinksAddon((event, uri) => {
        if (event.ctrlKey || event.metaKey) void openUrl(uri).catch(() => {});
      }),
    );
    termRef.current = term;
    fitRef.current = fit;

    const start = async () => {
      // A fonte precisa estar carregada antes de medir as células.
      await document.fonts.load(`${look.fontSize}px "${look.fontFamily}"`).catch(() => {});
      // E a dos ícones: sem ela carregada, o terminal guarda quadradinhos no lugar deles.
      await document.fonts.load(`${look.fontSize}px "${ICON_FONT}"`, "\ue0b0").catch(() => {});
      if (disposed) return;

      term.open(host);
      // Colar pelo menu ou Ctrl+V do sistema também passa pelo filtro.
      host.addEventListener(
        "paste",
        (e) => {
          const text = e.clipboardData?.getData("text/plain");
          if (!text || !pasteFilter) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          void filterPaste(text).then((t) => t && term.paste(t));
        },
        true,
      );
      let used: "webgl" | "dom" = "dom";
      if (renderer === "webgl") {
        try {
          const webgl = new WebglAddon();
          webgl.onContextLoss(() => webgl.dispose());
          term.loadAddon(webgl);
          used = "webgl";
        } catch {
          // Sem WebGL: o xterm.js continua com o renderizador padrão (DOM).
        }
      }
      safeFit(fit);

      // O ConPTY pergunta a posição do cursor logo ao abrir e espera a resposta do xterm.
      // Por isso o teclado é ligado antes da sessão existir: o que chegar antes fica guardado.
      const early: string[] = [];
      const send = (data: string) => {
        const input = latest.current.onInput;
        if (input) input(data);
        else session?.write(data);
      };
      // Sugestão do histórico: o resto do comando aparece apagado depois do cursor.
      let ghost = "";
      const showGhost = (text: string) => {
        ghost = text;
        const el = ghostRef.current;
        if (!el) return;
        if (!text) {
          el.hidden = true;
          return;
        }
        const screen = host.querySelector<HTMLElement>(".xterm-screen");
        if (!screen) return;
        const box = screen.getBoundingClientRect();
        const origin = host.getBoundingClientRect();
        const w = box.width / term.cols;
        const h = box.height / term.rows;
        const buf = term.buffer.active;
        el.textContent = text;
        el.style.fontSize = `${term.options.fontSize}px`;
        el.style.fontFamily = term.options.fontFamily ?? "";
        el.style.left = `${box.left - origin.left + buf.cursorX * w}px`;
        el.style.top = `${box.top - origin.top + buf.cursorY * h}px`;
        el.style.height = `${h}px`;
        el.style.lineHeight = `${h}px`;
        el.style.maxWidth = `${(term.cols - buf.cursorX) * w}px`;
        el.hidden = false;
      };
      const refreshGhost = () => {
        const suggestFn = latest.current.suggest;
        const line = suggestFn ? readInput(term) : null;
        const typed = line && !line.after && !line.predicted ? splitPrompt(line.before)?.command : undefined;
        if (!suggestFn || typed === undefined || typed.trim().length < 2) {
          showGhost("");
          return;
        }
        const found = suggestFn(typed);
        showGhost(found && found.length > typed.length && found.startsWith(typed) ? found.slice(typed.length) : "");
      };
      term.onWriteParsed(refreshGhost);
      // Prompt vazio de volta: avisa (com folga, para não rodar a cada pedaço de saída).
      let promptTimer = 0;
      term.onWriteParsed(() => {
        if (!latest.current.onPrompt) return;
        window.clearTimeout(promptTimer);
        promptTimer = window.setTimeout(() => {
          if (atEmptyPrompt(term)) latest.current.onPrompt?.();
        }, 250);
      });
      term.textarea?.addEventListener("blur", () => showGhost(""));
      term.attachCustomKeyEventHandler((e) => {
        if (e.type === "keydown" && ghost && latest.current.isAcceptKey?.(e)) {
          e.preventDefault();
          const rest = ghost;
          showGhost("");
          send(rest);
          return false;
        }
        return true;
      });

      term.onData((data) => {
        if (data === "\r") {
          const line = latest.current.onCommand ? readInput(term) : null;
          const parsed = line ? splitPrompt(line.before + line.after) : null;
          if (parsed && parsed.command.trim()) latest.current.onCommand?.(parsed.command);
        }
        if (ghost) showGhost("");
        if (session) send(data);
        else early.push(data);
      });

      try {
        const s = await openSession({
          shellId,
          ssh: latest.current.ssh,
          docker: latest.current.docker,
          serial: latest.current.serial,
          onInfo: (info) => latest.current.onInfo?.(info),
          onState: (state) => latest.current.onState?.(state),
          cols: term.cols,
          rows: term.rows,
          onData: (bytes) => {
            latest.current.onOutput?.(bytes);
            term.write(bytes);
          },
          onExit: (code) => {
            const what =
              latest.current.docker?.mode === "logs"
                ? "logs encerrados"
                : latest.current.ssh
                  ? "conexão encerrada"
                  : "processo encerrado";
            term.write(`\r\n\x1b[90m[${what}${code === null ? "" : ` com código ${code}`}]\x1b[0m\r\n`);
            latest.current.onSession(null);
            latest.current.onExit(code);
          },
        });
        if (disposed) {
          s.close();
          return;
        }
        session = s;
        for (const data of early.splice(0)) s.write(data);
        latest.current.onSession(s);
        latest.current.onReady?.({ term, session: s, renderer: used });
      } catch (err) {
        term.write(`\x1b[31mNão foi possível abrir a sessão: ${String(err)}\x1b[0m\r\n`);
        return;
      }

      term.onResize(({ cols, rows }) => session?.resize(cols, rows));
      term.onTitleChange((title) => latest.current.onTitle(title));
      term.focus();
    };
    void start();

    // Ajusta no próximo quadro: ajustar dentro do aviso do ResizeObserver gera outro aviso em laço.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => safeFit(fit));
    });
    observer.observe(host);

    return () => {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      session?.close();
      latest.current.onSession(null);
      term.dispose();
      termRef.current = null;
      searchRef.current = null;
      fitRef.current = null;
    };
  }, [shellId, renderer]);

  // Aparência mudou (config.toml salvo ou zoom da fonte): aplica sem reabrir.
  const { fontFamily, fontSize, cursor, scrollback, theme } = appearance;
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontFamily = fontStack(fontFamily);
    term.options.fontSize = fontSize;
    term.options.cursorStyle = CURSOR[cursor] ?? "block";
    term.options.scrollback = scrollback;
    term.options.theme = theme;
    if (fitRef.current) safeFit(fitRef.current);
  }, [fontFamily, fontSize, cursor, scrollback, theme]);

  // Copiar, colar, buscar e limpar, vindos dos atalhos (só o painel com foco responde).
  useEffect(() => {
    if (!active) return;
    const onAction = (e: Event) => {
      const term = termRef.current;
      if (!term) return;
      switch ((e as CustomEvent<TerminalAction>).detail) {
        case "terminal.copiar": {
          const text = term.getSelection();
          if (text) void writeText(text).catch(() => {});
          break;
        }
        case "terminal.colar":
          void readText()
            .then((text) => (text ? filterPaste(text) : null))
            .then((text) => text && term.paste(text))
            .catch(() => {});
          break;
        case "terminal.buscar": {
          const selected = term.getSelection();
          setFind((f) => ({ ...f, open: true, text: selected && !selected.includes("\n") ? selected : f.text }));
          window.setTimeout(() => findInputRef.current?.select(), 0);
          break;
        }
        case "terminal.limpar":
          term.clear();
          break;
      }
    };
    window.addEventListener(TERMINAL_ACTION_EVENT, onAction);
    return () => window.removeEventListener(TERMINAL_ACTION_EVENT, onAction);
  }, [active]);

  const searchOptions = {
    decorations: {
      matchBackground: "#7a5c12",
      matchOverviewRuler: "#e8a33d",
      activeMatchBackground: "#e5383b",
      activeMatchColorOverviewRuler: "#e5383b",
    },
  };
  const findNext = (text: string, back = false) => {
    const s = searchRef.current;
    if (!s) return;
    if (!text) {
      s.clearDecorations();
      setFind((f) => ({ ...f, index: 0, count: 0 }));
      return;
    }
    if (back) s.findPrevious(text, searchOptions);
    else s.findNext(text, { ...searchOptions, incremental: true });
  };
  const closeFind = () => {
    searchRef.current?.clearDecorations();
    setFind((f) => ({ ...f, open: false }));
    termRef.current?.focus();
  };

  useEffect(() => {
    if (!active) return;
    const fit = fitRef.current;
    if (fit) safeFit(fit);
    termRef.current?.focus();
  }, [active]);

  return (
    <div className="terminal-view" ref={hostRef}>
      <div className="terminal-ghost" ref={ghostRef} hidden aria-hidden />
      {find.open && (
        <div className="terminal-find" role="search" onMouseDown={(e) => e.stopPropagation()}>
          <input
            ref={findInputRef}
            value={find.text}
            placeholder="Buscar no terminal"
            aria-label="Buscar no terminal"
            spellCheck={false}
            autoFocus
            onChange={(e) => {
              const text = e.target.value;
              setFind((f) => ({ ...f, text }));
              findNext(text);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                e.preventDefault();
                closeFind();
              } else if (e.key === "Enter") {
                e.preventDefault();
                findNext(find.text, e.shiftKey);
              }
            }}
          />
          <span className="terminal-find__count">
            {find.text ? (find.count ? `${find.index + 1} de ${find.count}` : "nada") : ""}
          </span>
          <button title="Anterior (Shift+Enter)" onClick={() => findNext(find.text, true)}>
            ↑
          </button>
          <button title="Próximo (Enter)" onClick={() => findNext(find.text)}>
            ↓
          </button>
          <button title="Fechar (Esc)" onClick={closeFind}>
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

/** O fit falha com o elemento escondido (aba inativa); nesse caso não faz nada. */
function safeFit(fit: FitAddon) {
  try {
    const dims = fit.proposeDimensions();
    if (dims && dims.cols > 0 && dims.rows > 0) fit.fit();
  } catch {
    // ignorado
  }
}

/**
 * A linha do cursor (juntando as quebradas), dividida no cursor. `after` fica vazio quando o
 * que vem depois do cursor é só espaço ou texto apagado (a previsão do próprio shell).
 */
/** O cursor está num prompt vazio (o shell espera um comando). */
export function atEmptyPrompt(term: Terminal): boolean {
  const line = readInput(term);
  return !!line && !line.after.trim() && splitPrompt(line.before)?.command === "";
}

function readInput(term: Terminal): { before: string; after: string; predicted: boolean } | null {
  const buf = term.buffer.active;
  if (buf.type !== "normal") return null;
  const y = buf.baseY + buf.cursorY;
  let start = y;
  while (start > 0 && buf.getLine(start)?.isWrapped) start--;
  let text = "";
  for (let i = start; i < y; i++) text += buf.getLine(i)?.translateToString(false) ?? "";
  const line = buf.getLine(y);
  if (!line) return null;
  const before = text + line.translateToString(false, 0, buf.cursorX);
  let after = "";
  let end = y;
  while (buf.getLine(end + 1)?.isWrapped) end++;
  const cell = buf.getNullCell();
  for (let i = y; i <= end; i++) {
    const l = buf.getLine(i);
    if (!l) break;
    for (let x = i === y ? buf.cursorX : 0; x < term.cols; x++) {
      const c = l.getCell(x, cell);
      if (!c) break;
      const ch = c.getChars();
      if (!ch || ch === " ") {
        after += ch || " ";
        continue;
      }
      // Previsão do shell (PSReadLine, zsh-autosuggestions): texto apagado ou cinza.
      if (c.isDim() || (c.isFgPalette() && c.getFgColor() === 8))
        return { before, after: after.trimEnd(), predicted: true };
      after += ch;
    }
  }
  return { before, after: after.trimEnd(), predicted: false };
}
