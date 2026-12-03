/**
 * Undo and redo for each editor tab on its own. Sketch and Setup share one
 * CodeMirror document, so a tab switch replaces the whole text; with one
 * history, undo after a switch would bring the other tab's code back into
 * this one (and Setup could end up in a scene slot). Each switch puts the
 * leaving tab's history aside and gives the incoming tab its own back.
 *
 * Ported from Antonio Moreno's per-tab history
 * (github.com/dxviie/HYDRACTRL/pull/28).
 */
import { history, historyField } from "@codemirror/commands";
import { Compartment, EditorState, Transaction } from "@codemirror/state";

export function createTabHistory() {
  const compartment = new Compartment();
  const kept = new Map();
  let empty = null;

  return {
    /** In place of `history()` in the editor's extensions. */
    extension: [history(), compartment.of([])],
    /**
     * The transactions, to dispatch together, that show `code` for tab `to`
     * with its own history, keeping tab `from`'s for when it comes back.
     */
    switchTab(state, from, to, code) {
      empty ??= EditorState.create({ extensions: history() }).field(historyField);
      kept.set(from, state.field(historyField));
      const incoming = kept.get(to) ?? empty;
      // The new text first, outside any history, then the incoming tab's
      // history, so its undo steps are never mapped through the swap
      const swap = state.update({
        changes: { from: 0, to: state.doc.length, insert: code },
        annotations: Transaction.addToHistory.of(false),
      });
      const restore = swap.state.update({
        effects: compartment.reconfigure(historyField.init(() => incoming)),
      });
      return [swap, restore];
    },
  };
}
