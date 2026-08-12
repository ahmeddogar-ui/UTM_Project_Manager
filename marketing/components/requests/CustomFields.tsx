'use client';

import type { CategoryField } from '@marketing/types';

type Values = Record<string, any>;

// Editable inputs for a category's custom fields, used on the new/edit forms.
export function CustomFieldsForm({
  fields,
  values,
  onChange,
}: {
  fields: CategoryField[];
  values: Values;
  onChange: (key: string, value: any) => void;
}) {
  if (!fields?.length) return null;

  return (
    <div className="form-group">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--spacing-md)' }}>
        {fields.map((f) => {
          const id = `cf-${f.key}`;
          const value = values[f.key] ?? '';
          return (
            <div key={f.key} className="form-group" style={{ marginBottom: 0 }}>
              {f.type !== 'checkbox' && (
                <label className="form-label" htmlFor={id}>
                  {f.label} {f.required && <span className="required">*</span>}
                </label>
              )}
              {f.type === 'textarea' ? (
                <textarea
                  id={id}
                  className="form-textarea"
                  rows={3}
                  value={value}
                  required={f.required}
                  placeholder={f.placeholder}
                  onChange={(e) => onChange(f.key, e.target.value)}
                />
              ) : f.type === 'select' ? (
                <select
                  id={id}
                  className="form-select"
                  value={value}
                  required={f.required}
                  onChange={(e) => onChange(f.key, e.target.value)}
                >
                  <option value="">Select...</option>
                  {(f.options || []).map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              ) : f.type === 'checkbox' ? (
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                  <input
                    id={id}
                    type="checkbox"
                    checked={!!value}
                    onChange={(e) => onChange(f.key, e.target.checked)}
                  />
                  {f.label} {f.required && <span className="required">*</span>}
                </label>
              ) : (
                <input
                  id={id}
                  className="form-input"
                  type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                  value={value}
                  required={f.required}
                  placeholder={f.placeholder}
                  onChange={(e) => onChange(f.key, e.target.value)}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Read-only rendering of stored answers, used on the request detail page.
export function CustomFieldsDisplay({
  fields,
  values,
}: {
  fields?: CategoryField[] | null;
  values?: Values | null;
}) {
  if (!values || Object.keys(values).length === 0) return null;

  // Prefer the category's field order/labels; fall back to whatever keys exist.
  const defs: CategoryField[] =
    fields && fields.length
      ? fields
      : Object.keys(values).map((key) => ({ key, label: key, type: 'text' as const }));

  const rows = defs
    .map((f) => ({ label: f.label, value: values[f.key], type: f.type }))
    .filter((r) => r.value !== undefined && r.value !== '' && r.value !== null);

  if (rows.length === 0) return null;

  return (
    <>
      {rows.map((r) => (
        <div className="detail-meta-item" key={r.label}>
          <span className="detail-meta-label">{r.label}</span>
          <span className="detail-meta-value">
            {r.type === 'checkbox' ? (r.value ? 'Yes' : 'No') : String(r.value)}
          </span>
        </div>
      ))}
    </>
  );
}
