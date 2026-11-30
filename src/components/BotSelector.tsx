import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Lock,
  Play,
  RotateCcw,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Swords,
} from 'lucide-react';
import { BOT_MAP, SPECIAL_BOTS, STANDARD_BOTS } from '../data/bots';
import {
  GAME_MODIFIERS,
  MODIFIER_CATEGORY_LABELS,
  MODIFIER_MAP,
  getModifierIncompatibility,
  type ModifierCategory,
} from '../data/modifiers';
import { FOURWAY_SEATS, FOURWAY_SEAT_MAP } from '../data/colors';
import { CHESS_VARIANTS, VARIANT_MAP } from '../data/variants';
import { CUSTOM_BOT_PRESETS } from '../engine/customBotCompiler';
import type {
  BotId,
  BotProfile,
  ChessVariant,
  CustomBotConfig,
  FourWayColor,
  FourWaySeatBots,
  FourWaySideChoice,
  GameModifierId,
  MatchMode,
  PlaySideChoice,
} from '../types/chess';
import { BotAvatar } from './BotAvatar';

export type SetupTab = 'setup' | 'modifiers';

interface BotSelectorProps {
  matchMode: MatchMode;
  variant: ChessVariant;
  modifiers: GameModifierId[];
  initialTab?: SetupTab;
  selectedBotId: BotId;
  whiteBotId: BotId;
  blackBotId: BotId;
  sideChoice: PlaySideChoice;
  fourWayBots: FourWaySeatBots;
  fourWaySideChoice: FourWaySideChoice;
  customBotPrompt: string;
  customBotName: string;
  customBotConfig: CustomBotConfig;
  customBotProfile: BotProfile;
  onChangeCustomBotPrompt: (prompt: string) => void;
  onChangeCustomBotName: (name: string) => void;
  onChangeMode: (mode: MatchMode) => void;
  onSelectVariant: (variant: ChessVariant) => void;
  onToggleModifier: (id: GameModifierId) => void;
  onClearModifiers: () => void;
  onSelectBot: (id: BotId) => void;
  onSelectWhiteBot: (id: BotId) => void;
  onSelectBlackBot: (id: BotId) => void;
  onSelectSide: (side: PlaySideChoice) => void;
  onSelectFourWayBot: (seat: FourWayColor, id: BotId) => void;
  onSelectFourWaySide: (side: FourWaySideChoice) => void;
  onStartHumanMatch: (botId: BotId, side: PlaySideChoice, targetVariant?: ChessVariant) => void;
  onStartBotVsBotMatch: (whiteId: BotId, blackId: BotId, targetVariant?: ChessVariant) => void;
  onStartFourWayHumanMatch: (bots: FourWaySeatBots, side: FourWaySideChoice) => void;
  onStartFourWayBotMatch: (bots: FourWaySeatBots) => void;
}

const MODIFIER_CATEGORIES: ModifierCategory[] = ['win-condition', 'turn-control', 'piece-rules'];

function BotCard({
  bot,
  selectedLabel,
  isSelected,
  onClick,
}: {
  bot: BotProfile;
  selectedLabel?: string;
  isSelected: boolean;
  onClick: () => void;
}) {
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

export function BotSelector({
  matchMode,
  variant,
  modifiers,
  initialTab = 'setup',
  selectedBotId,
  whiteBotId,
  blackBotId,
  sideChoice,
  fourWayBots,
  fourWaySideChoice,
  customBotPrompt,
  customBotName,
  customBotConfig,
  customBotProfile,
  onChangeCustomBotPrompt,
  onChangeCustomBotName,
  onChangeMode,
  onSelectVariant,
  onToggleModifier,
  onClearModifiers,
  onSelectBot,
  onSelectWhiteBot,
  onSelectBlackBot,
  onSelectSide,
  onSelectFourWayBot,
  onSelectFourWaySide,
  onStartHumanMatch,
  onStartBotVsBotMatch,
  onStartFourWayHumanMatch,
  onStartFourWayBotMatch,
}: BotSelectorProps) {
  const [editingSlot, setEditingSlot] = useState<'w' | 'b'>('w');
  const [editingFwSlot, setEditingFwSlot] = useState<FourWayColor>('l');
  const [activeTab, setActiveTab] = useState<SetupTab>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Keep editingFwSlot pointed at a bot seat (never the user's own seat) in human-vs-bot 4-Way mode
  useEffect(() => {
    if (
      variant === 'fourway' &&
      matchMode === 'human-vs-bot' &&
      fourWaySideChoice !== 'random' &&
      editingFwSlot === fourWaySideChoice
    ) {
      const nextBotSeat = FOURWAY_SEATS.find((s) => s.id !== fourWaySideChoice)?.id ?? 'l';
      setEditingFwSlot(nextBotSeat);
    }
  }, [variant, matchMode, fourWaySideChoice, editingFwSlot]);

  const resolveBot = (id: BotId, fallback: BotProfile): BotProfile =>
    id === 'custom-ai' ? customBotProfile : BOT_MAP[id] ?? fallback;

  const activeBot = resolveBot(selectedBotId, STANDARD_BOTS[2]);
  const whiteBot = resolveBot(whiteBotId, SPECIAL_BOTS[0]);
  const blackBot = resolveBot(blackBotId, SPECIAL_BOTS[1]);
  const activeVariant = VARIANT_MAP[variant];
  const isFourWay = variant === 'fourway';

  const handleCardClick = (id: BotId) => {
    if (isFourWay) {
      onSelectFourWayBot(editingFwSlot, id);
      return;
    }
    if (matchMode === 'human-vs-bot') {
      onSelectBot(id);
    } else if (editingSlot === 'w') {
      onSelectWhiteBot(id);
    } else {
      onSelectBlackBot(id);
    }
  };

  const getSelectionMeta = (id: BotId): { isSelected: boolean; label?: string } => {
    if (isFourWay) {
      const assignedSeats = FOURWAY_SEATS.filter((seat) => {
        if (matchMode === 'human-vs-bot' && fourWaySideChoice === seat.id) return false;
        return fourWayBots[seat.id] === id;
      });
      if (assignedSeats.length === 0) return { isSelected: false };
      return {
        isSelected: true,
        label: assignedSeats.map((s) => s.label).join(' · '),
      };
    }
    if (matchMode === 'human-vs-bot') {
      return { isSelected: id === selectedBotId };
    }
    const isW = id === whiteBotId;
    const isB = id === blackBotId;
    if (isW && isB) return { isSelected: true, label: 'White & Black' };
    if (isW) return { isSelected: true, label: 'White' };
    if (isB) return { isSelected: true, label: 'Black' };
    return { isSelected: false };
  };

  const activeModifierSummary =
    modifiers.length > 0 ? modifiers.map((id) => MODIFIER_MAP[id]?.shortName ?? id).join(', ') : null;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      {/* Top Setup Tabs (Variant & Bots | Modifiers) + Match Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#201E1B] border border-[#E8E4DC]/12"
          role="tablist"
          aria-label="Match setup sections"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'setup'}
            onClick={() => setActiveTab('setup')}
            className={`px-4 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'setup'
                ? 'bg-[#C69C53] text-[#161512]'
                : 'text-[#B8B1A6] hover:text-[#F4F0E8]'
            }`}
          >
            <Swords className="w-3.5 h-3.5" />
            <span>Chess Type &amp; Bots</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'modifiers'}
            onClick={() => setActiveTab('modifiers')}
            className={`px-4 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'modifiers'
                ? 'bg-[#C69C53] text-[#161512]'
                : 'text-[#B8B1A6] hover:text-[#F4F0E8]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Modifiers</span>
            {modifiers.length > 0 && (
              <span
                className={`font-mono-tabular text-[11px] px-1.5 py-0.2 rounded ${
                  activeTab === 'modifiers'
                    ? 'bg-[#161512]/20 text-[#161512]'
                    : 'bg-[#C69C53]/20 text-[#E6C37A]'
                }`}
              >
                {modifiers.length}
              </span>
            )}
          </button>
        </div>

        <div
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#201E1B] border border-[#E8E4DC]/10"
          role="tablist"
          aria-label="Match mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={matchMode === 'human-vs-bot'}
            onClick={() => onChangeMode('human-vs-bot')}
            className={`px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
              matchMode === 'human-vs-bot'
                ? 'bg-[#2E2A24] text-[#F4F0E8] ring-1 ring-[#E8E4DC]/15'
                : 'text-[#9C968C] hover:text-[#F4F0E8]'
            }`}
          >
            Play vs Bot
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={matchMode === 'bot-vs-bot'}
            onClick={() => onChangeMode('bot-vs-bot')}
            className={`px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
              matchMode === 'bot-vs-bot'
                ? 'bg-[#2E2A24] text-[#F4F0E8] ring-1 ring-[#E8E4DC]/15'
                : 'text-[#9C968C] hover:text-[#F4F0E8]'
            }`}
          >
            Bot vs Bot
          </button>
        </div>
      </div>

      {/* Match Setup Summary Banner (always visible so users can start right after choosing bots or modifiers) */}
      {isFourWay ? (
        <div className="pb-6 mb-6 border-b border-[#E8E4DC]/10 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-xs text-[#9C968C] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span style={{ color: activeVariant.accent }}>4-Way Chess</span>
                <span aria-hidden="true">·</span>
                <span>14×14 Cross Board · 160 sq</span>
                <span aria-hidden="true">·</span>
                <span>
                  {matchMode === 'human-vs-bot'
                    ? 'You + 3 Bots (Click any bot seat to assign)'
                    : '4-Bot Free-For-All (Click any seat to assign)'}
                </span>
                {activeModifierSummary && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('modifiers')}
                      className="text-[#C69C53] hover:text-[#E2BC72] underline-offset-2 hover:underline"
                    >
                      {modifiers.length} {modifiers.length === 1 ? 'Modifier' : 'Modifiers'}:{' '}
                      {activeModifierSummary}
                    </button>
                  </>
                )}
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F0E8] tracking-tight mt-0.5">
                {matchMode === 'human-vs-bot' ? '4-Way Arena · Play vs 3 Bots' : '4-Way Arena · 4-Bot FFA'}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {matchMode === 'human-vs-bot' && (
                <div
                  className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#201E1B] border border-[#E8E4DC]/10"
                  role="group"
                  aria-label="Choose your 4-Way seat"
                >
                  {FOURWAY_SEATS.map((seat) => {
                    const selected = fourWaySideChoice === seat.id;
                    return (
                      <button
                        key={seat.id}
                        type="button"
                        onClick={() => onSelectFourWaySide(seat.id)}
                        className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                          selected
                            ? 'bg-[#C69C53] text-[#161512] font-semibold'
                            : 'text-[#B8B1A6] hover:text-[#F4F0E8]'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-black/40 shrink-0"
                          style={{ backgroundColor: seat.swatch }}
                        />
                        <span>{seat.label}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => onSelectFourWaySide('random')}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                      fourWaySideChoice === 'random'
                        ? 'bg-[#C69C53] text-[#161512] font-semibold'
                        : 'text-[#B8B1A6] hover:text-[#F4F0E8]'
                    }`}
                  >
                    <Shuffle className="w-3 h-3" />
                    <span>Random</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() =>
                  matchMode === 'human-vs-bot'
                    ? onStartFourWayHumanMatch(fourWayBots, fourWaySideChoice)
                    : onStartFourWayBotMatch(fourWayBots)
                }
                className="px-5 py-2.5 rounded-lg bg-[#81B64C] hover:bg-[#90C55B] text-[#141A0E] font-semibold text-sm flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-4 h-4 fill-current" />
                {matchMode === 'human-vs-bot' ? 'Play 4-Way Chess' : 'Start 4-Way Match'}
              </button>
            </div>
          </div>

          {/* 4 Grayscale Seat Cards: White, Light Grey, Black, Dark Grey */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {FOURWAY_SEATS.map((seat) => {
              const isHumanSeat = matchMode === 'human-vs-bot' && fourWaySideChoice === seat.id;
              const isEditing = !isHumanSeat && editingFwSlot === seat.id && activeTab === 'setup';
              const seatBot = resolveBot(fourWayBots[seat.id], STANDARD_BOTS[2]);

              if (isHumanSeat) {
                return (
                  <div
                    key={seat.id}
                    className="flex items-center gap-3 p-3 rounded-xl border border-[#81B64C]/55 bg-[#24271F] text-left"
                  >
                    <div
                      className="w-10 h-10 rounded-lg border border-black/35 flex items-center justify-center shrink-0 font-mono-tabular text-xs font-bold"
                      style={{
                        backgroundColor: seat.swatch,
                        color: seat.id === 'w' || seat.id === 'l' ? '#181613' : '#F4F0E8',
                      }}
                    >
                      YOU
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#9C968C]">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-black/40 shrink-0"
                          style={{ backgroundColor: seat.swatch }}
                        />
                        <span className="truncate">
                          {seat.label} · {seat.positionLabel}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-[#F4F0E8] truncate mt-0.5">
                        You
                      </div>
                      <div className="text-[11px] text-[#81B64C] font-medium">Your Seat</div>
                    </div>
                  </div>
                );
              }

              return (
                <button
                  key={seat.id}
                  type="button"
                  onClick={() => {
                    setEditingFwSlot(seat.id);
                    setActiveTab('setup');
                  }}
                  className={`flex items-center gap-3 p-3 rounded-xl border text-left transition-colors ${
                    isEditing
                      ? 'bg-[#2A2621] border-[#C69C53]'
                      : 'bg-[#1D1B18] border-[#E8E4DC]/12 hover:border-[#E8E4DC]/25'
                  }`}
                >
                  <BotAvatar bot={seatBot} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#9C968C]">
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-black/40 shrink-0"
                        style={{ backgroundColor: seat.swatch }}
                      />
                      <span className="truncate">
                        {seat.label} · {seat.positionLabel}
                      </span>
                      {isEditing && <span className="text-[#C69C53] shrink-0">· Selecting</span>}
                    </div>
                    <div className="text-sm font-semibold text-[#F4F0E8] truncate mt-0.5">
                      {seatBot.name}
                    </div>
                    <div className="text-xs font-mono-tabular text-[#9C968C]">{seatBot.eloLabel}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : matchMode === 'human-vs-bot' ? (
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 pb-6 mb-6 border-b border-[#E8E4DC]/10">
          <div className="flex items-center gap-4 min-w-0">
            <BotAvatar bot={activeBot} size="lg" />
            <div className="min-w-0">
              <div className="text-xs text-[#9C968C] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span>Selected Opponent</span>
                <span aria-hidden="true">·</span>
                <span>{activeBot.eloLabel}</span>
                <span aria-hidden="true">·</span>
                <span style={{ color: activeVariant.accent }}>{activeVariant.shortName}</span>
                {activeModifierSummary && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('modifiers')}
                      className="text-[#C69C53] hover:text-[#E2BC72] underline-offset-2 hover:underline"
                    >
                      {modifiers.length} {modifiers.length === 1 ? 'Modifier' : 'Modifiers'}: {activeModifierSummary}
                    </button>
                  </>
                )}
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F0E8] tracking-tight">
                {activeBot.name}
              </h1>
              <p className="text-sm text-[#B8B1A6] mt-0.5 max-w-xl">{activeBot.description}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div
              className="flex items-center gap-1 p-1 rounded-lg bg-[#201E1B] border border-[#E8E4DC]/10"
              role="group"
              aria-label="Choose your color"
            >
              <button
                type="button"
                onClick={() => onSelectSide('w')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                  sideChoice === 'w'
                    ? 'bg-[#EFECE4] text-[#181614]'
                    : 'text-[#B8B1A6] hover:text-[#F4F0E8]'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-[#FAF8F2] border border-black/30" />
                White
              </button>
              <button
                type="button"
                onClick={() => onSelectSide('random')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                  sideChoice === 'random'
                    ? 'bg-[#C69C53] text-[#181614]'
                    : 'text-[#B8B1A6] hover:text-[#F4F0E8]'
                }`}
              >
                <Shuffle className="w-3 h-3" />
                Random
              </button>
              <button
                type="button"
                onClick={() => onSelectSide('b')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                  sideChoice === 'b'
                    ? 'bg-[#34302C] text-[#F4F0E8] ring-1 ring-[#E8E4DC]/25'
                    : 'text-[#B8B1A6] hover:text-[#F4F0E8]'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-[#1C1A17] border border-[#E8E4DC]/50" />
                Black
              </button>
            </div>

            <button
              type="button"
              onClick={() => onStartHumanMatch(activeBot.id, sideChoice, variant)}
              className="px-5 py-2.5 rounded-lg bg-[#81B64C] hover:bg-[#90C55B] text-[#141A0E] font-semibold text-sm flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-4 h-4 fill-current" />
              Play {activeBot.name}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 mb-6 border-b border-[#E8E4DC]/10">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1 min-w-0">
            {/* White Bot Slot */}
            <button
              type="button"
              onClick={() => {
                setEditingSlot('w');
                setActiveTab('setup');
              }}
              className={`flex-1 flex items-center gap-3 p-3 rounded-xl border text-left transition-colors ${
                editingSlot === 'w' && activeTab === 'setup'
                  ? 'bg-[#2A2621] border-[#C69C53]'
                  : 'bg-[#1D1B18] border-[#E8E4DC]/12 hover:border-[#E8E4DC]/25'
              }`}
            >
              <BotAvatar bot={whiteBot} size="md" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#9C968C]">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#FAF8F2] border border-black/30 shrink-0" />
                  <span>White Bot</span>
                  {editingSlot === 'w' && activeTab === 'setup' && (
                    <span className="text-[#C69C53]">· Selecting</span>
                  )}
                </div>
                <div className="text-base font-semibold text-[#F4F0E8] truncate mt-0.5">
                  {whiteBot.name}
                </div>
                <div className="text-xs font-mono-tabular text-[#9C968C]">{whiteBot.eloLabel}</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                const prevW = whiteBotId;
                onSelectWhiteBot(blackBotId);
                onSelectBlackBot(prevW);
              }}
              aria-label="Swap White and Black bots"
              title="Swap sides"
              className="self-center w-9 h-9 rounded-lg bg-[#24211D] hover:bg-[#312D28] border border-[#E8E4DC]/12 flex items-center justify-center text-[#B8B1A6] hover:text-[#F4F0E8] transition-colors shrink-0"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>

            {/* Black Bot Slot */}
            <button
              type="button"
              onClick={() => {
                setEditingSlot('b');
                setActiveTab('setup');
              }}
              className={`flex-1 flex items-center gap-3 p-3 rounded-xl border text-left transition-colors ${
                editingSlot === 'b' && activeTab === 'setup'
                  ? 'bg-[#2A2621] border-[#C69C53]'
                  : 'bg-[#1D1B18] border-[#E8E4DC]/12 hover:border-[#E8E4DC]/25'
              }`}
            >
              <BotAvatar bot={blackBot} size="md" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#9C968C]">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#1C1A17] border border-[#E8E4DC]/50 shrink-0" />
                  <span>Black Bot</span>
                  {editingSlot === 'b' && activeTab === 'setup' && (
                    <span className="text-[#C69C53]">· Selecting</span>
                  )}
                </div>
                <div className="text-base font-semibold text-[#F4F0E8] truncate mt-0.5">
                  {blackBot.name}
                </div>
                <div className="text-xs font-mono-tabular text-[#9C968C]">{blackBot.eloLabel}</div>
              </div>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onStartBotVsBotMatch(whiteBotId, blackBotId, variant)}
            className="px-5 py-3 rounded-lg bg-[#81B64C] hover:bg-[#90C55B] text-[#141A0E] font-semibold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-4 h-4 fill-current" />
            Start {activeVariant.shortName} Match
          </button>
        </div>
      )}

      {activeTab === 'modifiers' ? (
        <div>
          {/* Modifiers Overview Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
            <div>
              <h2 className="font-display text-xl font-semibold text-[#F4F0E8]">
                Rule Modifiers
              </h2>
              <p className="text-xs sm:text-sm text-[#9C968C] mt-0.5">
                Stack compatible twists onto{' '}
                <span className="font-semibold" style={{ color: activeVariant.accent }}>
                  {activeVariant.name}
                </span>
                . Incompatible combinations are locked automatically, and every bot adapts its engine to active modifiers.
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

                            <p className="text-xs font-medium text-[#CFC8BC] mt-1.5">
                              {mod.tagline}
                            </p>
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
      ) : (
        <>
          {/* Chess Variant Selector */}
          <section className="mb-7 pb-6 border-b border-[#E8E4DC]/10">
            <div className="flex items-baseline justify-between gap-3 mb-3">
              <div>
                <h2 className="font-display text-base sm:text-lg font-semibold text-[#F4F0E8]">
                  Chess Variant
                </h2>
                <p className="text-xs text-[#9C968C] mt-0.5">
                  Every bot adapts its search and playstyle to the rules of the selected variant.
                </p>
              </div>
              <span className="text-xs font-mono-tabular text-[#9C968C] shrink-0">
                {activeVariant.cols}×{activeVariant.rows} Board ·{' '}
                {activeVariant.playableSquares ?? activeVariant.cols * activeVariant.rows} sq
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
              {CHESS_VARIANTS.map((v) => {
                const selected = v.id === variant;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onSelectVariant(v.id)}
                    className={`text-left p-3 rounded-xl border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C69C53] ${
                      selected
                        ? 'bg-[#2A2621] border-[#C69C53]'
                        : 'bg-[#1D1B18] border-[#E8E4DC]/10 hover:bg-[#24211D] hover:border-[#E8E4DC]/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#F4F0E8] truncate">{v.name}</span>
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: v.accent }}
                      />
                    </div>
                    <p className="text-[11px] text-[#9C968C] mt-1 leading-snug">{v.tagline}</p>
                  </button>
                );
              })}
            </div>

            <p className="text-xs text-[#C7C0B5] mt-3 leading-relaxed">
              <span className="font-semibold text-[#F4F0E8]">{activeVariant.name}:</span>{' '}
              {activeVariant.rulesSummary}
            </p>
          </section>

          {/* Custom Prompt Bot Builder (100% Offline, No API Key) */}
          <section className="mb-8">
            <div className="flex items-baseline justify-between gap-3 mb-3.5">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#F4F0E8] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#C69C53]" />
                  <span>Custom Prompt Bot</span>
                </h2>
                <p className="text-xs text-[#9C968C] mt-0.5">
                  Describe any playstyle, Elo, piece rule, or move rating in plain English — runs 100% locally in your browser with no API key.
                </p>
              </div>
              <span className="text-xs font-mono-tabular text-[#9C968C] shrink-0">Offline Engine</span>
            </div>

            {(() => {
              const customMeta = getSelectionMeta('custom-ai');
              return (
                <div
                  className={`rounded-xl border p-4 sm:p-5 transition-colors ${
                    customMeta.isSelected
                      ? 'bg-[#26221D] border-[#C69C53]'
                      : 'bg-[#1D1B18] border-[#E8E4DC]/12'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E8E4DC]/10">
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <BotAvatar bot={customBotProfile} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <input
                            type="text"
                            value={customBotName}
                            onChange={(e) => onChangeCustomBotName(e.target.value)}
                            placeholder={customBotConfig.autoName}
                            aria-label="Custom bot name"
                            className="bg-transparent border-b border-[#E8E4DC]/15 focus:border-[#C69C53] text-sm font-semibold text-[#F4F0E8] placeholder:text-[#F4F0E8]/85 focus:outline-none py-0.5 w-44 sm:w-52"
                          />
                          <span
                            className="font-mono-tabular text-xs font-semibold"
                            style={{ color: customBotProfile.emblemAccent }}
                          >
                            {customBotProfile.eloLabel}
                          </span>
                          {customMeta.label && (
                            <span className="text-[11px] font-semibold text-[#C69C53]">
                              · {customMeta.label}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#9C968C] mt-0.5">
                          {customBotProfile.role} · Click name to rename or edit instructions below
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleCardClick('custom-ai')}
                      className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5 ${
                        customMeta.isSelected
                          ? 'bg-[#C69C53]/20 text-[#E6C37A] border border-[#C69C53]/50 hover:bg-[#C69C53]/28'
                          : 'bg-[#C69C53] hover:bg-[#D5AC65] text-[#161512]'
                      }`}
                    >
                      {customMeta.isSelected ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>
                            {isFourWay
                              ? `Assign to ${FOURWAY_SEAT_MAP[editingFwSlot].label}`
                              : matchMode === 'bot-vs-bot'
                                ? `Assign to ${editingSlot === 'w' ? 'White' : 'Black'}`
                                : 'Selected Opponent'}
                          </span>
                        </>
                      ) : (
                        <span>
                          {isFourWay
                            ? `Use as ${FOURWAY_SEAT_MAP[editingFwSlot].label} Bot`
                            : matchMode === 'bot-vs-bot'
                              ? `Use as ${editingSlot === 'w' ? 'White' : 'Black'} Bot`
                              : 'Select Custom Bot'}
                        </span>
                      )}
                    </button>
                  </div>

                  <div className="mt-4 space-y-3">
                    <div>
                      <label
                        htmlFor="custom-bot-prompt"
                        className="block text-[11px] font-medium text-[#B8B1A6] mb-1.5"
                      >
                        Behavior Instructions
                      </label>
                      <textarea
                        id="custom-bot-prompt"
                        rows={2}
                        value={customBotPrompt}
                        onChange={(e) => {
                          onChangeCustomBotPrompt(e.target.value);
                          if (!customMeta.isSelected) {
                            handleCardClick('custom-ai');
                          }
                        }}
                        placeholder="e.g. Play like a 3000 elo player who will protect their knights at all cost and always try deviously good knight plays and forks."
                        className="w-full rounded-lg bg-[#151310] border border-[#E8E4DC]/14 focus:border-[#C69C53] px-3 py-2.5 text-sm text-[#F4F0E8] placeholder:text-[#6E685F] focus:outline-none resize-none leading-relaxed"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-[#8E887E] mr-1">Try an example:</span>
                      {CUSTOM_BOT_PRESETS.map((preset) => {
                        const isActivePreset = customBotPrompt.trim() === preset.prompt.trim();
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              onChangeCustomBotPrompt(preset.prompt);
                              onChangeCustomBotName('');
                              handleCardClick('custom-ai');
                            }}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                              isActivePreset
                                ? 'bg-[#2E2922] border-[#C69C53]/60 text-[#F4F0E8]'
                                : 'bg-[#23201C] border-[#E8E4DC]/10 text-[#B8B1A6] hover:text-[#F4F0E8] hover:border-[#E8E4DC]/25'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="pt-2.5 border-t border-[#E8E4DC]/8 flex flex-wrap items-center gap-x-2 gap-y-1.5">
                      <span className="text-[11px] font-medium text-[#8E887E]">Active Directives:</span>
                      {customBotConfig.traits.map((trait) => (
                        <span
                          key={trait}
                          className="font-mono-tabular text-[11px] px-2 py-0.5 rounded bg-[#161512] border border-[#E8E4DC]/10 text-[#DDD6CA]"
                        >
                          {trait}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })()}
          </section>

          {/* Special Personalities (5 Extra Bots) */}
          <section>
            <div className="flex items-baseline justify-between mb-3.5">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#F4F0E8]">
                  Special Personalities
                </h2>
                <p className="text-xs text-[#9C968C] mt-0.5">
                  Five distinct playstyles engineered with tactical, aggressive, equilibrium, self-mate, and rule-breaking chaos.
                </p>
              </div>
              <span className="text-xs font-mono-tabular text-[#9C968C]">{SPECIAL_BOTS.length} Bots</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {SPECIAL_BOTS.map((bot) => {
                const meta = getSelectionMeta(bot.id);
                return (
                  <BotCard
                    key={bot.id}
                    bot={bot}
                    isSelected={meta.isSelected}
                    selectedLabel={meta.label}
                    onClick={() => handleCardClick(bot.id)}
                  />
                );
              })}
            </div>
          </section>

          {/* Standard Elo Ladder (7 Bots: 100 -> Stockfish 17) */}
          <section className="mt-8">
            <div className="flex items-baseline justify-between mb-3.5">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#F4F0E8]">
                  Standard Elo Ladder
                </h2>
                <p className="text-xs text-[#9C968C] mt-0.5">
                  Climb from a 100 Elo complete beginner all the way up to full-strength Stockfish 17.
                </p>
              </div>
              <span className="text-xs font-mono-tabular text-[#9C968C]">7 Bots</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {STANDARD_BOTS.map((bot) => {
                const meta = getSelectionMeta(bot.id);
                return (
                  <BotCard
                    key={bot.id}
                    bot={bot}
                    isSelected={meta.isSelected}
                    selectedLabel={meta.label}
                    onClick={() => handleCardClick(bot.id)}
                  />
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
