'use client';

// One shared "Show completed" control so the toggle looks and reads identically
// on every task surface (task tables under events/projects, All Tasks, My Work).
// The DEFAULT differs by page — detail pages start with completed shown, the
// aggregate worklists start with them hidden — but the control itself never does,
// so it never feels like a different thing in different places.
interface CompletedToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function CompletedToggle({ checked, onChange }: CompletedToggleProps) {
  return (
    <label className="flex items-center gap-1.5 cursor-pointer mb-0.5">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-3.5 h-3.5 rounded"
      />
      <span style={{ fontSize: 12, color: '#374151' }}>Show completed</span>
    </label>
  );
}
