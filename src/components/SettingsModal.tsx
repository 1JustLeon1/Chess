import { useState } from 'react';
import {
  Award,
  BarChart2,
  Check,
  CircleDot,
  Clock,
  FastForward,
  Palette,
  RotateCcw,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { CHESS_COLORS, getAdjustedChessColor, getEvalBarColors } from '../data/colors';
import type { ChessColorId, GameSettings } from '../types/chess';
import { ChessPiece } from './ChessPiece';

interface SettingsModalProps {
  isOpen: boolean;
  settings: GameSettings;
  onUpdate: (patch: Partial<GameSettings>) => void;
  onClose: () => void;
}

type ColorTarget = 'whitePieceColor' | 'blackPieceColor' | 'whiteSquareColor' | 'blackSquareColor';

const COLOR_TARGETS: Array<{ key: ColorTarget; label: string; shortLabel: string }> = [
  { key: 'whitePieceColor', label: 'White Pieces', shortLabel: 'White Pieces' },
  { key: 'blackPieceColor', label: 'Black Pieces', shortLabel: 'Black Pieces' },
  { key: 'whiteSquareColor', label: 'White Squares', shortLabel: 'White Squares' },
  { key: 'blackSquareColor', label: 'Black Squares', shortLabel: 'Black Squares' },
];

function formatBotDelayLabel(sec: number): string {
  if (sec <= 0) return 'Instant';
  if (sec >= 10) return '10s';
  const low = Math.max(0.2, sec - 0.5);
  const high = Math.min(10, sec + 0.5);
  const fmt = (v: number) => (Number.isInteger(v) ? `${v}` : v.toFixed(1));
  return `${fmt(low)}–${fmt(high)}s`;
}

interface ToggleRowProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}

function ToggleRow({ icon, title, description, checked, onToggle }: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 border-b border-[#E8E4DC]/8 last:border-b-0">
      <div className="flex items-start gap-3.5 min-w-0">
        <div className="mt-0.5 text-[#C69C53] shrink-0">{icon}</div>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[#EFECE4]">{title}</div>
          <p className="text-xs text-[#9C968C] mt-0.5 leading-relaxed">{description}</p>
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        onClick={onToggle}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C69C53] ${
          checked ? 'bg-[#81B64C]' : 'bg-[#3A3530]'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-[#FAF8F2] shadow-sm transition-transform duration-200 ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsModal({ isOpen, settings, onUpdate, onClose }: SettingsModalProps) {
  const [activeTarget, setActiveTarget] = useState<ColorTarget>('whitePieceColor');

  if (!isOpen) return null;

  const brightness = settings.colorBrightness ?? 100;
  const selectedColorId = settings[activeTarget];
  const lightSq = getAdjustedChessColor(settings.whiteSquareColor, 'white', brightness);
  const darkSq = getAdjustedChessColor(settings.blackSquareColor, 'black', brightness);
  const evalPalette = getEvalBarColors({
    whitePieceColor: settings.whitePieceColor,
    blackPieceColor: settings.blackPieceColor,
    whiteSquareColor: settings.whiteSquareColor,
    blackSquareColor: settings.blackSquareColor,
    colorBrightness: brightness,
  });

  const handleResetColors = () => {
    onUpdate({
      whitePieceColor: 'white',
      blackPieceColor: 'black',
      whiteSquareColor: 'white',
      blackSquareColor: 'black',
      colorBrightness: 100,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[#201E1B] border border-[#E8E4DC]/12 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E8E4DC]/10 shrink-0">
          <div>
            <h2 id="settings-modal-title" className="font-display text-xl font-semibold text-[#F4F0E8]">
              Game Settings
            </h2>
            <p className="text-xs text-[#9C968C] mt-0.5">
              Customize board assists, bot speed, audio, move ratings, and piece/square colors.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#9C968C] hover:text-[#F4F0E8] hover:bg-[#2C2925] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 py-2 overflow-y-auto arena-scroll flex-1">
          <ToggleRow
            icon={settings.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            title="Sound Effects"
            description="Play wooden piece taps, captures, checks, castling, and game-over chimes."
            checked={settings.soundEnabled}
            onToggle={() => onUpdate({ soundEnabled: !settings.soundEnabled })}
          />

          <ToggleRow
            icon={<CircleDot className="w-4 h-4" />}
            title="Show Legal Moves"
            description="Display destination dots and capture rings for every legal move when you click a piece."
            checked={settings.showLegalMoves}
            onToggle={() => onUpdate({ showLegalMoves: !settings.showLegalMoves })}
          />

          <ToggleRow
            icon={<FastForward className="w-4 h-4" />}
            title="Allow Premoves"
            description="Queue your next move during the bot's turn for instant execution. Right-click board to cancel."
            checked={settings.allowPremoves}
            onToggle={() => onUpdate({ allowPremoves: !settings.allowPremoves })}
          />

          <ToggleRow
            icon={<BarChart2 className="w-4 h-4" />}
            title="Move Evaluation Bar"
            description="Show the vertical engine advantage bar matched to your selected colors."
            checked={settings.showEvalBar}
            onToggle={() => onUpdate({ showEvalBar: !settings.showEvalBar })}
          />

          <ToggleRow
            icon={<Award className="w-4 h-4" />}
            title="Show Move Ratings"
            description="Classify every move live and expand move explanations in the notation panel."
            checked={settings.showMoveRatings}
            onToggle={() => onUpdate({ showMoveRatings: !settings.showMoveRatings })}
          />

          {/* Bot Move Time Slider (0s Instant -> 10s, default 2-3s) */}
          <div className="py-3.5 border-b border-[#E8E4DC]/8">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="mt-0.5 text-[#C69C53] shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#EFECE4]">Bot Move Time</div>
                  <p className="text-xs text-[#9C968C] mt-0.5 leading-relaxed">
                    Control how long bots think before playing — from instant on the far left to 10 seconds on the far right.
                  </p>
                </div>
              </div>
              <span className="font-mono-tabular text-xs font-semibold text-[#C69C53] bg-[#29251F] border border-[#C69C53]/30 px-2 py-0.5 rounded-md whitespace-nowrap shrink-0">
                {formatBotDelayLabel(settings.botMoveDelaySec)}
              </span>
            </div>

            <div className="mt-3 pl-7">
              <input
                type="range"
                aria-label="Bot Move Time"
                min={0}
                max={10}
                step={0.5}
                value={settings.botMoveDelaySec}
                onChange={(e) => onUpdate({ botMoveDelaySec: parseFloat(e.target.value) })}
                className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-[#34302A] accent-[#C69C53]"
              />
              <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#8A847A] mt-1.5">
                <span>Fastest</span>
                <span>2–3s (Default)</span>
                <span>10s</span>
              </div>
            </div>
          </div>

          {/* Piece & Board Colors Studio (21 colors x 4 targets + Brightness + EvalBar match) */}
          <div className="py-4">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2.5">
                <Palette className="w-4 h-4 text-[#C69C53] shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-[#EFECE4]">Piece, Board & Eval Bar Colors</div>
                  <p className="text-xs text-[#9C968C]">
                    Customize White & Black pieces, squares, and overall color brightness.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleResetColors}
                className="px-2.5 py-1.5 rounded-lg bg-[#282521] hover:bg-[#34302B] text-xs font-medium text-[#D8D2C5] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>

            {/* Live EvalBar + 2x2 Board & Piece Preview + 4 Target Selectors */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5 mb-3.5">
              {/* Live Mini Eval Bar + 2x2 Board Preview */}
              <div className="flex items-stretch gap-1.5 self-center shrink-0">
                <div
                  className="w-4 h-24 rounded-md overflow-hidden border border-[#E8E4DC]/18 flex flex-col"
                  aria-label="Evaluation bar color preview"
                  title="Evaluation bar matches your selected colors"
                >
                  <div className="h-[42%]" style={{ backgroundColor: evalPalette.blackFill }} />
                  <div className="h-[58%]" style={{ backgroundColor: evalPalette.whiteFill }} />
                </div>

                <div
                  className="w-24 h-24 rounded-lg overflow-hidden grid grid-cols-2 grid-rows-2 border border-[#E8E4DC]/16"
                  aria-label="Live board and piece color preview"
                >
                  <div
                    className="flex items-center justify-center p-1"
                    style={{ backgroundColor: lightSq.squareFill }}
                  >
                    <ChessPiece
                      type="q"
                      color="b"
                      colorId={settings.blackPieceColor}
                      brightness={brightness}
                    />
                  </div>
                  <div
                    className="flex items-center justify-center p-1"
                    style={{ backgroundColor: darkSq.squareFill }}
                  >
                    <ChessPiece
                      type="n"
                      color="w"
                      colorId={settings.whitePieceColor}
                      brightness={brightness}
                    />
                  </div>
                  <div
                    className="flex items-center justify-center p-1"
                    style={{ backgroundColor: darkSq.squareFill }}
                  >
                    <ChessPiece
                      type="k"
                      color="b"
                      colorId={settings.blackPieceColor}
                      brightness={brightness}
                    />
                  </div>
                  <div
                    className="flex items-center justify-center p-1"
                    style={{ backgroundColor: lightSq.squareFill }}
                  >
                    <ChessPiece
                      type="r"
                      color="w"
                      colorId={settings.whitePieceColor}
                      brightness={brightness}
                    />
                  </div>
                </div>
              </div>

              {/* 4 Target Buttons */}
              <div className="grid grid-cols-2 gap-2 flex-1">
                {COLOR_TARGETS.map((target) => {
                  const isActive = activeTarget === target.key;
                  const currentColor = getAdjustedChessColor(
                    settings[target.key],
                    target.key.startsWith('white') ? 'white' : 'black',
                    brightness,
                  );
                  return (
                    <button
                      key={target.key}
                      type="button"
                      onClick={() => setActiveTarget(target.key)}
                      className={`px-3 py-2 rounded-xl border text-left transition-colors flex items-center gap-2.5 ${
                        isActive
                          ? 'bg-[#2B2722] border-[#C69C53]'
                          : 'bg-[#191714] border-[#E8E4DC]/10 hover:border-[#E8E4DC]/24'
                      }`}
                    >
                      <span
                        className="w-5 h-5 rounded-md border border-white/20 shrink-0"
                        style={{ backgroundColor: currentColor.swatch }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F4F0E8] truncate">
                          {target.shortLabel}
                        </div>
                        <div className="text-[11px] text-[#9C968C] truncate">
                          {currentColor.label}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Color Brightness Slider */}
            <div className="mb-3.5 px-3 py-2.5 rounded-xl bg-[#191714] border border-[#E8E4DC]/10">
              <div className="flex items-center justify-between gap-3 mb-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#EFECE4]">
                  <Sun className="w-3.5 h-3.5 text-[#C69C53]" />
                  <span>Color Brightness</span>
                </div>
                <span className="font-mono-tabular text-xs font-semibold text-[#C69C53]">
                  {brightness}%
                </span>
              </div>
              <input
                type="range"
                aria-label="Color Brightness"
                min={50}
                max={150}
                step={5}
                value={brightness}
                onChange={(e) => onUpdate({ colorBrightness: parseInt(e.target.value, 10) })}
                className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-[#34302A] accent-[#C69C53]"
              />
              <div className="flex items-center justify-between text-[10px] font-mono-tabular text-[#8A847A] mt-1">
                <span>Darker (50%)</span>
                <span>Default (100%)</span>
                <span>Brighter (150%)</span>
              </div>
            </div>

            {/* 21-Color Swatch Grid */}
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
              {CHESS_COLORS.map((baseColor) => {
                const color = getAdjustedChessColor(baseColor.id, baseColor.id, brightness);
                const isSelected = selectedColorId === baseColor.id;
                return (
                  <button
                    key={baseColor.id}
                    type="button"
                    onClick={() => onUpdate({ [activeTarget]: baseColor.id as ChessColorId })}
                    className={`px-2.5 py-2 rounded-lg border text-left flex items-center gap-2 transition-colors ${
                      isSelected
                        ? 'bg-[#2C2822] border-[#C69C53] text-[#FAF8F2]'
                        : 'bg-[#181613] border-[#E8E4DC]/8 text-[#C8C2B7] hover:border-[#E8E4DC]/22 hover:text-[#F4F0E8]'
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-full border border-white/25 shrink-0 flex items-center justify-center"
                      style={{ backgroundColor: color.swatch }}
                    >
                      {isSelected && (
                        <Check
                          className="w-2.5 h-2.5"
                          strokeWidth={3}
                          style={{ color: color.needsLightHalo ? '#FAF8F2' : '#181614' }}
                        />
                      )}
                    </span>
                    <span className="text-xs font-medium truncate">{baseColor.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="px-6 py-3.5 bg-[#1B1916] border-t border-[#E8E4DC]/8 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-lg text-sm font-semibold bg-[#C69C53] text-[#161512] hover:bg-[#D5AC65] transition-colors whitespace-nowrap"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

