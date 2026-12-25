import type { LucideIcon } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';

interface Props<T extends string> { label: string; tabs: { id: T; label: string; Icon: LucideIcon }[]; current: T; onSelect: (id: T) => void; children: ReactNode }

/** Tabs that work with the arrow keys, as screen-reader users expect. On phones the bar sits at the bottom. */
export function Tabs<T extends string>({ label, tabs, current, onSelect, children }: Props<T>) {
  const onKeyDown = (event: KeyboardEvent) => {
    const index = tabs.findIndex((t) => t.id === current);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const tab = tabs[(next + tabs.length) % tabs.length];
    onSelect(tab.id);
    document.getElementById(`tab-${tab.id}`)?.focus();
  };
  return (
    <section className="tabs">
      <div role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {tabs.map(({ id, label: text, Icon }) => (
          <button key={id} id={`tab-${id}`} role="tab" aria-selected={id === current} aria-controls={`panel-${id}`} tabIndex={id === current ? 0 : -1} onClick={() => onSelect(id)}>
            <Icon aria-hidden="true" size={22} strokeWidth={2} />{text}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${current}`} aria-labelledby={`tab-${current}`} className="panel">{children}</div>
    </section>
  );
}
