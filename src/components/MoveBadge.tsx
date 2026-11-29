import { BookOpen, Zap } from 'lucide-react';
import { CLASSIFICATION_META } from '../data/bots';
import type { MoveClassification } from '../types/chess';

interface MoveBadgeProps {
  classification: MoveClassification;
  size?: 'board' | 'inline' | 'lg';
}

export function MoveBadge({ classification, size = 'inline' }: MoveBadgeProps) {
  const meta = CLASSIFICATION_META[classification];

  const dimensions =
    size === 'board'
      ? 'w-5 h-5 sm:w-6 sm:h-6 text-[10px] sm:text-[11px] shadow-[0_2px_6px_rgba(0,0,0,0.45)] ring-1 ring-black/25'
      : size === 'lg'
        ? 'w-7 h-7 text-xs'
        : 'w-[18px] h-[18px] text-[10px]';

  const iconSize = size === 'board' ? 'w-3 h-3' : size === 'lg' ? 'w-3.5 h-3.5' : 'w-2.5 h-2.5';

  return (
    <span
      title={`${meta.label}: ${meta.description}`}
      aria-label={meta.label}
      className={`inline-flex items-center justify-center rounded-full font-bold leading-none shrink-0 select-none ${dimensions}`}
      style={{ backgroundColor: meta.color, color: meta.textColor }}
    >
      {classification === 'book' ? (
        <BookOpen className={iconSize} strokeWidth={2.4} />
      ) : classification === 'cheat' ? (
        <Zap className={`${iconSize} fill-current`} strokeWidth={2.2} />
      ) : (
        <span className="font-mono-tabular tracking-tighter">{meta.symbol}</span>
      )}
    </span>
  );
}
