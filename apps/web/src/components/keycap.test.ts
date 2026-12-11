import { expect, test } from "bun:test";
import { chordKeys, shortcutTitle } from "./keycap";

// Live Linear 2026-12-11: the "Copy issue URL" tooltip draws ⌘ ⇧ , (its spoken name is "Command Shift ,"), and its
// keyboard-shortcuts panel lists ⌘ ⌥ O, ⌘ ⌥ X, ⌥ ⇧ Q and ⌘ ⇧ . the same way: Ctrl, ⌘, ⌥, ⇧, then the key.
test("a shortcut's caps keep Linear's order: ⌘ before ⌥ before ⇧ before the key", () => {
  expect(chordKeys("Mod+Shift+,", true)).toEqual(["⌘", "⇧", ","]);
  expect(shortcutTitle("Copy issue URL", "Mod+Shift+,", undefined, true)).toBe("Copy issue URL (⌘ ⇧ ,)");
  expect(shortcutTitle("Copy git branch name", "Mod+Shift+.", undefined, true)).toBe("Copy git branch name (⌘ ⇧ .)");
  expect(shortcutTitle("Log out", "Alt+Shift+Q", undefined, true)).toBe("Log out (⌥ ⇧ Q)");
  // A sequence keeps "then", and an alternate follows "/".
  expect(shortcutTitle("Branch", "Mod+Alt+C", "Mod+Shift+.", true)).toBe("Branch (⌘ ⌥ C / ⌘ ⇧ .)");
  expect(shortcutTitle("Go to inbox", ["G", "I"], undefined, true)).toBe("Go to inbox (G then I)");
  // Off a Mac, Mod is Ctrl and stays first.
  expect(shortcutTitle("Search", "Mod+K", undefined, false)).toBe("Search (Ctrl K)");
});
