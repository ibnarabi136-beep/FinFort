import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getRangePreset(preset: 'today' | 'week' | 'month' | 'all'): { from: string; to: string } {
  const now = new Date();
  const to = todayIso();
  if (preset === 'today') {
    return { from: to, to };
  }
  if (preset === 'week') {
    const start = new Date(now);
    start.setDate(now.getDate() - 6);
    const y = start.getFullYear();
    const m = String(start.getMonth() + 1).padStart(2, '0');
    const d = String(start.getDate()).padStart(2, '0');
    return { from: `${y}-${m}-${d}`, to };
  }
  if (preset === 'month') {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return { from: `${y}-${m}-01`, to };
  }
  return { from: '', to: '' };
}
