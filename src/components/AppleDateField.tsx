'use client';

import { useEffect, useId, useRef, useState, type InputHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { todayBrazil, validDate } from '@/lib/financeSchedule';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'value' | 'defaultValue'> & {
  type?: 'date' | 'datetime-local' | 'time';
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
};

const months = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
function iso(y: number, m: number, d: number) { return String(y).padStart(4,'0') + '-' + String(m + 1).padStart(2,'0') + '-' + String(d).padStart(2,'0'); }

export function AppleDateField({ type = 'date', value, defaultValue = '', onValueChange, className = '', disabled, readOnly, min, max, required, ...rest }: Props) {
  const [local, setLocal] = useState(defaultValue);
  const selected = value !== undefined ? value : local;
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0, width: 300 });
  const [month, setMonth] = useState({ year: 2026, month: 0 });
  function change(next: string) { if (value === undefined) setLocal(next); onValueChange?.(next); }
  function close(restore = false) { setOpen(false); if (restore) trigger.current?.focus(); }

  function show() {
    if (open) { close(); return; }
    const base = validDate(selected.slice(0,10)) ? selected.slice(0,10) : todayBrazil();
    const [year, m] = base.split('-').map(Number);
    setMonth({ year, month: m - 1 });
    const rect = trigger.current!.getBoundingClientRect();
    const width = Math.min(312, window.innerWidth - 20);
    const height = 360;
    setPosition({ width, left: Math.max(10, Math.min(rect.right - width, window.innerWidth - width - 10)), top: Math.max(10, rect.bottom + height + 8 <= window.innerHeight ? rect.bottom + 8 : Math.min(rect.top - height - 8, window.innerHeight - height - 10)) });
    setOpen(true);
  }
  useEffect(() => {
    if (!open) return;
    (popup.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]:not(:disabled)') || popup.current?.querySelector<HTMLButtonElement>('.apple-calendar-grid button:not(:disabled)'))?.focus();
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || popup.current?.contains(event.target) || trigger.current?.contains(event.target)) return;
      setOpen(false);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setOpen(false); trigger.current?.focus(); } };
    const reposition = () => setOpen(false);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', reposition);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key); window.removeEventListener('resize', reposition); };
  }, [open]);
  useEffect(() => {
    const form = input.current?.form;
    if (!form || value !== undefined) return;
    const reset = () => { setLocal(defaultValue); setOpen(false); };
    form.addEventListener('reset', reset);
    return () => form.removeEventListener('reset', reset);
  }, [defaultValue, value]);
  const first = new Date(Date.UTC(month.year, month.month, 1)).getUTCDay();
  const days = new Date(Date.UTC(month.year, month.month + 1, 0)).getUTCDate();
  function move(delta: number) {
    setMonth(old => { const date = new Date(Date.UTC(old.year, old.month + delta, 1)); return { year: date.getUTCFullYear(), month: date.getUTCMonth() }; });
  }
  function choose(day: string) {
    const next = type === 'datetime-local' ? day + 'T' + (selected.slice(11) || '00:00') : day;
    if (type === 'datetime-local' && (min && next < String(min) || max && next > String(max))) {
      change(min && next < String(min) ? String(min) : String(max));
    } else change(next);
    close(true);
  }
  const isDate = type !== 'time';
  const showButton = isDate && !disabled && !readOnly;
  return <span className={'apple-date-field ' + className} data-calendar={showButton && type === 'date' ? 'true' : undefined}>
    <input {...rest} ref={input} type={type} value={selected} onChange={e => change(e.target.value)} min={min} max={max} required={required} disabled={disabled} readOnly={readOnly} className="apple-date-native" />
    {showButton && <button ref={trigger} type="button" className="apple-date-trigger" aria-label="Abrir calendário" aria-expanded={open} aria-controls={open ? id : undefined} aria-haspopup="dialog" onClick={show}><CalendarDays size={17}/></button>}
    {open && createPortal(<div ref={popup} id={id} className="apple-calendar" role="dialog" aria-label="Selecionar data" style={position}>
      <div className="apple-calendar-header">
        <button type="button" aria-label="Mês anterior" onClick={() => move(-1)} disabled={month.year <= 100 && month.month === 0}><ChevronLeft size={18}/></button>
        <div className="apple-calendar-period"><select aria-label="Mês" value={month.month} onChange={e => setMonth(old => ({ ...old, month: Number(e.target.value) }))}>{months.map((m,i)=><option key={m} value={i}>{m}</option>)}</select><input aria-label="Ano" type="number" min={100} max={9999} value={month.year} onChange={e => { const year = Number(e.target.value); if (year >= 100 && year <= 9999) setMonth(old => ({ ...old, year })); }}/></div>
        <button type="button" aria-label="Próximo mês" onClick={() => move(1)} disabled={month.year >= 9999 && month.month === 11}><ChevronRight size={18}/></button>
      </div>
      <div className="apple-calendar-grid">
        {['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map(d => <span className="apple-calendar-weekday" key={d}>{d}</span>)}
        {Array.from({ length: first }, (_, i) => <span key={'space'+i}/>)}
        {Array.from({ length: days }, (_, i) => {
          const day = iso(month.year, month.month, i+1), active = day === selected.slice(0,10), today = day === todayBrazil();
          return <button key={day} type="button" aria-label={`${i+1} de ${months[month.month]} de ${month.year}`} aria-pressed={active} data-today={today} disabled={!!(min && day < String(min).slice(0,10) || max && day > String(max).slice(0,10))} onClick={() => choose(day)}>{i+1}</button>;
        })}
      </div>
      <div className="apple-calendar-footer">
        {!required && <button type="button" onClick={() => { change(''); close(true); }}>Limpar</button>}
        <button type="button" disabled={!!(min && todayBrazil() < String(min).slice(0,10) || max && todayBrazil() > String(max).slice(0,10))} onClick={() => choose(todayBrazil())}>Hoje</button>
      </div>
    </div>, document.body)}
  </span>;
}
