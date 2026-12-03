import type { BotProfile } from '../../types/chess';
import { BotAvatar } from '../BotAvatar';

interface BotCardProps {
  bot: BotProfile;
  selectedLabel?: string;
  isSelected: boolean;
  onClick: () => void;
}

export function BotCard({ bot, selectedLabel, isSelected, onClick }: BotCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left w-full p-4 rounded-xl border transition-all duration-150 flex items-start gap-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C69C53] ${
        isSelected
          ? 'bg-[#2A2621] border-[#C69C53]'
          : 'bg-[#1D1B18] border-[#E8E4DC]/10 hover:bg-[#24211D] hover:border-[#E8E4DC]/20'
      }`}
    >
      <BotAvatar bot={bot} size="md" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#F4F0E8] truncate">{bot.name}</h3>
          <span
            className="font-mono-tabular text-xs font-semibold shrink-0"
            style={{ color: bot.emblemAccent }}
          >
            {bot.eloLabel}
          </span>
        </div>
        <div className="text-xs text-[#9C968C] mt-0.5 flex items-center justify-between gap-2">
          <span className="truncate">
            {bot.role} <span aria-hidden="true">·</span> {bot.openingStyle}
          </span>
          {selectedLabel && (
            <span className="text-[11px] font-semibold text-[#C69C53] whitespace-nowrap shrink-0">
              {selectedLabel}
            </span>
          )}
        </div>
        <p className="text-xs text-[#B8B1A6] mt-2 leading-relaxed line-clamp-2">
          {bot.description}
        </p>
      </div>
    </button>
  );
}
