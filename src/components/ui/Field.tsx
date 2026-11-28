import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

interface Base { label: string; error?: string | null; hint?: ReactNode }

export function TextField({ label, error, hint, ...rest }: Base & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="field-label">{label}{rest.required && <span className="text-danger"> *</span>}</label>
      <input id={id} className="field-input" aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-e` : undefined} {...rest} />
      {hint && !error && <p className="mt-1 text-xs text-muted">{hint}</p>}
      {error && <p id={`${id}-e`} className="field-error">{error}</p>}
    </div>
  );
}

export function TextArea({ label, error, hint, ...rest }: Base & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="field-label">{label}{rest.required && <span className="text-danger"> *</span>}</label>
      <textarea id={id} className="field-input min-h-[80px]" aria-invalid={!!error || undefined} {...rest} />
      {hint && !error && <p className="mt-1 text-xs text-muted">{hint}</p>}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

export function SelectField({ label, error, hint, children, ...rest }: Base & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="field-label">{label}{rest.required && <span className="text-danger"> *</span>}</label>
      <select id={id} className="field-input" aria-invalid={!!error || undefined} {...rest}>{children}</select>
      {hint && !error && <p className="mt-1 text-xs text-muted">{hint}</p>}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}
