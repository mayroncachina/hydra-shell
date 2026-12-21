// SPDX-License-Identifier: GPL-3.0-or-later
import { TitleBar } from "./components/TitleBar";
import "./App.css";

export default function App() {
  return (
    <div className="app">
      <TitleBar />
      <main className="app__body">
        <p>&gt; o terminal entra aqui no próximo passo</p>
      </main>
    </div>
  );
}
