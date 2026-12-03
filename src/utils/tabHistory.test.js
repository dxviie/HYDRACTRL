import { describe, expect, test } from "bun:test";
import { redo, undo, undoDepth } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";

import { createTabHistory } from "./tabHistory.js";

// A stand-in view: enough for CodeMirror's undo and redo commands
function createEditor(doc) {
  const tabs = createTabHistory();
  const view = {
    state: EditorState.create({ doc, extensions: tabs.extension }),
    // Called unbound by CodeMirror's commands
    dispatch: (...transactions) => {
      for (const tr of transactions.flat()) {
        view.state = tr.state ? tr.state : view.state.update(tr).state;
      }
    },
  };
  const type = (text) =>
    view.dispatch(view.state.update({ changes: { from: view.state.doc.length, insert: text } }));
  const show = (from, to, code) => view.dispatch(tabs.switchTab(view.state, from, to, code));
  return { view, type, show, code: () => view.state.doc.toString() };
}

describe("undo in each tab", () => {
  test("undo in Setup never brings the sketch back", () => {
    const editor = createEditor("osc()");
    editor.type(".out()");
    editor.show("main", "setup", "// setup");
    expect(undo(editor.view)).toBe(false);
    expect(editor.code()).toBe("// setup");
  });

  test("each tab keeps its own undo and redo across switches", () => {
    const editor = createEditor("osc()");
    editor.type(".out()");
    editor.show("main", "setup", "a.setBins(4)");
    editor.type("\nspeed = 2");
    editor.show("setup", "main", "osc().out()");
    expect(undoDepth(editor.view.state)).toBe(1);
    undo(editor.view);
    expect(editor.code()).toBe("osc()");
    redo(editor.view);
    expect(editor.code()).toBe("osc().out()");
    editor.show("main", "setup", "a.setBins(4)\nspeed = 2");
    undo(editor.view);
    expect(editor.code()).toBe("a.setBins(4)");
  });
});
