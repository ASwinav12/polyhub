import assert from "node:assert/strict";
import test from "node:test";
import { copyTextToClipboard } from "./clipboard";

function setGlobal(name: string, value: unknown) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

function documentMock(execResult: boolean | (() => boolean)) {
  const state = { appended: false, removed: false, focused: false, selected: false, restoredFocus: false };
  const textarea = {
    value: "",
    style: {} as Record<string, string>,
    setAttribute() {},
    focus() {
      state.focused = true;
    },
    select() {
      state.selected = true;
    },
    setSelectionRange() {},
    remove() {
      state.removed = true;
    },
  };
  const activeElement = {
    focus() {
      state.restoredFocus = true;
    },
  };
  const document = {
    activeElement,
    createElement: () => textarea,
    body: {
      appendChild() {
        state.appended = true;
      },
    },
    execCommand(command: string) {
      assert.equal(command, "copy");
      return typeof execResult === "function" ? execResult() : execResult;
    },
  };
  return { document: document as unknown as Document, state, textarea };
}

test("copyTextToClipboard uses the async Clipboard API when it succeeds", async () => {
  let written = "";
  setGlobal("navigator", {
    clipboard: {
      async writeText(value: string) {
        written = value;
      },
    },
  });
  const { document, state } = documentMock(false);
  setGlobal("document", document);

  assert.equal(await copyTextToClipboard("https://polyhub.example"), "copied");
  assert.equal(written, "https://polyhub.example");
  assert.equal(state.appended, false);
});

test("copyTextToClipboard falls back when Clipboard API access is rejected", async () => {
  setGlobal("navigator", {
    clipboard: {
      async writeText() {
        throw new DOMException("Clipboard permission denied", "NotAllowedError");
      },
    },
  });
  const { document, state, textarea } = documentMock(true);
  setGlobal("document", document);

  assert.equal(await copyTextToClipboard("https://polyhub.example"), "fallback");
  assert.equal(textarea.value, "https://polyhub.example");
  assert.equal(state.appended, true);
  assert.equal(state.focused, true);
  assert.equal(state.selected, true);
  assert.equal(state.removed, true);
  assert.equal(state.restoredFocus, true);
});

test("copyTextToClipboard reports unavailable when both copy paths fail", async () => {
  setGlobal("navigator", {});
  const { document, state } = documentMock(() => {
    throw new Error("copy command blocked");
  });
  setGlobal("document", document);

  assert.equal(await copyTextToClipboard("https://polyhub.example"), "unavailable");
  assert.equal(state.removed, true);
  assert.equal(state.restoredFocus, true);
});

test("copyTextToClipboard is safe outside a browser", async () => {
  setGlobal("navigator", undefined);
  setGlobal("document", undefined);

  assert.equal(await copyTextToClipboard("https://polyhub.example"), "unavailable");
});
