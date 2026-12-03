import { Check, Lock, RotateCcw } from 'lucide-react';
import {
  GAME_MODIFIERS,
  MODIFIER_CATEGORY_LABELS,
  getModifierIncompatibility,
  type ModifierCategory,
} from '../../data/modifiers';
import { VARIANT_MAP } from '../../data/variants';
import type { ChessVariant, GameModifierId } from '../../types/chess';

const MODIFIER_CATEGORIES: ModifierCategory[] = ['win-condition', 'turn-control', 'piece-rules'];

interface ModifiersTabProps {
  variant: ChessVariant;
  modifiers: GameModifierId[];
  onToggleModifier: (id: GameModifierId) => void;
  onClearModifiers: () => void;
}

export function ModifiersTab({
  variant,
  modifiers,
  onToggleModifier,
  onClearModifiers,
}: ModifiersTabProps) {
  const activeVariant = VARIANT_MAP[variant];

  return (
    <div>
      {/* Modifiers Overview Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h2 className="font-display text-xl font-semibold text-[#F4F0E8]">Rule Modifiers</h2>
          <p className="text-xs sm:text-sm text-[#9C968C] mt-0.5">
            Stack compatible twists onto{' '}
            <span className="font-semibold" style={{ color: activeVariant.accent }}>
              {activeVariant.name}
            </span>
            . Incompatible combinations are locked automatically, and every bot adapts its engine to
            active modifiers.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="text-xs font-mono-tabular text-[#9C968C]">
            {modifiers.length} / {GAME_MODIFIERS.length} active
          </span>
          {modifiers.length > 0 && (
            <button
              type="button"
              onClick={onClearModifiers}
              className="px-3 py-1.5 rounded-lg bg-[#26231F] hover:bg-[#322E28] border border-[#E8E4DC]/12 text-xs font-medium text-[#E8E4DC] flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#C69C53]" />
              Reset Modifiers
            </button>
          )}
        </div>
      </div>

      {/* Categorized Modifier Grid */}
      <div className="space-y-7">
        {MODIFIER_CATEGORIES.map((category) => {
          const meta = MODIFIER_CATEGORY_LABELS[category];
          const items = GAME_MODIFIERS.filter((m) => m.category === category);
          return (
            <section key={category}>
              <div className="flex items-baseline justify-between gap-3 mb-3">
                <div>
                  <h3 className="font-display text-base sm:text-lg font-semibold text-[#F4F0E8]">
                    {meta.title}
                  </h3>
                  <p className="text-xs text-[#9C968C] mt-0.5">{meta.subtitle}</p>
                </div>
                <span className="text-xs font-mono-tabular text-[#7D776E] shrink-0">
                  {items.filter((m) => modifiers.includes(m.id)).length} active
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {items.map((mod) => {
                  const isEnabled = modifiers.includes(mod.id);
                  const incompatibility = isEnabled
                    ? null
                    : getModifierIncompatibility(mod.id, modifiers, variant);
                  const isDisabled = Boolean(incompatibility);

                  return (
                    <button
                      key={mod.id}
                      type="button"
                      disabled={isDisabled}
                      aria-pressed={isEnabled}
                      onClick={() => onToggleModifier(mod.id)}
                      className={`text-left w-full p-4 rounded-xl border transition-all duration-150 flex flex-col justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C69C53] ${
                        isEnabled
                          ? 'bg-[#2A2621] border-[#C69C53]'
                          : isDisabled
                            ? 'bg-[#191714] border-[#E8E4DC]/6 opacity-45 cursor-not-allowed'
                            : 'bg-[#1D1B18] border-[#E8E4DC]/10 hover:bg-[#24211D] hover:border-[#E8E4DC]/22 cursor-pointer'
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: mod.accent }}
                            />
                            <h4 className="text-sm font-semibold text-[#F4F0E8] truncate">
                              {mod.name}
                            </h4>
                          </div>

                          <span
                            className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 border transition-colors ${
                              isEnabled
                                ? 'bg-[#C69C53] border-[#C69C53] text-[#161512]'
                                : isDisabled
                                  ? 'bg-[#201E1B] border-[#E8E4DC]/10 text-[#6F6A62]'
                                  : 'bg-[#201E1B] border-[#E8E4DC]/20 text-transparent'
                            }`}
                          >
                            {isEnabled ? (
                              <Check className="w-3.5 h-3.5 stroke-[3]" />
                            ) : isDisabled ? (
                              <Lock className="w-3 h-3" />
                            ) : null}
                          </span>
                        </div>

                        <p className="text-xs font-medium text-[#CFC8BC] mt-1.5">{mod.tagline}</p>
                        <p className="text-xs text-[#9C968C] mt-1.5 leading-relaxed">
                          {mod.description}
                        </p>
                      </div>

                      {incompatibility && (
                        <div className="pt-2 border-t border-[#E8E4DC]/8 flex items-center gap-1.5 text-[11px] font-medium text-[#D98A7C]">
                          <Lock className="w-3 h-3 shrink-0" />
                          <span className="truncate">{incompatibility}</span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
