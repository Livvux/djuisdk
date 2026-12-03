import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { clamp } from "../audio/math";

type RangeProps = {
  label: string;
  value: number;
  min?: number;
  max?: number;
  /** double-click and Home reset to this */
  reset?: number;
  onChange: (value: number) => void;
};

function arrowStep(e: KeyboardEvent, value: number, min: number, max: number, reset: number) {
  const step = (max - min) / (e.shiftKey ? 10 : 50);
  const next: Record<string, number> = {
    ArrowUp: value + step,
    ArrowRight: value + step,
    ArrowDown: value - step,
    ArrowLeft: value - step,
    PageUp: value + step * 5,
    PageDown: value - step * 5,
    Home: reset,
    End: max,
  };
  if (!(e.key in next)) return null;
  e.preventDefault();
  e.stopPropagation();
  return clamp(next[e.key], min, max);
}

export function Knob({
  label,
  value,
  min = -1,
  max = 1,
  reset = (min + max) / 2,
  onChange,
  size,
  scale = "ticks",
  ends,
  title,
}: RangeProps & { size?: "sm" | "lg"; scale?: "ticks" | "arc" | "spectrum" | "none"; ends?: [string, string]; title?: string }) {
  const drag = useRef<{ y: number; value: number } | null>(null);
  const t = (value - min) / (max - min);
  const origin = min < 0 && max > 0 ? -min / (max - min) : 0;
  const style = {
    "--knob-angle": `${-135 + t * 270}deg`,
    "--lit-start": `${Math.min(origin, t) * 270}deg`,
    "--lit-end": `${Math.max(origin, t) * 270}deg`,
  } as CSSProperties;

  const down = (e: PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, value };
  };
  const move = (e: PointerEvent) => {
    if (!drag.current) return;
    const range = (max - min) * (e.shiftKey ? 0.25 : 1);
    onChange(clamp(drag.current.value + ((drag.current.y - e.clientY) / 180) * range, min, max));
  };

  return (
    <div className="knob-field" data-size={size}>
      {title && <span className="print">{title}</span>}
      <div
        className="knob"
        data-scale={scale}
        style={style}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(value * 100) / 100}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        onDoubleClick={() => onChange(reset)}
        onKeyDown={(e) => {
          const next = arrowStep(e, value, min, max, reset);
          if (next !== null) onChange(next);
        }}
      >
        <span className="knob-scale" />
        {scale === "spectrum" && <span className="knob-marker" />}
        <span className="knob-body">
          <span className="knob-cap" />
        </span>
      </div>
      {ends && (
        <span className="knob-ends print print-dim">
          <span>{ends[0]}</span>
          <span>{ends[1]}</span>
        </span>
      )}
    </div>
  );
}

export function Fader({
  label,
  value,
  min = 0,
  max = 1,
  reset = min,
  onChange,
  orientation = "vertical",
  length,
  ticks = 10,
  fill = false,
  invert = false,
}: RangeProps & { orientation?: "vertical" | "horizontal"; length: number; ticks?: number; fill?: boolean; invert?: boolean }) {
  const control = useRef<HTMLDivElement>(null);
  const vertical = orientation === "vertical";
  const t = (value - min) / (max - min);
  // `invert`: the top of a vertical fader is `min` (tempo faders print + at the top).
  const shown = invert ? 1 - t : t;

  const fromPointer = (e: PointerEvent) => {
    const rect = control.current!.getBoundingClientRect();
    const pad = 13 * (rect.width / (vertical ? 56 : length));
    const f = vertical ? 1 - (e.clientY - rect.top - pad) / (rect.height - 2 * pad) : (e.clientX - rect.left - pad) / (rect.width - 2 * pad);
    const v = invert ? 1 - clamp(f, 0, 1) : clamp(f, 0, 1);
    onChange(min + v * (max - min));
  };

  return (
    <div className="fader" data-orientation={orientation} style={{ "--length": `${length}px`, "--ticks": ticks } as CSSProperties}>
      <span className="fader-ticks" />
      <div
        ref={control}
        className="fader-control"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          fromPointer(e);
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && fromPointer(e)}
        onDoubleClick={() => onChange(reset)}
      >
        <span className="fader-track">
          {fill && <span className="fader-fill" style={{ height: `${shown * 100}%` }} />}
        </span>
        <span
          className="fader-thumb"
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-orientation={orientation}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={Math.round(value * 100) / 100}
          style={vertical ? { bottom: `calc(13px + ${shown} * (100% - 26px))` } : { left: `calc(13px + ${shown} * (100% - 26px))` }}
          onKeyDown={(e) => {
            const next = arrowStep(e, value, min, max, reset);
            if (next !== null) onChange(invert && (e.key.startsWith("Arrow") || e.key.startsWith("Page")) ? 2 * value - next : next);
          }}
        />
      </div>
    </div>
  );
}

export function LedButton({
  label,
  pressed,
  onClick,
  keycap,
  shape,
  led,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  keycap?: string;
  shape?: "round" | "plain";
  led?: string;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="led-button"
      aria-label={label}
      aria-pressed={pressed}
      data-pressed={pressed || undefined}
      data-shape={shape}
      style={led ? ({ "--led": led } as CSSProperties) : undefined}
      onClick={onClick}
    >
      {children}
      {keycap && <kbd className="keycap">{keycap}</kbd>}
    </button>
  );
}

export function ShiftLabel({ children, active, onClick }: { children: ReactNode; active?: boolean; onClick?: () => void }) {
  return onClick ? (
    <button type="button" className="shift-label" data-active={active || undefined} aria-pressed={active} onClick={onClick}>
      {children}
    </button>
  ) : (
    <span className="shift-label" data-active={active || undefined}>
      {children}
    </span>
  );
}
