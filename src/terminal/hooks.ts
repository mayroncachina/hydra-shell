// SPDX-License-Identifier: GPL-3.0-or-later
// Quem quiser observar a saída das sessões (plugins com a permissão).

type Listener = (session: string, text: string) => void;
const listeners = new Set<Listener>();

export const onOutput = (f: Listener) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

export function emitOutput(session: string, text: () => string) {
  if (listeners.size === 0) return;
  const decoded = text();
  listeners.forEach((f) => f(session, decoded));
}
