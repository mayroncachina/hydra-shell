// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "react";
import { core } from "./core";
import { Rail, StatusBar, TabBar, TitleBar } from "./components/Chrome";
import { Dialogs } from "./components/Dialogs";
import { Terminals } from "./components/Panes";
import { Sidebar } from "./components/Sidebar";
import { useShortcuts } from "./components/useShortcuts";
import { Containers } from "./screens/Containers";
import { History, Recordings, Snippets } from "./screens/Library";
import { Kubernetes, Sftp, Tunnels } from "./screens/Remote";
import { Requests } from "./screens/Requests";
import { Search } from "./screens/Search";
import { Settings } from "./screens/Settings";
import { useApp, type View } from "./store/app";
import { applyOptions, reconnectLost } from "./terminal/engine";
import { reloadPlugins } from "./terminal/plugins";

const SCREENS: Record<Exclude<View, "terminal">, () => React.ReactNode> = {
  containers: Containers, kubernetes: Kubernetes, tunnels: Tunnels, sftp: Sftp, requests: Requests, search: Search,
  snippets: Snippets, history: History, recordings: Recordings, settings: Settings,
};

export function App() {
  const view = useApp((s) => s.view);
  const sidebar = useApp((s) => s.sidebar);
  const theme = useApp((s) => s.config?.aparencia.tema ?? "hydra-escuro");
  const toast = useApp((s) => s.toast);
  const [info, setInfo] = useState({ version: "", platform: "" });
  useShortcuts();

  useEffect(() => {
    const app = useApp.getState();
    void app.load().then(async () => {
      await reloadPlugins().catch(() => {});
      const { config, profiles, tabs } = useApp.getState();
      const profile = config?.terminal.perfil_padrao || profiles[0]?.id;
      if (!tabs.length && profile) app.openTab({ kind: "local", profile });
      if (!localStorage.getItem("welcomed")) app.show({ type: "welcome" });
    });
    core.appInfo().then(setInfo).catch(() => {});
    const exit = core.onSessionExit((id, code) => {
      const session = useApp.getState().sessions[id];
      // sem código de saída num SSH quer dizer que a ligação caiu
      if (session?.target.kind === "ssh" && session.status === "ready" && code === null) void reconnectLost(id);
      else useApp.getState().patchSession(id, { status: "exited", running: false });
    });
    const changed = core.onConfigChanged(() => void useApp.getState().load().then(() => applyOptions()));
    return () => {
      void exit.then((stop) => stop());
      void changed.then((stop) => stop());
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const Screen = view === "terminal" ? null : SCREENS[view];
  return (
    <div className="app">
      <TitleBar mac={info.platform === "macos"} />
      <TabBar />
      <div className="main">
        <Rail />
        {sidebar && view === "terminal" && <Sidebar />}
        <main>
          <div className="terminals" hidden={view !== "terminal"}><Terminals /></div>
          {Screen && <Screen />}
        </main>
      </div>
      <StatusBar version={info.version} />
      <Dialogs />
      <div className="toast" role="status" aria-live="polite">{toast}</div>
    </div>
  );
}
