// SPDX-License-Identifier: GPL-3.0-or-later
// Exemplo de "rede": só consegue chamar o endereço listado no plugin.json.
const URL_STATUS = "https://www.githubstatus.com/api/v2/status.json";
const ICONE = { none: "● GitHub", minor: "◐ GitHub", major: "◉ GitHub", critical: "✖ GitHub" };

async function atualizar() {
  try {
    const r = await hydra.fetch(URL_STATUS);
    const nivel = r.json().status.indicator;
    hydra.status.set(ICONE[nivel] ?? "? GitHub", "atualizar");
  } catch (err) {
    hydra.status.set("? GitHub", "atualizar");
    hydra.log("falhou: " + err.message);
  }
}

hydra.commands.register("atualizar", "Atualizar o status do GitHub", atualizar);
atualizar();
setInterval(atualizar, 5 * 60 * 1000);
