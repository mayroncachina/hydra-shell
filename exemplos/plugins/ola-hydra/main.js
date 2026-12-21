// SPDX-License-Identifier: GPL-3.0-or-later
// Plugin de exemplo. Roda isolado: o único contato com o Hydra é o objeto `hydra`.

hydra.commands.register("ola", "Dizer olá", () => {
  hydra.notify("Olá! Este aviso veio de um plugin.");
});

hydra.commands.register("data", "Escrever a data no terminal", () => {
  hydra.terminal.write(new Date().toLocaleString("pt-BR"));
});

// Confere o isolamento: nada disso deve funcionar dentro do plugin.
hydra.commands.register("isolamento", "Testar o isolamento", async () => {
  const checks = [];
  const tryIt = async (name, fn) => {
    try {
      await fn();
      checks.push(`${name}: ABERTO`);
    } catch {
      checks.push(`${name}: bloqueado`);
    }
  };
  await tryIt("rede", () => fetch("https://example.com"));
  await tryIt("armazenamento", () => localStorage.getItem("x"));
  await tryIt("janela do Hydra", () => parent.document.title);
  await tryIt("núcleo do Hydra", () =>
    Promise.race([
      window.__TAURI_INTERNALS__.invoke("plugins_list"),
      new Promise((_, reject) => setTimeout(() => reject(new Error("sem resposta")), 2000)),
    ]),
  );
  hydra.notify(checks.join(" · "));
});

// Avisa quando um comando perigoso roda.
hydra.on("comando", ({ comando }) => {
  if (/\brm\s+-rf\s+\/(\s|$)|\bmkfs\b|\bdd\s+if=/.test(comando)) {
    hydra.notify(`Cuidado: "${comando}" pode apagar dados.`);
  }
});
