import { useEffect } from "react";
import { addFiles, bend, browse, cueDown, cueUp, loadSelected, padDown, padUp, setCrossfader, setHelp, setTab, sync, togglePlay } from "./dj";
import { getState, setState } from "./store";
import { KEYS } from "./keys";

const code = (key: string) => (/^\d$/.test(key) ? `Digit${key}` : `Key${key}`);

function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return true;
  // A focused slider owns the arrow keys; everything else stays global.
  return /^(Arrow|Page|Home|End)/.test(e.key) && !!el.closest('[role="slider"]');
}

export function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const down = e.type === "keydown";
      if (e.key === "Shift") setState({ shiftKey: down });
      if (e.metaKey || e.ctrlKey || isTyping(e)) return;
      // Symbols match by character, so they work on any layout (on German Macs [ and ] need Option).
      const symbol = { "?": () => setHelp(!getState().help), "[": () => loadSelected(0), "]": () => loadSelected(1) }[e.key];
      if (symbol) {
        if (down && !e.repeat) symbol();
        return;
      }
      if (e.altKey) return;

      for (const [i, keys] of KEYS.entries()) {
        const pad = keys.pads.findIndex((k) => code(k) === e.code);
        if (pad >= 0) {
          e.preventDefault();
          if (!e.repeat) (down ? padDown : padUp)(i, pad);
          return;
        }
        const bendIndex = keys.bend.findIndex((k) => code(k) === e.code);
        if (bendIndex >= 0) {
          e.preventDefault();
          if (!e.repeat) bend(i, down ? (bendIndex ? 1 : -1) : 0);
          return;
        }
        if (e.code === code(keys.cue)) {
          e.preventDefault();
          if (!e.repeat) (down ? cueDown : cueUp)(i);
          return;
        }
        if (!down || e.repeat) continue;
        if (e.code === code(keys.play)) return togglePlay(i);
        if (e.code === code(keys.sync)) return sync(i);
      }
      if (!down) return;

      switch (e.code) {
        case "ArrowLeft":
        case "ArrowRight":
          e.preventDefault();
          setCrossfader(getState().crossfader + (e.code === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 0.5 : 0.1));
          return;
        case "ArrowUp":
        case "ArrowDown":
          e.preventDefault();
          browse(e.code === "ArrowUp" ? -1 : 1);
          return;
        case "KeyF":
          return setTab(getState().tab === "fx" ? "library" : "fx");
        case "Escape":
          setHelp(false);
          return;
      }
    };
    const onBlur = () => setState({ shiftKey: false });
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer?.files.length) void addFiles(Array.from(e.dataTransfer.files));
    };
    const onDragOver = (e: DragEvent) => e.preventDefault();
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragover", onDragOver);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragover", onDragOver);
    };
  }, []);
}
