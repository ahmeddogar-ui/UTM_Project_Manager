'use client';

import { useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react';
import { Plus } from 'lucide-react';

export interface TaskComposerHandle {
  focus: () => void;
}

interface TaskComposerProps {
  /** Resolves when the row has been created. Rejecting or resolving false
   *  leaves the typed text in place so nothing is lost to a refused write. */
  onCreate: (title: string) => Promise<boolean>;
  placeholder?: string;
  /** Rendered collapsed until clicked. The always-open variant is used at the
   *  top of the primary list, where the cursor should already be waiting. */
  startOpen?: boolean;
}

/**
 * One field. A title is the entire form.
 *
 * The rules that make this fast, and which the rest of the component exists to
 * serve:
 *
 *   Enter        saves and leaves the caret in an empty field, ready for the
 *                next one. It does NOT close, does not scroll, does not open a
 *                dialog. Holding a train of thought is the whole point.
 *   Escape       abandons whatever is typed and collapses back to the quiet row.
 *   Blur         collapses if empty; if there is text, the text survives, so
 *                clicking away mid-thought is not punished.
 *
 * Nothing else -- due dates, notes, moving the task somewhere real -- lives
 * here. Those are one click away in the detail drawer, and out of the path of
 * the ninety per cent case, which is "write down the thing before I forget it".
 */
export const TaskComposer = forwardRef<TaskComposerHandle, TaskComposerProps>(
  function TaskComposer({ onCreate, placeholder = 'Add a task', startOpen = false }, ref) {
    const [open, setOpen] = useState(startOpen);
    const [value, setValue] = useState('');
    const [busy, setBusy] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    useImperativeHandle(ref, () => ({
      focus: () => { setOpen(true); requestAnimationFrame(() => inputRef.current?.focus()); },
    }), []);

    useEffect(() => {
      if (open) inputRef.current?.focus();
    }, [open]);

    const submit = async () => {
      const title = value.trim();
      if (!title || busy) return;
      // Cleared before the await, so the next title can be typed into an empty
      // field while the first is still in flight. The store's insert is
      // optimistic, so the row is already on screen by now anyway.
      setValue('');
      setBusy(true);
      const ok = await onCreate(title);
      setBusy(false);
      if (!ok) setValue(title);
      inputRef.current?.focus();
    };

    if (!open) {
      return (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mw-add-row"
          aria-label={placeholder}
        >
          <Plus className="w-4 h-4" style={{ color: '#9ca3af' }} />
          <span>{placeholder}</span>
        </button>
      );
    }

    return (
      <div className="mw-composer">
        <Plus className="w-4 h-4 flex-shrink-0" style={{ color: '#9ca3af' }} />
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={e => setValue(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); void submit(); }
            if (e.key === 'Escape') {
              e.preventDefault();
              setValue('');
              if (!startOpen) setOpen(false);
              inputRef.current?.blur();
            }
          }}
          onBlur={() => { if (!value.trim() && !startOpen) setOpen(false); }}
          placeholder={placeholder}
          aria-label={placeholder}
          className="mw-composer-input"
        />
      </div>
    );
  }
);
