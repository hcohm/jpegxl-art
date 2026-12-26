import React, { useCallback, useEffect, useRef, useState } from 'react';

interface ScrubbableNumberProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label?: string;
  suffix?: string;
  integer?: boolean;
  onScrubStart?: () => void;
  onScrubEnd?: () => void;
  title?: string;
}

export const ScrubbableNumber: React.FC<ScrubbableNumberProps> = ({
  value,
  onChange,
  min,
  max,
  step = 1,
  label,
  suffix,
  integer = true,
  onScrubStart,
  onScrubEnd,
  title = 'Drag horizontally to scrub (Shift = 10×, Alt = 0.1×, double-click to type)',
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const [scrubbing, setScrubbing] = useState(false);
  const dragState = useRef<{ startX: number; startVal: number; moved: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const clampValue = useCallback(
    (raw: number) => {
      let next = raw;
      if (integer) next = Math.round(next);
      else next = Math.round(next * 10000) / 10000;
      if (min !== undefined) next = Math.max(min, next);
      if (max !== undefined) next = Math.min(max, next);
      return next;
    },
    [integer, max, min]
  );

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const handlePointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0 || editing) return;
    e.preventDefault();
    e.stopPropagation();
    dragState.current = { startX: e.clientX, startVal: value, moved: false };
    setScrubbing(true);
    onScrubStart?.();
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    const st = dragState.current;
    if (!st) return;
    const dx = e.clientX - st.startX;
    if (Math.abs(dx) > 2) st.moved = true;
    const multiplier = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    const delta = (dx / 2.2) * step * multiplier;
    const next = clampValue(st.startVal + delta);
    if (next !== value) onChange(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (!dragState.current) return;
    dragState.current = null;
    setScrubbing(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    onScrubEnd?.();
  };

  const commitDraft = () => {
    const parsed = Number(draft);
    if (Number.isFinite(parsed)) {
      onChange(clampValue(parsed));
    }
    setEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLSpanElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      onChange(clampValue(value + step * (e.shiftKey ? 10 : 1)));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      onChange(clampValue(value - step * (e.shiftKey ? 10 : 1)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      setDraft(String(value));
      setEditing(true);
    }
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        className="scrub-num-input"
        type="number"
        step={integer ? 1 : step}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitDraft}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commitDraft();
          if (e.key === 'Escape') setEditing(false);
        }}
      />
    );
  }

  const display = integer ? String(Math.round(value)) : Number(value.toFixed(3)).toString();

  return (
    <span
      role="spinbutton"
      tabIndex={0}
      aria-valuenow={value}
      aria-label={label ?? 'number'}
      title={title}
      className={`scrub-num ${scrubbing ? 'scrubbing' : ''}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={(e) => {
        e.stopPropagation();
        setDraft(String(value));
        setEditing(true);
      }}
      onKeyDown={handleKeyDown}
    >
      {label && <span className="scrub-num-label">{label}</span>}
      <span>{display}</span>
      {suffix && <span className="scrub-num-suffix">{suffix}</span>}
    </span>
  );
};
