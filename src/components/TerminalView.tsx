// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { openSession, type TerminalSession } from "../core";
import { terminalFont, terminalTheme } from "../theme/terminal";

interface Props {
  shellId: string;
  active: boolean;
  onTitle: (title: string) => void;
  onExit: (code: number | null) => void;
}

const isWindows = navigator.userAgent.includes("Windows");

export function TerminalView({ shellId, active, onTitle, onExit }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  // Guarda os callbacks mais recentes sem reabrir a sessão.
  const callbacks = useRef({ onTitle, onExit });
  callbacks.current = { onTitle, onExit };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let session: TerminalSession | null = null;

    const term = new Terminal({
      fontFamily: terminalFont.family,
      fontSize: terminalFont.size,
      theme: terminalTheme,
      cursorBlink: true,
      scrollback: 10000,
      allowProposedApi: true,
      windowsPty: isWindows ? { backend: "conpty" } : undefined,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    termRef.current = term;
    fitRef.current = fit;

    const start = async () => {
      // A fonte precisa estar carregada antes de medir as células.
      await document.fonts.load(`${terminalFont.size}px "JetBrains Mono"`).catch(() => {});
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
            callbacks.current.onExit(code);
          },
        });
        if (disposed) {
          s.close();
          return;
        }
        session = s;
      } catch (err) {
        term.write(`\x1b[31mNão foi possível abrir o shell: ${String(err)}\x1b[0m\r\n`);
        return;
      }

      term.onData((data) => session?.write(data));
      term.onResize(({ cols, rows }) => session?.resize(cols, rows));
      term.onTitleChange((title) => callbacks.current.onTitle(title));
      term.focus();
    };
    void start();

    const observer = new ResizeObserver(() => safeFit(fit));
    observer.observe(host);

    return () => {
      disposed = true;
      observer.disconnect();
      session?.close();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [shellId]);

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
