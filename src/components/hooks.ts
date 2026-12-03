import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import { addFiles, loadTrack } from "../dj";

export function useFrame(callback: () => void) {
  const ref = useRef(callback);
  useLayoutEffect(() => {
    ref.current = callback;
  });
  useEffect(() => {
    let id = 0;
    const loop = () => {
      ref.current();
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, []);
}

/** Drop target shared by displays and decks: audio files or a dragged library row. */
export function useDeckDrop(i: number) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: async (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const id = e.dataTransfer.getData("application/x-dj-track");
        if (id) return loadTrack(i, id);
        const [first] = await addFiles(Array.from(e.dataTransfer.files));
        if (first) loadTrack(i, first.id);
      },
    },
  };
}
