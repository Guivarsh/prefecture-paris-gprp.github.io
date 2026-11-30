import { useEffect, useId, useRef, useState, type ChangeEvent, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { CalendarDays } from 'lucide-react';

interface Base { label: string; error?: string | null; hint?: ReactNode }

export function TextField({ label, error, hint, ...rest }: Base & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="field-label">{label}{rest.required && <span className="text-danger"> *</span>}</label>
      {rest.type === 'date'
        ? <DateInput id={id} invalid={!!error} describedBy={error ? `${id}-e` : undefined} {...rest} />
        : <input id={id} className="field-input" aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-e` : undefined} {...rest} />}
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

// -----------------------------------------------------------------------------
// Date au format jj/mm/aaaa (quel que soit le réglage du téléphone ou du
// navigateur). La valeur échangée reste AAAA-MM-JJ ; le calendrier natif reste
// accessible par l'icône.
// -----------------------------------------------------------------------------
export const isoToFr = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
export function frToIso(fr: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fr.trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}
/** Saisie libre → jj/mm/aaaa (barres ajoutées automatiquement ; une date AAAA-MM-JJ collée est convertie). */
export function maskDate(raw: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return isoToFr(raw.trim());
  const d = raw.replace(/\D/g, '').slice(0, 8);
  return d.length > 4 ? `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}` : d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
}

function DateInput({ id, invalid, describedBy, value, onChange, min, max, required, disabled, name, className: _c, type: _t, ...rest }:
  InputHTMLAttributes<HTMLInputElement> & { id: string; invalid: boolean; describedBy?: string }) {
  const iso = value == null ? '' : String(value);
  const [text, setText] = useState(isoToFr(iso));
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Valeur changée de l'extérieur (sauf pendant une saisie incomplète).
    setText((cur) => (frToIso(cur) === iso || (iso === '' && cur !== '' && !frToIso(cur)) ? cur : isoToFr(iso)));
  }, [iso]);
  const parsed = frToIso(text);
  const outOfRange = parsed && ((min && parsed < String(min)) || (max && parsed > String(max)))
    ? `Date attendue ${min ? `à partir du ${isoToFr(String(min))}` : ''}${min && max ? ' et ' : ''}${max ? `jusqu’au ${isoToFr(String(max))}` : ''}` : '';
  useEffect(() => { ref.current?.setCustomValidity(text && !parsed ? 'Date au format jj/mm/aaaa' : outOfRange); }, [text, parsed, outOfRange]);
  const emit = (v: string) => onChange?.({ target: { value: v, name }, currentTarget: { value: v, name } } as unknown as ChangeEvent<HTMLInputElement>);
  return (
    <div className="relative">
      <input ref={ref} id={id} name={name} type="text" inputMode="numeric" autoComplete="off" placeholder="jj/mm/aaaa" maxLength={10}
        className="field-input pr-10" value={text} required={required} disabled={disabled}
        aria-invalid={invalid || (!!text && !parsed) || undefined} aria-describedby={describedBy} {...rest}
        onChange={(e) => { const t = maskDate(e.target.value); setText(t); emit(frToIso(t) ?? ''); }} />
      <span className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted">
        <CalendarDays className="h-4 w-4" aria-hidden />
        {/* Calendrier natif, invisible, posé sur l'icône. */}
        <input type="date" tabIndex={-1} aria-hidden title="Choisir dans le calendrier" disabled={disabled} value={parsed ?? ''}
          min={min} max={max} className="absolute inset-0 cursor-pointer opacity-0"
          onChange={(e) => { setText(isoToFr(e.target.value)); emit(e.target.value); }} />
      </span>
    </div>
  );
}
