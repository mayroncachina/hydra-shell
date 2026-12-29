// SPDX-License-Identifier: GPL-3.0-or-later
import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
import "@xterm/xterm/css/xterm.css";
import App from "./App";
import { BenchApp } from "./components/BenchApp";
import { getBenchSettings } from "./core/bench";
import "./App.css";
import "./theme/tokens.css";
import "./theme/fonts.css";

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

// Com HYDRA_BENCH_OUT definido, o app abre no modo de medição.
getBenchSettings()
  .catch(() => null)
  .then((bench) => {
    root.render(
      <React.StrictMode>{bench ? <BenchApp settings={bench} /> : <App />}</React.StrictMode>,
    );
  });
