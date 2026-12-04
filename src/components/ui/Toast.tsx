import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

type Tone = 'success' | 'danger' | 'info';
interface Toast { id: number; tone: Tone; text: string }
const Ctx = createContext<(tone: Tone, text: string) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((tone: Tone, text: string) => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs, { id, tone, text }]);
    window.setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 5000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div aria-live="polite" className="fixed bottom-4 right-4 z-50 flex w-[min(92vw,360px)] flex-col gap-2">
        {items.map((t) => (
          <div key={t.id} className={`fx-toast rounded-md border px-4 py-3 text-sm shadow-lg ${
            t.tone === 'success' ? 'border-success/40 bg-surface' : t.tone === 'danger' ? 'border-danger/50 bg-surface' : 'border-border bg-surface'}`}>
            <span className={t.tone === 'success' ? 'text-success' : t.tone === 'danger' ? 'text-danger' : ''}>{t.text}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
export const useToast = () => useContext(Ctx);
