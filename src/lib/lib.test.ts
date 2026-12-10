// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { diff, pretty } from "./diff";
import { comboOf, controlByte, expand, lookup } from "./keys";
import { leaf, mapPane, remove, resize, sessionsOf, split, withRatio } from "./panes";
import { atPath, decodeBase64, fill, tabTitle, variablesOf } from "./text";

const key = (key: string, code: string, mods = "") => ({
  key, code, ctrlKey: mods.includes("c"), altKey: mods.includes("a"), shiftKey: mods.includes("s"), metaKey: mods.includes("m"),
});

describe("atalhos", () => {
  it("gera o mesmo formato do núcleo", () => {
    expect(comboOf(key("T", "KeyT", "cs"))).toBe("Ctrl+Shift+T");
    expect(comboOf(key("+", "Equal", "as"))).toBe("Alt+Shift+=");
    expect(comboOf(key("!", "Digit1", "c"))).toBe("Ctrl+1");
    expect(comboOf(key("ArrowUp", "ArrowUp", "a"))).toBe("Alt+Cima");
    expect(comboOf(key("Control", "ControlLeft", "c"))).toBe("");
  });
  it("expande faixas", () => {
    expect(expand("Ctrl+1…9")).toHaveLength(9);
    expect(expand("Alt+Setas")).toContain("Alt+Esquerda");
    expect(lookup({ "a": ["Ctrl+K"], "b": ["Ctrl+K"] }).get("Ctrl+K")).toEqual(["a", "b"]);
    expect(controlByte("Ctrl+W")).toBe("\x17");
    expect(controlByte("Ctrl+Shift+W")).toBeNull();
  });
});

describe("painéis", () => {
  it("divide, redimensiona e remove", () => {
    let tree = split(leaf("a"), "a", "row", "b");
    tree = split(tree, "b", "column", "c");
    expect(sessionsOf(tree)).toEqual(["a", "b", "c"]);
    const wider = resize(tree, "c", "row", 0.1);
    expect(wider.type === "split" && wider.ratio).toBeCloseTo(0.6);
    expect(remove(remove(tree, "b")!, "c")).toEqual(leaf("a"));
    expect(remove(leaf("a"), "a")).toBeNull();
    const moved = withRatio(tree, tree, 0.95);
    expect(moved.type === "split" && moved.ratio).toBe(0.9);
    expect(sessionsOf(mapPane(tree, (s) => s.toUpperCase()))).toEqual(["A", "B", "C"]);
  });
});

describe("texto", () => {
  it("variáveis, títulos e caminhos", () => {
    expect(variablesOf("ssh {{ host }} {{host}} {{porta}}")).toEqual(["host", "porta"]);
    expect(fill("a {{x}} {{y}}", { x: "1" })).toBe("a 1 {{y}}");
    expect(tabTitle("{usuario}@{host}", { usuario: "u", host: "h" })).toBe("u@h");
    expect(atPath({ a: [{ b: 2 }] }, "a.0.b")).toBe(2);
    expect(decodeBase64("YcOnw6Nv")).toBe("ação");
  });
});

describe("diferença", () => {
  it("marca o que entrou e o que saiu", () => {
    expect(diff("a\nb\nc", "a\nc\nd").map((l) => `${l.type}:${l.text}`)).toEqual([
      "same:a", "removed:b", "same:c", "added:d",
    ]);
    expect(pretty('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(pretty("<html>")).toBe("<html>");
  });
});
