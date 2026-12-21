// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { openSession, type TerminalSession } from "../core";
import { terminalTheme } from "../theme/terminal";

export interface TerminalAppearance {
  fontFamily: string;
  fontSize: number;
  cursor: string;
  scrollback: number;
}

interface Props {
  shellId: string;
  active: boolean;
  appearance: TerminalAppearance;
  onSession: (session: TerminalSession | null) => void;
  onTitle: (title: string) => void;
  onExit: (code: number | null) => void;
}

const isWindows = navigator.userAgent.includes("Windows");

const CURSOR: Record<string, "block" | "bar" | "underline"> = {
  bloco: "block",
  barra: "bar",
  sublinhado: "underline",
};

function fontStack(family: string) {
  return `"${family}", "JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
}

export function TerminalView({ shellId, active, appearance, onSession, onTitle, onExit }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  // Guarda os valores mais recentes sem reabrir a sessão.
  const latest = useRef({ onSession, onTitle, onExit, appearance });
  latest.current = { onSession, onTitle, onExit, appearance };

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
      theme: terminalTheme,
      cursorBlink: true,
      allowProposedApi: true,
      windowsPty: isWindows ? { backend: "conpty" } : undefined,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    termRef.current = term;
    fitRef.current = fit;

    const start = async () => {
      // A fonte precisa estar carregada antes de medir as células.
      await document.fonts.load(`${look.fontSize}px "${look.fontFamily}"`).catch(() => {});
      if (disposed) return;

      term.open(host);
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => webgl.dispose());
        term.loadAddon(webgl);
      } catch {
        // Sem WebGL: o xterm.js continua com o renderizador padrão.
      }
      safeFit(fit);

      try {
        const s = await openSession({
          shellId,
          cols: term.cols,
          rows: term.rows,
          onData: (text) => term.write(text),
          onExit: (code) => {
            term.write(`\r\n\x1b[90m[processo encerrado${code === null ? "" : ` com código ${code}`}]\x1b[0m\r\n`);
            latest.current.onSession(null);
            latest.current.onExit(code);
          },
        });
        if (disposed) {
          s.close();
          return;
        }
        session = s;
        latest.current.onSession(s);
      } catch (err) {
        term.write(`\x1b[31mNão foi possível abrir o shell: ${String(err)}\x1b[0m\r\n`);
        return;
      }

      term.onData((data) => session?.write(data));
      term.onResize(({ cols, rows }) => session?.resize(cols, rows));
      term.onTitleChange((title) => latest.current.onTitle(title));
      term.focus();
    };
    void start();

    const observer = new ResizeObserver(() => safeFit(fit));
    observer.observe(host);

    return () => {
      disposed = true;
      observer.disconnect();
      session?.close();
      latest.current.onSession(null);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [shellId]);

  // Aparência mudou (config.toml salvo ou zoom da fonte): aplica sem reabrir.
  const { fontFamily, fontSize, cursor, scrollback } = appearance;
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontFamily = fontStack(fontFamily);
    term.options.fontSize = fontSize;
    term.options.cursorStyle = CURSOR[cursor] ?? "block";
    term.options.scrollback = scrollback;
    if (fitRef.current) safeFit(fitRef.current);
  }, [fontFamily, fontSize, cursor, scrollback]);

  useEffect(() => {
    if (!active) return;
    const fit = fitRef.current;
    if (fit) safeFit(fit);
    termRef.current?.focus();
  }, [active]);

  return <div className="terminal-view" ref={hostRef} />;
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
