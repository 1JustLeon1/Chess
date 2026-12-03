import type { Color, PieceSymbol } from 'chess.js';
import { Crown, Eraser, Grid3X3, Move, Play, Trash2 } from 'lucide-react';
import { CUSTOM_EMPTY_FEN, STANDARD_INITIAL_FEN } from '../data/variants';
import { CUSTOM_KINGS_ONLY_FEN, type CustomBoardValidation } from '../engine/customBoard';
import type { ChessColorId, CustomEditorTool, MatchMode } from '../types/chess';
import { ChessPiece } from './ChessPiece';

interface CustomBoardEditorProps {
  tool: CustomEditorTool;
  turn: Color;
  matchMode: MatchMode;
  validation: CustomBoardValidation;
  whitePieceColor: ChessColorId;
  blackPieceColor: ChessColorId;
  colorBrightness: number;
  onSelectTool: (tool: CustomEditorTool) => void;
  onChangeTurn: (turn: Color) => void;
  onLoadPresetFen: (fen: string) => void;
  onStartMatch: () => void;
}

const PIECE_ORDER: Array<{ piece: PieceSymbol; label: string }> = [
  { piece: 'k', label: 'King' },
  { piece: 'q', label: 'Queen' },
  { piece: 'r', label: 'Rook' },
  { piece: 'b', label: 'Bishop' },
  { piece: 'n', label: 'Knight' },
  { piece: 'p', label: 'Pawn' },
];

export function CustomBoardEditor({
  tool,
  turn,
  matchMode,
  validation,
  whitePieceColor,
  blackPieceColor,
  colorBrightness,
  onSelectTool,
  onChangeTurn,
  onLoadPresetFen,
  onStartMatch,
}: CustomBoardEditorProps) {
  const isPieceActive = (color: Color, piece: PieceSymbol) =>
    tool.kind === 'place' && tool.color === color && tool.piece === piece;

  const matDiff = validation.wMat - validation.bMat;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto arena-scroll px-4 py-3.5 space-y-4">
      {/* Header + Live Material Summary */}
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[#F4F0E8]">Board Editor</h2>
          <p className="text-[11px] text-[#9C968C] mt-0.5">
            Click or drag on squares to place · Right-click to erase
          </p>
        </div>
        <span className="font-mono-tabular text-[11px] text-[#B8B1A6] shrink-0">
          {validation.wPieces}W vs {validation.bPieces}B
          {matDiff !== 0 ? ` (${matDiff > 0 ? '+' : ''}${matDiff})` : ''}
        </span>
      </div>

      {/* White Piece Palette */}
      <div>
        <div className="text-[11px] font-medium text-[#9C968C] mb-1.5 flex items-center justify-between">
          <span>White Pieces</span>
          <span className="font-mono-tabular text-[#7D776E]">{validation.wMat} pts</span>
        </div>
        <div className="grid grid-cols-6 gap-1.5">
          {PIECE_ORDER.map(({ piece, label }) => {
            const active = isPieceActive('w', piece);
            return (
              <button
                key={`w-${piece}`}
                type="button"
                onClick={() => onSelectTool({ kind: 'place', color: 'w', piece })}
                title={`Place White ${label}`}
                aria-label={`Place White ${label}`}
                aria-pressed={active}
                className={`aspect-square rounded-lg border flex items-center justify-center p-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C69C53] ${
                  active
                    ? 'bg-[#2E2921] border-[#C69C53] ring-1 ring-[#C69C53]/50'
                    : 'bg-[#25221E] border-[#E8E4DC]/12 hover:bg-[#2E2A25] hover:border-[#E8E4DC]/25'
                }`}
              >
                <div className="w-full h-full">
                  <ChessPiece
                    type={piece}
                    color="w"
                    colorId={whitePieceColor}
                    brightness={colorBrightness}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Black Piece Palette */}
      <div>
        <div className="text-[11px] font-medium text-[#9C968C] mb-1.5 flex items-center justify-between">
          <span>Black Pieces</span>
          <span className="font-mono-tabular text-[#7D776E]">{validation.bMat} pts</span>
        </div>
        <div className="grid grid-cols-6 gap-1.5">
          {PIECE_ORDER.map(({ piece, label }) => {
            const active = isPieceActive('b', piece);
            return (
              <button
                key={`b-${piece}`}
                type="button"
                onClick={() => onSelectTool({ kind: 'place', color: 'b', piece })}
                title={`Place Black ${label}`}
                aria-label={`Place Black ${label}`}
                aria-pressed={active}
                className={`aspect-square rounded-lg border flex items-center justify-center p-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C69C53] ${
                  active
                    ? 'bg-[#2E2921] border-[#C69C53] ring-1 ring-[#C69C53]/50'
                    : 'bg-[#25221E] border-[#E8E4DC]/12 hover:bg-[#2E2A25] hover:border-[#E8E4DC]/25'
                }`}
              >
                <div className="w-full h-full">
                  <ChessPiece
                    type={piece}
                    color="b"
                    colorId={blackPieceColor}
                    brightness={colorBrightness}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Editor Tools + Quick Board Presets */}
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onSelectTool({ kind: 'move' })}
            aria-pressed={tool.kind === 'move'}
            className={`py-2 px-3 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
              tool.kind === 'move'
                ? 'bg-[#2E2921] border-[#C69C53] text-[#F4F0E8]'
                : 'bg-[#24211D] border-[#E8E4DC]/12 text-[#B8B1A6] hover:text-[#F4F0E8] hover:border-[#E8E4DC]/24'
            }`}
          >
            <Move className="w-3.5 h-3.5" />
            <span>Move Piece</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectTool({ kind: 'erase' })}
            aria-pressed={tool.kind === 'erase'}
            className={`py-2 px-3 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
              tool.kind === 'erase'
                ? 'bg-[#352321] border-[#D97757] text-[#F7CFC4]'
                : 'bg-[#24211D] border-[#E8E4DC]/12 text-[#B8B1A6] hover:text-[#F4F0E8] hover:border-[#E8E4DC]/24'
            }`}
          >
            <Eraser className="w-3.5 h-3.5" />
            <span>Eraser</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => onLoadPresetFen(CUSTOM_EMPTY_FEN)}
            className="py-1.5 px-2 rounded-lg bg-[#24211D] hover:bg-[#2F2B26] border border-[#E8E4DC]/10 text-[11px] font-medium text-[#CFC8BC] flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3 h-3 text-[#9C968C]" />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={() => onLoadPresetFen(CUSTOM_KINGS_ONLY_FEN)}
            className="py-1.5 px-2 rounded-lg bg-[#24211D] hover:bg-[#2F2B26] border border-[#E8E4DC]/10 text-[11px] font-medium text-[#CFC8BC] flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
          >
            <Crown className="w-3 h-3 text-[#C69C53]" />
            <span>Kings</span>
          </button>
          <button
            type="button"
            onClick={() => onLoadPresetFen(STANDARD_INITIAL_FEN)}
            className="py-1.5 px-2 rounded-lg bg-[#24211D] hover:bg-[#2F2B26] border border-[#E8E4DC]/10 text-[11px] font-medium text-[#CFC8BC] flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
          >
            <Grid3X3 className="w-3 h-3 text-[#9C968C]" />
            <span>Standard</span>
          </button>
        </div>
      </div>

      {/* First Turn Selector */}
      <div>
        <div className="text-[11px] font-medium text-[#9C968C] mb-1.5">First Move</div>
        <div
          className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#161512] border border-[#E8E4DC]/10"
          role="group"
          aria-label="Side to move first"
        >
          <button
            type="button"
            onClick={() => onChangeTurn('w')}
            className={`py-1.5 px-3 rounded-md text-xs font-medium transition-colors ${
              turn === 'w'
                ? 'bg-[#EFECE4] text-[#181614] font-semibold'
                : 'text-[#9C968C] hover:text-[#F4F0E8]'
            }`}
          >
            White to move
          </button>
          <button
            type="button"
            onClick={() => onChangeTurn('b')}
            className={`py-1.5 px-3 rounded-md text-xs font-medium transition-colors ${
              turn === 'b'
                ? 'bg-[#34302C] text-[#F4F0E8] font-semibold ring-1 ring-[#E8E4DC]/20'
                : 'text-[#9C968C] hover:text-[#F4F0E8]'
            }`}
          >
            Black to move
          </button>
        </div>
      </div>

      {/* Validation Status + Start CTA */}
      <div className="pt-2 border-t border-[#E8E4DC]/10 space-y-2.5">
        {validation.error ? (
          <p className="text-xs text-[#E29A85] leading-snug">{validation.error}</p>
        ) : (
          <p className="text-xs text-[#9C968C] leading-snug">
            Position ready — {turn === 'w' ? 'White' : 'Black'} moves first.
          </p>
        )}

        <button
          type="button"
          disabled={!validation.valid}
          onClick={onStartMatch}
          className="w-full py-2.5 px-4 rounded-lg bg-[#81B64C] hover:bg-[#90C55B] disabled:bg-[#2B2823] disabled:text-[#6F6A62] disabled:cursor-not-allowed text-[#141A0E] text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
        >
          <Play className="w-4 h-4 fill-current" />
          <span>{matchMode === 'bot-vs-bot' ? 'Start Bot Match' : 'Start Custom Match'}</span>
        </button>
      </div>
    </div>
  );
}
