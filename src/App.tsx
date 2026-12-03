import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Color } from 'chess.js';
import {
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Flag,
  FlipVertical2,
  Maximize2,
  Minimize2,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Swords,
  Undo2,
  X,
} from 'lucide-react';
import { BOT_MAP, BOT_PROFILES, CLASSIFICATION_META } from './data/bots';
import { FOURWAY_SEATS, FOURWAY_SEAT_MAP, getFourWayPiecePalette } from './data/colors';
import {
  MODIFIER_MAP,
  sanitizeModifiersForVariant,
  toggleModifierSafely,
} from './data/modifiers';
import {
  CHESS_VARIANTS,
  CUSTOM_EMPTY_FEN,
  STANDARD_INITIAL_FEN,
  VARIANT_MAP,
  createInitialFenForVariant,
} from './data/variants';
import {
  applyCustomEditorSquare,
  moveCustomEditorPiece,
  setCustomFenTurn,
  validateCustomBoard,
} from './engine/customBoard';
import { engineClient } from './engine/engineClient';
import {
  applyVariantMoveByUci,
  computeVariantMaterial,
  evaluateVariantGameOver,
  findMatchingLegalUci,
  getFourWayTurnFromFen,
  getTurnFromFen,
  parseVariantBoard,
} from './engine/gameSession';
import { getOpeningNameForFen } from './engine/openings';
import type {
  AnyPieceSymbol,
  BoardSquare,
  BotId,
  BotMoveResponse,
  BotPredictedPremove,
  BotProfile,
  ChessVariant,
  CustomEditorTool,
  EvalScore,
  FourWayColor,
  FourWaySeatBots,
  FourWaySideChoice,
  GameModifierId,
  GameOverState,
  GameSettings,
  MatchMode,
  MoveRecord,
  PlaySideChoice,
  Premove,
} from './types/chess';
import { soundEngine } from './utils/sound';
import { BotAvatar } from './components/BotAvatar';
import { BotSelector, type SetupTab } from './components/BotSelector';
import { ChessBoard } from './components/ChessBoard';
import { ChessPiece } from './components/ChessPiece';
import { CustomBoardEditor } from './components/CustomBoardEditor';
import { EvalBar } from './components/EvalBar';
import { GameOverModal } from './components/GameOverModal';
import { MoveBadge } from './components/MoveBadge';
import { OnlineGameArena } from './components/OnlineGameArena';
import { OnlineLobby } from './components/OnlineLobby';
import { SettingsModal } from './components/SettingsModal';
import { useMultiplayer } from './hooks/useMultiplayer';

const SETTINGS_STORAGE_KEY = 'grandmaster-arena-settings-v1';

const DEFAULT_SETTINGS: GameSettings = {
  soundEnabled: true,
  showLegalMoves: true,
  allowPremoves: true,
  showEvalBar: true,
  showMoveRatings: true,
  botMoveDelaySec: 2.5,
  whitePieceColor: 'white',
  blackPieceColor: 'black',
  whiteSquareColor: 'white',
  blackSquareColor: 'black',
  colorBrightness: 100,
};

const DROP_PIECE_LABEL: Record<string, string> = {
  u: 'Horse',
  w: 'Wazir',
  f: 'Fers',
  p: 'Pawn',
};

const DEFAULT_FOURWAY_BOTS: FourWaySeatBots = {
  w: 'mr-brilliant',
  l: 'stockfish',
  b: 'the-sinister',
  d: 'elo-2000',
};

const FOURWAY_CW_ORDER: FourWayColor[] = ['w', 'l', 'b', 'd'];

function initialEvalForVariant(v: ChessVariant): EvalScore {
  if (v === 'fourway') {
    return { cp: 0, mate: null, fourWayShares: { w: 25, l: 25, b: 25, d: 25 } };
  }
  return { cp: v === 'tinyhouse' || v === 'custom' ? 0 : 15, mate: null };
}

function computeBotDelayMs(delaySec: number, jitterRatio: number): number {
  if (delaySec <= 0) return 0;
  if (delaySec >= 10) return 10000;
  const minMs = Math.max(200, Math.round((delaySec - 0.5) * 1000));
  const maxMs = Math.min(10000, Math.round((delaySec + 0.5) * 1000));
  return Math.round(minMs + jitterRatio * (maxMs - minMs));
}

function formatEvalShort(ev: EvalScore): string {
  if (ev.mate !== null) {
    if (ev.mate === 0) return ev.cp > 0 ? '1-0' : '0-1';
    return `${ev.mate > 0 ? '+' : '-'}M${Math.abs(ev.mate)}`;
  }
  const v = ev.cp / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
}

function loadInitialSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    const migratedDelay =
      typeof parsed.botMoveDelaySec === 'number'
        ? Math.max(0, Math.min(10, parsed.botMoveDelaySec))
        : parsed.fastBotMoves === true
          ? 0
          : DEFAULT_SETTINGS.botMoveDelaySec;
    const migratedBrightness =
      typeof parsed.colorBrightness === 'number'
        ? Math.max(50, Math.min(150, parsed.colorBrightness))
        : DEFAULT_SETTINGS.colorBrightness;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      botMoveDelaySec: migratedDelay,
      colorBrightness: migratedBrightness,
      whitePieceColor: parsed.whitePieceColor ?? DEFAULT_SETTINGS.whitePieceColor,
      blackPieceColor: parsed.blackPieceColor ?? DEFAULT_SETTINGS.blackPieceColor,
      whiteSquareColor: parsed.whiteSquareColor ?? DEFAULT_SETTINGS.whiteSquareColor,
      blackSquareColor: parsed.blackSquareColor ?? DEFAULT_SETTINGS.blackSquareColor,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function groupPocketPieces(pocket: AnyPieceSymbol[]): Array<{ type: AnyPieceSymbol; count: number }> {
  const order: AnyPieceSymbol[] = ['u', 'w', 'f', 'p'];
  const counts = new Map<AnyPieceSymbol, number>();
  for (const p of pocket) {
    counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  return order
    .filter((t) => (counts.get(t) ?? 0) > 0)
    .map((t) => ({ type: t, count: counts.get(t)! }));
}

function initialSubMovesFor(mods: GameModifierId[]): number {
  return mods.includes('double-move') ? 2 : 1;
}

export default function App() {
  const [activeView, setActiveView] = useState<'play' | 'opponents' | 'online'>('play');
  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(null);
  const [setupTab, setSetupTab] = useState<SetupTab>('setup');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<GameSettings>(loadInitialSettings);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const mp = useMultiplayer(activeView === 'online');

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const join = params.get('join');
      if (join) {
        const cleaned = join.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        if (cleaned.length === 6) {
          setPendingJoinCode(cleaned);
          setActiveView('online');
        }
        params.delete('join');
        const nextSearch = params.toString();
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
      }
    } catch {
      // Ignore URL parsing errors
    }
  }, []);

  // Match setup state
  const [matchMode, setMatchMode] = useState<MatchMode>('human-vs-bot');
  const [variant, setVariant] = useState<ChessVariant>('standard');
  const variantRef = useRef<ChessVariant>('standard');
  const [modifiers, setModifiers] = useState<GameModifierId[]>([]);
  const modifiersRef = useRef<GameModifierId[]>([]);
  const [subMovesLeft, setSubMovesLeft] = useState<number>(1);
  const subMovesLeftRef = useRef<number>(1);
  const [coinFlipNotice, setCoinFlipNotice] = useState<string | null>(null);
  const [botId, setBotId] = useState<BotId>('elo-1000');
  const [whiteBotId, setWhiteBotId] = useState<BotId>('mr-brilliant');
  const [blackBotId, setBlackBotId] = useState<BotId>('the-sinister');
  const [fourWayBots, setFourWayBots] = useState<FourWaySeatBots>(DEFAULT_FOURWAY_BOTS);
  const [fourWaySideChoice, setFourWaySideChoice] = useState<FourWaySideChoice>('w');
  const [fourWayPlayerColor, setFourWayPlayerColor] = useState<FourWayColor>('w');
  const [fourWayOrientation, setFourWayOrientation] = useState<FourWayColor>('w');
  const [botMatchPaused, setBotMatchPaused] = useState(false);
  const [sideChoice, setSideChoice] = useState<PlaySideChoice>('w');
  const [playerColor, setPlayerColor] = useState<Color>('w');
  const [orientation, setOrientation] = useState<Color>('w');

  // Core game state (variant-native, zero chess.js runtime coupling)
  const sessionRef = useRef<number>(1);
  const botTimerRef = useRef<number | null>(null);
  const pendingBotMoveRef = useRef<{
    startedAt: number;
    jitterRatio: number;
    execute: () => void;
  } | null>(null);
  const botMoveDelaySecRef = useRef<number>(settings.botMoveDelaySec);
  const movesRef = useRef<MoveRecord[]>([]);
  const [initialFen, setInitialFen] = useState<string>(STANDARD_INITIAL_FEN);
  const initialFenRef = useRef<string>(STANDARD_INITIAL_FEN);
  const [liveFen, setLiveFen] = useState<string>(STANDARD_INITIAL_FEN);
  const liveFenRef = useRef<string>(STANDARD_INITIAL_FEN);
  const [moves, setMoves] = useState<MoveRecord[]>([]);
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [explanationExpanded, setExplanationExpanded] = useState<boolean>(false);
  const [evalScore, setEvalScore] = useState<EvalScore>({ cp: 15, mate: null });
  const evalScoreRef = useRef<EvalScore>({ cp: 15, mate: null });
  const [botThinking, setBotThinking] = useState(false);
  const [premove, setPremove] = useState<Premove | null>(null);
  const premoveRef = useRef<Premove | null>(null);
  const [selectedDropPiece, setSelectedDropPiece] = useState<AnyPieceSymbol | null>(null);
  const [gameOver, setGameOver] = useState<GameOverState | null>(null);
  const [gameOverDismissed, setGameOverDismissed] = useState(false);

  // Custom Chess board editor state
  const [isCustomEditing, setIsCustomEditing] = useState(false);
  const isCustomEditingRef = useRef(false);
  const [customEditorTool, setCustomEditorTool] = useState<CustomEditorTool>({
    kind: 'place',
    color: 'w',
    piece: 'q',
  });
  const savedCustomFenRef = useRef<string>(CUSTOM_EMPTY_FEN);

  const moveListContainerRef = useRef<HTMLDivElement>(null);
  const botPremovesRef = useRef<Partial<Record<FourWayColor, BotPredictedPremove>>>({});

  const resolveBotProfile = useCallback((id: BotId) => BOT_MAP[id], []);

  const activeBot = resolveBotProfile(botId);
  const whiteBot = resolveBotProfile(whiteBotId);
  const blackBot = resolveBotProfile(blackBotId);
  const fourWayBotProfiles = useMemo<Record<FourWayColor, BotProfile>>(
    () => ({
      w: resolveBotProfile(fourWayBots.w),
      l: resolveBotProfile(fourWayBots.l),
      b: resolveBotProfile(fourWayBots.b),
      d: resolveBotProfile(fourWayBots.d),
    }),
    [fourWayBots, resolveBotProfile],
  );
  const activeVariant = VARIANT_MAP[variant];

  const clearBotTimer = useCallback(() => {
    if (botTimerRef.current !== null) {
      window.clearTimeout(botTimerRef.current);
      botTimerRef.current = null;
    }
    pendingBotMoveRef.current = null;
  }, []);

  // Keep refs & sound engine synced; dynamically reschedule any waiting bot move when slider changes
  useEffect(() => {
    soundEngine.setEnabled(settings.soundEnabled);
    botMoveDelaySecRef.current = settings.botMoveDelaySec;
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }

    if (pendingBotMoveRef.current) {
      const pending = pendingBotMoveRef.current;
      const newTargetMs = computeBotDelayMs(settings.botMoveDelaySec, pending.jitterRatio);
      const elapsed = performance.now() - pending.startedAt;
      const remaining = Math.max(0, newTargetMs - elapsed);
      if (botTimerRef.current !== null) {
        window.clearTimeout(botTimerRef.current);
        botTimerRef.current = null;
      }
      if (remaining <= 10) {
        pendingBotMoveRef.current = null;
        pending.execute();
      } else {
        botTimerRef.current = window.setTimeout(pending.execute, remaining);
      }
    }
  }, [settings]);

  useEffect(() => {
    variantRef.current = variant;
  }, [variant]);

  useEffect(() => {
    modifiersRef.current = modifiers;
  }, [modifiers]);

  useEffect(() => {
    subMovesLeftRef.current = subMovesLeft;
  }, [subMovesLeft]);

  useEffect(() => {
    isCustomEditingRef.current = isCustomEditing;
  }, [isCustomEditing]);

  useEffect(() => {
    initialFenRef.current = initialFen;
  }, [initialFen]);

  useEffect(() => {
    liveFenRef.current = liveFen;
  }, [liveFen]);

  useEffect(() => {
    movesRef.current = moves;
  }, [moves]);

  useEffect(() => {
    premoveRef.current = premove;
  }, [premove]);

  useEffect(() => {
    evalScoreRef.current = evalScore;
  }, [evalScore]);

  useEffect(() => {
    if (!settings.allowPremoves && premove) {
      setPremove(null);
    }
  }, [settings.allowPremoves, premove]);

  // Scroll only inside the move list container (never scroll the mobile page viewport!)
  useEffect(() => {
    const el = moveListContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [moves.length]);

  useEffect(() => {
    return () => clearBotTimer();
  }, [clearBotTimer]);

  // Sync with browser native Fullscreen API when exited via browser Escape
  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const enterFullscreen = useCallback(() => {
    setActiveView('play');
    setIsFullscreen(true);
    try {
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } catch {
      // Fullscreen API may be restricted inside sandboxed iframe; fixed full-viewport mode still works
    }
  }, []);

  const exitFullscreen = useCallback(() => {
    setIsFullscreen(false);
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {
      // Ignore exit errors
    }
  }, []);

  const updateSettings = useCallback((patch: Partial<GameSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const playMoveAudio = useCallback(
    (
      move: { captured?: string; san: string; promotion?: string; isDrop?: boolean },
      isCheck: boolean,
      isOver: boolean,
    ) => {
      if (isOver) {
        soundEngine.play('gameOver');
      } else if (isCheck) {
        soundEngine.play('check');
      } else if (move.promotion) {
        soundEngine.play('promote');
      } else if (move.san.startsWith('O-O')) {
        soundEngine.play('castle');
      } else if (move.captured) {
        soundEngine.play('capture');
      } else {
        soundEngine.play('move');
      }
    },
    [],
  );

  // Commit a variant-legal UCI move (player or bot) and kick off async classification + eval bar update
  const commitUciMove = useCallback(
    (
      uci: string,
      premoveMeta?: { isBotPremove?: boolean; premovePredictionHit?: boolean; botTaunt?: string },
    ): boolean => {
      const currentVariant = variantRef.current;
      const activeModifiers = modifiersRef.current;
      const currentSubMoves = subMovesLeftRef.current;
      const fenBefore = liveFenRef.current;
      const isFourWay = currentVariant === 'fourway';
      const moverFwColor: FourWayColor | undefined = isFourWay
        ? getFourWayTurnFromFen(fenBefore)
        : undefined;
      const moverColor: Color = isFourWay
        ? moverFwColor === 'w' || moverFwColor === 'l'
          ? 'w'
          : 'b'
        : getTurnFromFen(fenBefore);
      const historyFens = [initialFenRef.current, ...movesRef.current.map((m) => m.fenAfter)];

      const applied = applyVariantMoveByUci(
        fenBefore,
        currentVariant,
        uci,
        activeModifiers,
        currentSubMoves,
      );
      if (!applied) return false;

      const {
        fenAfter,
        move,
        inCheckAfter,
        nextSubMovesLeft,
        coinFlipExtraTurn,
        eliminatedPlayers,
      } = applied;
      const ply = movesRef.current.length + 1;
      const openingName =
        currentVariant === 'standard' && activeModifiers.length === 0
          ? (getOpeningNameForFen(fenAfter) ?? undefined)
          : undefined;
      const visitedFens = [...historyFens, fenAfter];
      const overState = evaluateVariantGameOver(fenAfter, currentVariant, visitedFens, activeModifiers);

      playMoveAudio(move, inCheckAfter, Boolean(overState));

      const newRecord: MoveRecord = {
        ply,
        san: move.san,
        uci: move.uci,
        from: move.isDrop ? move.to : move.from,
        to: move.to,
        color: moverColor,
        fourWayColor: moverFwColor,
        eliminatedPlayers,
        piece: move.piece,
        captured: move.captured,
        promotion: move.promotion,
        isDrop: move.isDrop,
        movedOpponentPiece: move.movedOpponentPiece,
        coinFlipExtraTurn,
        subMovesLeftAfter: nextSubMovesLeft,
        fenBefore,
        fenAfter,
        evalAfter: evalScoreRef.current,
        openingName,
        isBotPremove: premoveMeta?.isBotPremove,
        premovePredictionHit: premoveMeta?.premovePredictionHit,
        botTaunt: premoveMeta?.botTaunt,
      };

      liveFenRef.current = fenAfter;
      subMovesLeftRef.current = nextSubMovesLeft;
      movesRef.current = [...movesRef.current, newRecord];
      setLiveFen(fenAfter);
      setSubMovesLeft(nextSubMovesLeft);
      setMoves((prev) => {
        const next = [...prev, newRecord];
        movesRef.current = next;
        return next;
      });
      setViewPly(null);
      setSelectedDropPiece(null);

      if (overState) {
        setCoinFlipNotice(null);
        setGameOver(overState);
        setGameOverDismissed(false);
        setPremove(null);
      } else if (activeModifiers.includes('coin-flip-turn')) {
        const nextSideLabel = getTurnFromFen(fenAfter) === 'w' ? 'White' : 'Black';
        setCoinFlipNotice(
          coinFlipExtraTurn
            ? `Coin Flip: ${nextSideLabel} keeps the turn!`
            : `Coin Flip: Turn passes to ${nextSideLabel}`,
        );
      } else {
        setCoinFlipNotice(null);
      }

      // Async board-grounded classification + live evaluation in Web Worker
      const currentSession = sessionRef.current;
      engineClient
        .classifyMove(
          fenBefore,
          move.uci,
          move.san,
          fenAfter,
          ply,
          historyFens,
          currentVariant,
          activeModifiers,
          currentSubMoves,
        )
        .then((analysis) => {
          if (sessionRef.current !== currentSession) return;
          setEvalScore(analysis.evalAfter);
          setMoves((prev) => {
            const next = prev.map((m) =>
              m.ply === ply
                ? {
                    ...m,
                    classification: analysis.classification,
                    evalBefore: analysis.evalBefore,
                    evalAfter: analysis.evalAfter,
                    bestMoveSan: analysis.bestMoveSan,
                    openingName: analysis.openingName ?? m.openingName,
                    comment: analysis.comment,
                    detailedExplanation: analysis.detailedExplanation,
                    pvSan: analysis.pvSan,
                  }
                : m,
            );
            movesRef.current = next;
            return next;
          });
          if (analysis.classification === 'brilliant') {
            soundEngine.play('brilliant');
          }
        })
        .catch(() => {});

      return true;
    },
    [playMoveAudio],
  );

  // Resolve a board click/drag (from -> to, optional promotion, or drop:x -> to) into a legal UCI move
  const commitMove = useCallback(
    (from: BoardSquare, to: BoardSquare, promotion?: AnyPieceSymbol): boolean => {
      const matched = findMatchingLegalUci(
        liveFenRef.current,
        variantRef.current,
        from,
        to,
        promotion,
        modifiersRef.current,
        subMovesLeftRef.current,
      );
      if (!matched) return false;
      return commitUciMove(matched.uci);
    },
    [commitUciMove],
  );

  // Commit a Cheat GPT rule-breaking move safely across any variant & modifiers
  const commitCheatMove = useCallback(
    (cheat: Extract<BotMoveResponse, { kind: 'cheat' }>): boolean => {
      const currentVariant = variantRef.current;
      const activeModifiers = modifiersRef.current;
      const fenBefore = liveFenRef.current;
      const isFourWay = currentVariant === 'fourway';
      const moverFwColor: FourWayColor | undefined = isFourWay
        ? getFourWayTurnFromFen(fenBefore)
        : undefined;
      const moverColor: Color = isFourWay
        ? moverFwColor === 'w' || moverFwColor === 'l'
          ? 'w'
          : 'b'
        : getTurnFromFen(fenBefore);
      const evalBefore = evalScoreRef.current;
      const historyFens = [initialFenRef.current, ...movesRef.current.map((m) => m.fenAfter)];

      const parsedAfter = parseVariantBoard(cheat.fenAfter, currentVariant, activeModifiers);
      const ply = movesRef.current.length + 1;
      const visitedFens = [...historyFens, cheat.fenAfter];
      const overState = evaluateVariantGameOver(
        cheat.fenAfter,
        currentVariant,
        visitedFens,
        activeModifiers,
      );
      const nextSubMoves = initialSubMovesFor(activeModifiers);

      if (overState) {
        soundEngine.play('gameOver');
      } else if (parsedAfter.inCheck) {
        soundEngine.play('check');
      } else {
        soundEngine.play('promote');
      }

      const newRecord: MoveRecord = {
        ply,
        san: cheat.san,
        uci: `${cheat.from}${cheat.to}`,
        from: cheat.from,
        to: cheat.to,
        color: moverColor,
        fourWayColor: moverFwColor,
        piece: cheat.piece,
        fenBefore,
        fenAfter: cheat.fenAfter,
        evalBefore,
        evalAfter: cheat.evalAfter,
        classification: 'cheat',
        comment: cheat.comment,
        detailedExplanation: cheat.detailedExplanation,
        isCheatMove: true,
        subMovesLeftAfter: nextSubMoves,
      };

      liveFenRef.current = cheat.fenAfter;
      subMovesLeftRef.current = nextSubMoves;
      movesRef.current = [...movesRef.current, newRecord];
      setEvalScore(cheat.evalAfter);
      setLiveFen(cheat.fenAfter);
      setSubMovesLeft(nextSubMoves);
      setMoves((prev) => {
        const next = [...prev, newRecord];
        movesRef.current = next;
        return next;
      });
      setViewPly(null);
      setSelectedDropPiece(null);
      setCoinFlipNotice(null);

      if (overState) {
        setGameOver(overState);
        setGameOverDismissed(false);
        setPremove(null);
      }

      return true;
    },
    [],
  );

  // Trigger bot turn automatically (Human vs Bot AND Bot vs Bot) across all variants & modifiers
  useEffect(() => {
    clearBotTimer();

    if (gameOver || activeView === 'online' || (variantRef.current === 'custom' && isCustomEditing)) {
      setBotThinking(false);
      return;
    }

    const isFourWay = variantRef.current === 'fourway';

    let botToMove: BotId | null = null;
    let botSeatKey: FourWayColor = 'w';
    if (isFourWay) {
      const fwTurn = getFourWayTurnFromFen(liveFenRef.current);
      botSeatKey = fwTurn;
      if (matchMode === 'bot-vs-bot') {
        if (botMatchPaused || activeView !== 'play') {
          setBotThinking(false);
          return;
        }
        botToMove = fourWayBots[fwTurn];
      } else if (fwTurn !== fourWayPlayerColor) {
        botToMove = fourWayBots[fwTurn];
      }
    } else {
      const turn = getTurnFromFen(liveFenRef.current);
      botSeatKey = turn;
      if (matchMode === 'bot-vs-bot') {
        if (botMatchPaused || activeView !== 'play') {
          setBotThinking(false);
          return;
        }
        botToMove = turn === 'w' ? whiteBotId : blackBotId;
      } else if (turn !== playerColor) {
        botToMove = botId;
      }
    }

    if (!botToMove) {
      setBotThinking(false);
      return;
    }

    const currentSession = sessionRef.current;
    const currentVariant = variantRef.current;
    const activeModifiers = modifiersRef.current;
    const currentSubMoves = subMovesLeftRef.current;
    const fen = liveFenRef.current;
    const historyFens = [initialFenRef.current, ...movesRef.current.map((m) => m.fenAfter)];

    const runHumanPremoveIfReady = () => {
      const isHumanTurnNow =
        variantRef.current === 'fourway'
          ? getFourWayTurnFromFen(liveFenRef.current) === fourWayPlayerColor
          : getTurnFromFen(liveFenRef.current) === playerColor;
      if (matchMode === 'human-vs-bot' && isHumanTurnNow) {
        const queued = premoveRef.current;
        const curVisited = [initialFenRef.current, ...movesRef.current.map((m) => m.fenAfter)];
        if (
          queued &&
          !evaluateVariantGameOver(
            liveFenRef.current,
            variantRef.current,
            curVisited,
            modifiersRef.current,
          )
        ) {
          window.setTimeout(() => {
            if (sessionRef.current !== currentSession) return;
            const stillHumanTurn =
              variantRef.current === 'fourway'
                ? getFourWayTurnFromFen(liveFenRef.current) === fourWayPlayerColor
                : getTurnFromFen(liveFenRef.current) === playerColor;
            if (!stillHumanTurn) return;
            const pm = premoveRef.current;
            setPremove(null);
            if (!pm) return;
            const moved = commitMove(pm.from, pm.to, pm.promotion);
            if (!moved) {
              soundEngine.play('illegal');
            }
          }, 65);
        }
      }
    };

    // Hikaru Nakamura 0.1s predictive premove: if he queued one and it's still legal, snap it in 100ms!
    const queuedBotPremove = botPremovesRef.current[botSeatKey];
    if (queuedBotPremove) {
      delete botPremovesRef.current[botSeatKey];
      if (botToMove === 'hikaru-nakamura') {
        const matched = findMatchingLegalUci(
          fen,
          currentVariant,
          queuedBotPremove.from,
          queuedBotPremove.to,
          queuedBotPremove.promotion,
          activeModifiers,
          currentSubMoves,
        );
        if (matched) {
          const lastOppUci = movesRef.current[movesRef.current.length - 1]?.uci;
          const predictionHit =
            Boolean(lastOppUci) && lastOppUci === queuedBotPremove.predictedOpponentUci;
          setBotThinking(true);
          botTimerRef.current = window.setTimeout(() => {
            botTimerRef.current = null;
            pendingBotMoveRef.current = null;
            if (sessionRef.current !== currentSession) return;
            setBotThinking(false);
            commitUciMove(matched.uci, {
              isBotPremove: true,
              premovePredictionHit: predictionHit,
            });
            runHumanPremoveIfReady();
          }, 100);
          return () => clearBotTimer();
        }
      }
    }

    setBotThinking(true);

    const startedAt = performance.now();
    const jitterRatio = Math.random();

    engineClient
      .getBotMove(
        fen,
        botToMove,
        historyFens,
        currentVariant,
        activeModifiers,
        currentSubMoves,
      )
      .then((res) => {
        if (sessionRef.current !== currentSession || !res) {
          setBotThinking(false);
          return;
        }

        const executeMove = () => {
          botTimerRef.current = null;
          pendingBotMoveRef.current = null;
          if (sessionRef.current !== currentSession) return;
          setBotThinking(false);

          if (res.kind === 'cheat') {
            commitCheatMove(res);
          } else {
            if (res.predictedPremove && botToMove === 'hikaru-nakamura') {
              botPremovesRef.current[botSeatKey] = res.predictedPremove;
            }
            commitUciMove(res.uci, res.botTaunt ? { botTaunt: res.botTaunt } : undefined);
          }

          runHumanPremoveIfReady();
        };

        const rawTargetMs = computeBotDelayMs(botMoveDelaySecRef.current, jitterRatio);
        // Hikaru plays blitz speed even when the delay slider is turned up
        const targetMs =
          botToMove === 'hikaru-nakamura' && rawTargetMs > 0
            ? Math.min(rawTargetMs, 750)
            : rawTargetMs;
        const elapsed = performance.now() - startedAt;
        const wait = Math.max(0, targetMs - elapsed);

        if (wait <= 10) {
          executeMove();
        } else {
          pendingBotMoveRef.current = { startedAt, jitterRatio, execute: executeMove };
          botTimerRef.current = window.setTimeout(executeMove, wait);
        }
      })
      .catch(() => {
        if (sessionRef.current === currentSession) {
          setBotThinking(false);
        }
      });

    return () => clearBotTimer();
  }, [
    liveFen,
    variant,
    modifiers,
    subMovesLeft,
    activeView,
    matchMode,
    playerColor,
    fourWayPlayerColor,
    botId,
    whiteBotId,
    blackBotId,
    fourWayBots,
    botMatchPaused,
    isCustomEditing,
    gameOver,
    commitMove,
    commitUciMove,
    commitCheatMove,
    clearBotTimer,
  ]);

  const startHumanMatch = useCallback(
    (
      targetBotId: BotId = botId,
      targetSide: PlaySideChoice = sideChoice,
      targetVariant: ChessVariant = variant,
      targetModifiers: GameModifierId[] = modifiersRef.current,
      customStartFen?: string,
    ) => {
      clearBotTimer();
      botPremovesRef.current = {};
      sessionRef.current += 1;
      const currentSession = sessionRef.current;
      engineClient.reset().catch(() => {});

      const sanitizedMods = sanitizeModifiersForVariant(targetModifiers, targetVariant);
      const startSubMoves = initialSubMovesFor(sanitizedMods);
      const enterEditor = targetVariant === 'custom' && !customStartFen;
      const freshFen =
        targetVariant === 'custom'
          ? customStartFen ?? CUSTOM_EMPTY_FEN
          : createInitialFenForVariant(targetVariant);
      const resolvedColor: Color =
        targetSide === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : targetSide;

      if (targetVariant === 'custom' && customStartFen) {
        savedCustomFenRef.current = customStartFen;
      }

      variantRef.current = targetVariant;
      modifiersRef.current = sanitizedMods;
      subMovesLeftRef.current = startSubMoves;
      isCustomEditingRef.current = enterEditor;
      initialFenRef.current = freshFen;
      liveFenRef.current = freshFen;
      movesRef.current = [];

      setVariant(targetVariant);
      setModifiers(sanitizedMods);
      setSubMovesLeft(startSubMoves);
      setIsCustomEditing(enterEditor);
      setCoinFlipNotice(null);
      setMatchMode('human-vs-bot');
      setBotMatchPaused(enterEditor);
      setBotId(targetBotId);
      setSideChoice(targetSide);
      setPlayerColor(resolvedColor);
      setOrientation(resolvedColor);
      if (targetVariant === 'fourway') {
        const resolvedFw: FourWayColor =
          fourWaySideChoice === 'random'
            ? FOURWAY_CW_ORDER[Math.floor(Math.random() * 4)]
            : fourWaySideChoice;
        setFourWayPlayerColor(resolvedFw);
        setFourWayOrientation(resolvedFw);
      }
      setInitialFen(freshFen);
      setLiveFen(freshFen);
      setMoves([]);
      setViewPly(null);
      setSelectedDropPiece(null);
      setEvalScore(initialEvalForVariant(targetVariant));
      setBotThinking(false);
      setPremove(null);
      setGameOver(null);
      setGameOverDismissed(false);
      setActiveView('play');

      if (targetVariant === 'custom' && customStartFen) {
        engineClient
          .evalPosition(customStartFen, [customStartFen], 'custom', sanitizedMods, startSubMoves)
          .then((ev) => {
            if (sessionRef.current === currentSession && movesRef.current.length === 0) {
              setEvalScore(ev);
            }
          })
          .catch(() => {});
      }
    },
    [botId, sideChoice, variant, fourWaySideChoice, clearBotTimer],
  );

  const startFourWayHumanMatch = useCallback(
    (
      targetBots: FourWaySeatBots = fourWayBots,
      targetSide: FourWaySideChoice = fourWaySideChoice,
      targetModifiers: GameModifierId[] = modifiersRef.current,
    ) => {
      clearBotTimer();
      botPremovesRef.current = {};
      sessionRef.current += 1;
      engineClient.reset().catch(() => {});

      const sanitizedMods = sanitizeModifiersForVariant(targetModifiers, 'fourway');
      const startSubMoves = initialSubMovesFor(sanitizedMods);
      const freshFen = createInitialFenForVariant('fourway');
      const resolvedSeat: FourWayColor =
        targetSide === 'random'
          ? FOURWAY_CW_ORDER[Math.floor(Math.random() * 4)]
          : targetSide;

      variantRef.current = 'fourway';
      modifiersRef.current = sanitizedMods;
      subMovesLeftRef.current = startSubMoves;
      isCustomEditingRef.current = false;
      initialFenRef.current = freshFen;
      liveFenRef.current = freshFen;
      movesRef.current = [];

      setVariant('fourway');
      setModifiers(sanitizedMods);
      setSubMovesLeft(startSubMoves);
      setIsCustomEditing(false);
      setCoinFlipNotice(null);
      setMatchMode('human-vs-bot');
      setBotMatchPaused(false);
      setFourWayBots(targetBots);
      setFourWaySideChoice(targetSide);
      setFourWayPlayerColor(resolvedSeat);
      setFourWayOrientation(resolvedSeat);
      setInitialFen(freshFen);
      setLiveFen(freshFen);
      setMoves([]);
      setViewPly(null);
      setSelectedDropPiece(null);
      setEvalScore(initialEvalForVariant('fourway'));
      setBotThinking(false);
      setPremove(null);
      setGameOver(null);
      setGameOverDismissed(false);
      setActiveView('play');
    },
    [fourWayBots, fourWaySideChoice, clearBotTimer],
  );

  const startFourWayBotMatch = useCallback(
    (
      targetBots: FourWaySeatBots = fourWayBots,
      autoStart = false,
      targetModifiers: GameModifierId[] = modifiersRef.current,
    ) => {
      clearBotTimer();
      botPremovesRef.current = {};
      sessionRef.current += 1;
      engineClient.reset().catch(() => {});

      const sanitizedMods = sanitizeModifiersForVariant(targetModifiers, 'fourway');
      const startSubMoves = initialSubMovesFor(sanitizedMods);
      const freshFen = createInitialFenForVariant('fourway');

      variantRef.current = 'fourway';
      modifiersRef.current = sanitizedMods;
      subMovesLeftRef.current = startSubMoves;
      isCustomEditingRef.current = false;
      initialFenRef.current = freshFen;
      liveFenRef.current = freshFen;
      movesRef.current = [];

      setVariant('fourway');
      setModifiers(sanitizedMods);
      setSubMovesLeft(startSubMoves);
      setIsCustomEditing(false);
      setCoinFlipNotice(null);
      setMatchMode('bot-vs-bot');
      setFourWayBots(targetBots);
      setBotMatchPaused(!autoStart);
      setFourWayOrientation('w');
      setInitialFen(freshFen);
      setLiveFen(freshFen);
      setMoves([]);
      setViewPly(null);
      setSelectedDropPiece(null);
      setEvalScore(initialEvalForVariant('fourway'));
      setBotThinking(false);
      setPremove(null);
      setGameOver(null);
      setGameOverDismissed(false);
      setActiveView('play');
    },
    [fourWayBots, clearBotTimer],
  );

  const startBotVsBotMatch = useCallback(
    (
      wBot: BotId = whiteBotId,
      bBot: BotId = blackBotId,
      autoStart = false,
      targetVariant: ChessVariant = variant,
      targetModifiers: GameModifierId[] = modifiersRef.current,
      customStartFen?: string,
    ) => {
      clearBotTimer();
      botPremovesRef.current = {};
      sessionRef.current += 1;
      const currentSession = sessionRef.current;
      engineClient.reset().catch(() => {});

      const sanitizedMods = sanitizeModifiersForVariant(targetModifiers, targetVariant);
      const startSubMoves = initialSubMovesFor(sanitizedMods);
      const enterEditor = targetVariant === 'custom' && !customStartFen;
      const freshFen =
        targetVariant === 'custom'
          ? customStartFen ?? CUSTOM_EMPTY_FEN
          : createInitialFenForVariant(targetVariant);

      if (targetVariant === 'custom' && customStartFen) {
        savedCustomFenRef.current = customStartFen;
      }

      variantRef.current = targetVariant;
      modifiersRef.current = sanitizedMods;
      subMovesLeftRef.current = startSubMoves;
      isCustomEditingRef.current = enterEditor;
      initialFenRef.current = freshFen;
      liveFenRef.current = freshFen;
      movesRef.current = [];

      setVariant(targetVariant);
      setModifiers(sanitizedMods);
      setSubMovesLeft(startSubMoves);
      setIsCustomEditing(enterEditor);
      setCoinFlipNotice(null);
      setMatchMode('bot-vs-bot');
      setWhiteBotId(wBot);
      setBlackBotId(bBot);
      setBotMatchPaused(enterEditor ? true : !autoStart);
      setOrientation('w');
      if (targetVariant === 'fourway') {
        setFourWayOrientation('w');
      }
      setInitialFen(freshFen);
      setLiveFen(freshFen);
      setMoves([]);
      setViewPly(null);
      setSelectedDropPiece(null);
      setEvalScore(initialEvalForVariant(targetVariant));
      setBotThinking(false);
      setPremove(null);
      setGameOver(null);
      setGameOverDismissed(false);
      setActiveView('play');

      if (targetVariant === 'custom' && customStartFen) {
        engineClient
          .evalPosition(customStartFen, [customStartFen], 'custom', sanitizedMods, startSubMoves)
          .then((ev) => {
            if (sessionRef.current === currentSession && movesRef.current.length === 0) {
              setEvalScore(ev);
            }
          })
          .catch(() => {});
      }
    },
    [whiteBotId, blackBotId, variant, clearBotTimer],
  );

  const handleSelectorModeChange = useCallback(
    (mode: MatchMode) => {
      setMatchMode(mode);
      if (mode === 'bot-vs-bot' && moves.length === 0) {
        setBotMatchPaused(true);
      }
    },
    [moves.length],
  );

  const handleSelectorVariantChange = useCallback(
    (nextVariant: ChessVariant) => {
      const cleaned = sanitizeModifiersForVariant(modifiersRef.current, nextVariant);
      modifiersRef.current = cleaned;
      setModifiers(cleaned);

      if (nextVariant !== variantRef.current) {
        clearBotTimer();
        botPremovesRef.current = {};
        sessionRef.current += 1;
        engineClient.reset().catch(() => {});
        const freshFen = createInitialFenForVariant(nextVariant);
        const startSubMoves = initialSubMovesFor(cleaned);
        const enterEditor = nextVariant === 'custom';

        variantRef.current = nextVariant;
        subMovesLeftRef.current = startSubMoves;
        isCustomEditingRef.current = enterEditor;
        initialFenRef.current = freshFen;
        liveFenRef.current = freshFen;
        movesRef.current = [];

        setVariant(nextVariant);
        setSubMovesLeft(startSubMoves);
        setIsCustomEditing(enterEditor);
        if (enterEditor) {
          setBotMatchPaused(true);
        }
        setCoinFlipNotice(null);
        setInitialFen(freshFen);
        setLiveFen(freshFen);
        setMoves([]);
        setViewPly(null);
        setSelectedDropPiece(null);
        setEvalScore(initialEvalForVariant(nextVariant));
        setBotThinking(false);
        setPremove(null);
        setGameOver(null);
        setGameOverDismissed(false);
      } else {
        setVariant(nextVariant);
      }
    },
    [clearBotTimer],
  );

  const handleToggleModifier = useCallback(
    (id: GameModifierId) => {
      setModifiers((prev) => {
        const next = toggleModifierSafely(prev, id, variantRef.current);
        modifiersRef.current = next;
        if (movesRef.current.length === 0) {
          const nextSub = initialSubMovesFor(next);
          subMovesLeftRef.current = nextSub;
          setSubMovesLeft(nextSub);
        }
        return next;
      });
    },
    [],
  );

  const handleClearModifiers = useCallback(() => {
    modifiersRef.current = [];
    setModifiers([]);
    if (movesRef.current.length === 0) {
      subMovesLeftRef.current = 1;
      setSubMovesLeft(1);
    }
  }, []);

  const handleQuickVariantChange = useCallback(
    (nextVariant: ChessVariant) => {
      const cleanedMods = sanitizeModifiersForVariant(modifiersRef.current, nextVariant);
      if (nextVariant === 'fourway') {
        if (matchMode === 'bot-vs-bot') {
          startFourWayBotMatch(fourWayBots, false, cleanedMods);
        } else {
          startFourWayHumanMatch(fourWayBots, fourWaySideChoice, cleanedMods);
        }
        return;
      }
      if (matchMode === 'bot-vs-bot') {
        startBotVsBotMatch(whiteBotId, blackBotId, false, nextVariant, cleanedMods);
      } else {
        startHumanMatch(botId, sideChoice, nextVariant, cleanedMods);
      }
    },
    [
      matchMode,
      whiteBotId,
      blackBotId,
      botId,
      sideChoice,
      fourWayBots,
      fourWaySideChoice,
      startBotVsBotMatch,
      startHumanMatch,
      startFourWayBotMatch,
      startFourWayHumanMatch,
    ],
  );

  const handleOpenCustomEditor = useCallback(
    (useEmpty = false) => {
      clearBotTimer();
      sessionRef.current += 1;
      engineClient.reset().catch(() => {});

      const targetFen = useEmpty
        ? CUSTOM_EMPTY_FEN
        : savedCustomFenRef.current || initialFenRef.current || CUSTOM_EMPTY_FEN;

      variantRef.current = 'custom';
      isCustomEditingRef.current = true;
      initialFenRef.current = targetFen;
      liveFenRef.current = targetFen;
      movesRef.current = [];

      setVariant('custom');
      setIsCustomEditing(true);
      setBotMatchPaused(true);
      setCoinFlipNotice(null);
      setInitialFen(targetFen);
      setLiveFen(targetFen);
      setMoves([]);
      setViewPly(null);
      setSelectedDropPiece(null);
      setEvalScore({ cp: 0, mate: null });
      setBotThinking(false);
      setPremove(null);
      setGameOver(null);
      setGameOverDismissed(false);
      setActiveView('play');
    },
    [clearBotTimer],
  );

  const handleCustomEditorSquareAction = useCallback(
    (sq: BoardSquare, mode: 'click' | 'paint' | 'erase') => {
      if (!isCustomEditingRef.current) return;
      const nextFen = applyCustomEditorSquare(
        liveFenRef.current,
        sq,
        customEditorTool,
        modifiersRef.current,
        mode,
      );
      if (nextFen !== liveFenRef.current) {
        liveFenRef.current = nextFen;
        initialFenRef.current = nextFen;
        setLiveFen(nextFen);
        setInitialFen(nextFen);
      }
    },
    [customEditorTool],
  );

  const handleCustomEditorMovePiece = useCallback((from: BoardSquare, to: BoardSquare | null) => {
    if (!isCustomEditingRef.current) return;
    const nextFen = moveCustomEditorPiece(liveFenRef.current, from, to);
    if (nextFen !== liveFenRef.current) {
      liveFenRef.current = nextFen;
      initialFenRef.current = nextFen;
      setLiveFen(nextFen);
      setInitialFen(nextFen);
    }
  }, []);

  const handleCustomEditorTurnChange = useCallback((turn: Color) => {
    if (!isCustomEditingRef.current) return;
    const nextFen = setCustomFenTurn(liveFenRef.current, turn);
    if (nextFen !== liveFenRef.current) {
      liveFenRef.current = nextFen;
      initialFenRef.current = nextFen;
      setLiveFen(nextFen);
      setInitialFen(nextFen);
    }
  }, []);

  const handleCustomEditorPreset = useCallback((presetFen: string) => {
    if (!isCustomEditingRef.current) return;
    liveFenRef.current = presetFen;
    initialFenRef.current = presetFen;
    setLiveFen(presetFen);
    setInitialFen(presetFen);
  }, []);

  const handleStartCustomMatch = useCallback(() => {
    const fen = liveFenRef.current;
    const check = validateCustomBoard(fen, modifiersRef.current);
    if (!check.valid) return;
    savedCustomFenRef.current = fen;
    if (matchMode === 'bot-vs-bot') {
      startBotVsBotMatch(whiteBotId, blackBotId, true, 'custom', modifiersRef.current, fen);
    } else {
      startHumanMatch(botId, sideChoice, 'custom', modifiersRef.current, fen);
    }
  }, [
    matchMode,
    whiteBotId,
    blackBotId,
    botId,
    sideChoice,
    startBotVsBotMatch,
    startHumanMatch,
  ]);

  const restartCurrentMatch = useCallback(() => {
    if (variant === 'custom') {
      if (isCustomEditingRef.current) {
        handleOpenCustomEditor(true);
        return;
      }
      const saved = savedCustomFenRef.current;
      if (validateCustomBoard(saved, modifiersRef.current).valid) {
        if (matchMode === 'bot-vs-bot') {
          startBotVsBotMatch(whiteBotId, blackBotId, true, 'custom', modifiersRef.current, saved);
        } else {
          startHumanMatch(botId, sideChoice, 'custom', modifiersRef.current, saved);
        }
      } else {
        handleOpenCustomEditor(false);
      }
      return;
    }
    if (variant === 'fourway') {
      if (matchMode === 'bot-vs-bot') {
        startFourWayBotMatch(fourWayBots, false, modifiersRef.current);
      } else {
        startFourWayHumanMatch(fourWayBots, fourWaySideChoice, modifiersRef.current);
      }
      return;
    }
    if (matchMode === 'bot-vs-bot') {
      startBotVsBotMatch(whiteBotId, blackBotId, false, variant, modifiersRef.current);
    } else {
      startHumanMatch(botId, sideChoice, variant, modifiersRef.current);
    }
  }, [
    matchMode,
    whiteBotId,
    blackBotId,
    botId,
    sideChoice,
    variant,
    fourWayBots,
    fourWaySideChoice,
    handleOpenCustomEditor,
    startBotVsBotMatch,
    startHumanMatch,
    startFourWayBotMatch,
    startFourWayHumanMatch,
  ]);

  const handlePlayerMove = useCallback(
    (from: BoardSquare, to: BoardSquare, promotion?: AnyPieceSymbol) => {
      if (matchMode !== 'human-vs-bot' || gameOver || isCustomEditingRef.current) return;
      const isTurn =
        variantRef.current === 'fourway'
          ? getFourWayTurnFromFen(liveFenRef.current) === fourWayPlayerColor
          : getTurnFromFen(liveFenRef.current) === playerColor;
      if (!isTurn) return;
      commitMove(from, to, promotion);
    },
    [matchMode, gameOver, playerColor, fourWayPlayerColor, commitMove],
  );

  const handleSetPremove = useCallback((pm: Premove | null) => {
    setPremove(pm);
    if (pm) soundEngine.play('premove');
  }, []);

  const handleUndo = useCallback(() => {
    if (matchMode !== 'human-vs-bot') return;
    const totalPlies = movesRef.current.length;
    if (totalPlies === 0) return;

    clearBotTimer();
    botPremovesRef.current = {};
    sessionRef.current += 1;
    setBotThinking(false);
    setPremove(null);
    setSelectedDropPiece(null);
    setCoinFlipNotice(null);
    setGameOver(null);
    setGameOverDismissed(false);

    // Undo cleanly across 4-Way multi-bot cycles, Double Turn, or Coin Flip streaks:
    const isHumanMove = (m: MoveRecord) =>
      variantRef.current === 'fourway'
        ? m.fourWayColor === fourWayPlayerColor
        : m.color === playerColor;

    let newLen = totalPlies;
    if (isHumanMove(movesRef.current[newLen - 1])) {
      newLen -= 1;
    } else {
      while (newLen > 0 && !isHumanMove(movesRef.current[newLen - 1])) {
        newLen -= 1;
      }
      if (newLen > 0 && isHumanMove(movesRef.current[newLen - 1])) {
        newLen -= 1;
      }
    }

    const sliced = movesRef.current.slice(0, newLen);
    const targetFen = newLen > 0 ? sliced[newLen - 1].fenAfter : initialFenRef.current;
    const targetSubMoves =
      newLen > 0
        ? (sliced[newLen - 1].subMovesLeftAfter ?? initialSubMovesFor(modifiersRef.current))
        : initialSubMovesFor(modifiersRef.current);

    liveFenRef.current = targetFen;
    subMovesLeftRef.current = targetSubMoves;
    movesRef.current = sliced;
    setLiveFen(targetFen);
    setSubMovesLeft(targetSubMoves);
    setMoves(sliced);
    setEvalScore(
      newLen > 0 ? sliced[newLen - 1].evalAfter : initialEvalForVariant(variantRef.current),
    );
    setViewPly(null);
  }, [matchMode, playerColor, fourWayPlayerColor, clearBotTimer]);

  const handleResign = useCallback(() => {
    if (matchMode !== 'human-vs-bot' || gameOver) return;
    clearBotTimer();
    sessionRef.current += 1;
    setBotThinking(false);
    setPremove(null);
    setSelectedDropPiece(null);
    soundEngine.play('gameOver');

    if (variantRef.current === 'fourway') {
      const parsed = parseVariantBoard(liveFenRef.current, 'fourway', modifiersRef.current);
      const scores = parsed.fourWayScores ?? { w: 0, l: 0, b: 0, d: 0 };
      const elim = parsed.fourWayEliminated ?? { w: false, l: false, b: false, d: false };
      const standings = FOURWAY_CW_ORDER.map((c) => ({
        color: c,
        score: scores[c] ?? 0,
        alive: c === fourWayPlayerColor ? false : !elim[c],
      }))
        .sort((a, b) => {
          if (a.alive !== b.alive) return a.alive ? -1 : 1;
          return b.score - a.score;
        })
        .map((entry, idx) => ({ ...entry, rank: idx + 1 }));
      const topWinner = standings[0]?.color ?? 'b';
      setGameOver({
        winner: topWinner === 'w' || topWinner === 'l' ? 'w' : 'b',
        fourWayWinner: topWinner,
        fourWayStandings: standings,
        reason: 'resignation',
        headline: `${FOURWAY_SEAT_MAP[topWinner].label} wins (You resigned)`,
        detail: `You resigned as ${FOURWAY_SEAT_MAP[fourWayPlayerColor].label}.`,
      });
      setGameOverDismissed(false);
      return;
    }

    const winner: Color = playerColor === 'w' ? 'b' : 'w';
    setGameOver({
      winner,
      reason: 'resignation',
      headline: winner === 'w' ? 'White wins by resignation' : 'Black wins by resignation',
      detail: 'You resigned the match.',
    });
    setGameOverDismissed(false);
  }, [matchMode, gameOver, playerColor, fourWayPlayerColor, clearBotTimer]);

  // Keyboard shortcuts (Escape exits fullscreen, ArrowLeft/ArrowRight browse history)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        e.preventDefault();
        exitFullscreen();
        return;
      }
      if (settingsOpen || activeView !== 'play' || moves.length === 0) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setViewPly((prev) => {
          if (prev === null) return Math.max(0, moves.length - 1);
          return Math.max(0, prev - 1);
        });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setViewPly((prev) => {
          if (prev === null) return null;
          if (prev + 1 >= moves.length) return null;
          return prev + 1;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, exitFullscreen, settingsOpen, activeView, moves.length]);

  const isLiveView = viewPly === null || viewPly === moves.length;
  const displayedMove = useMemo<MoveRecord | null>(() => {
    if (moves.length === 0) return null;
    if (isLiveView) return moves[moves.length - 1];
    if (viewPly === 0) return null;
    return moves[viewPly - 1] ?? null;
  }, [moves, isLiveView, viewPly]);

  const displayedFen = useMemo(() => {
    if (isLiveView) return liveFen;
    if (viewPly === 0) return initialFen;
    return moves[viewPly - 1]?.fenAfter ?? liveFen;
  }, [isLiveView, liveFen, initialFen, viewPly, moves]);

  const displayedEval = useMemo<EvalScore>(() => {
    if (isLiveView) return evalScore;
    if (viewPly === 0) return moves[0]?.evalBefore ?? initialEvalForVariant(variant);
    return moves[viewPly - 1]?.evalAfter ?? evalScore;
  }, [isLiveView, evalScore, viewPly, moves, variant]);

  const material = useMemo(
    () => computeVariantMaterial(displayedFen, variant, modifiers, initialFen),
    [displayedFen, variant, modifiers, initialFen],
  );

  const isCustomEditorActive = variant === 'custom' && isCustomEditing;
  const customValidation = useMemo(
    () => (isCustomEditorActive ? validateCustomBoard(liveFen, modifiers) : null),
    [isCustomEditorActive, liveFen, modifiers],
  );

  const fourWayBoardMeta = useMemo(() => {
    if (variant !== 'fourway') return null;
    const parsed = parseVariantBoard(displayedFen, 'fourway', modifiers);
    return {
      turn: parsed.fourWayTurn ?? 'w',
      eliminated: parsed.fourWayEliminated ?? { w: false, l: false, b: false, d: false },
      scores: parsed.fourWayScores ?? { w: 0, l: 0, b: 0, d: 0 },
    };
  }, [displayedFen, variant, modifiers]);

  const currentOpening = useMemo(() => {
    if (variant !== 'standard' || modifiers.length > 0) return null;
    for (let i = moves.length - 1; i >= 0; i--) {
      if (moves[i].openingName) return moves[i].openingName;
    }
    return null;
  }, [moves, variant, modifiers]);

  // Group move rows by mover color so consecutive White/Black moves under Double Turn or Coin Flip stay in the right column
  const moveRows = useMemo(() => {
    const rows: Array<{ num: number; white?: MoveRecord; black?: MoveRecord }> = [];
    for (const m of moves) {
      if (m.color === 'w') {
        rows.push({ num: rows.length + 1, white: m });
      } else {
        const last = rows[rows.length - 1];
        if (last && !last.black) {
          last.black = m;
        } else {
          rows.push({ num: rows.length + 1, black: m });
        }
      }
    }
    return rows;
  }, [moves]);

  const isFourWay = variant === 'fourway';
  const isBotVsBot = matchMode === 'bot-vs-bot';
  const liveTurn = getTurnFromFen(liveFen);
  const liveFwTurn: FourWayColor = isFourWay ? getFourWayTurnFromFen(liveFen) : 'w';
  const isPlayerTurn = isFourWay
    ? !isBotVsBot && !gameOver && liveFwTurn === fourWayPlayerColor
    : !isBotVsBot && !gameOver && !isCustomEditorActive && liveTurn === playerColor;
  const botColor: Color = playerColor === 'w' ? 'b' : 'w';
  const topSide: Color = orientation === 'w' ? 'b' : 'w';
  const bottomSide: Color = orientation;

  const fwOrientIdx = FOURWAY_CW_ORDER.indexOf(fourWayOrientation);
  const fwBottomSeat = FOURWAY_CW_ORDER[fwOrientIdx];
  const fwLeftSeat = FOURWAY_CW_ORDER[(fwOrientIdx + 1) % 4];
  const fwTopSeat = FOURWAY_CW_ORDER[(fwOrientIdx + 2) % 4];
  const fwRightSeat = FOURWAY_CW_ORDER[(fwOrientIdx + 3) % 4];

  const renderFourWayStrip = (leftCard: FourWayColor, rightCard: FourWayColor, posLabels: [string, string]) => {
    const cards: Array<{ seat: FourWayColor; pos: string }> = [
      { seat: leftCard, pos: posLabels[0] },
      { seat: rightCard, pos: posLabels[1] },
    ];
    return (
      <div className="grid grid-cols-2 gap-2 px-0.5 py-1.5">
        {cards.map(({ seat, pos }) => {
          const seatMeta = FOURWAY_SEAT_MAP[seat];
          const pal = getFourWayPiecePalette(seat, settings.colorBrightness);
          const isHumanSeat = !isBotVsBot && seat === fourWayPlayerColor;
          const seatBot = fourWayBotProfiles[seat];
          const isElim = Boolean(fourWayBoardMeta?.eliminated[seat]);
          const score = fourWayBoardMeta?.scores[seat] ?? 0;
          const isTurnNow = !gameOver && !isElim && liveFwTurn === seat;

          return (
            <div
              key={seat}
              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border transition-colors min-w-0 ${
                isTurnNow
                  ? 'bg-[#26231D] border-[#C69C53]/80'
                  : isElim
                    ? 'bg-[#191714] border-[#E8E4DC]/6 opacity-50'
                    : 'bg-[#1D1B18] border-[#E8E4DC]/10'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {isHumanSeat ? (
                  <div className="w-8 h-8 rounded-lg shrink-0 bg-[#25221E] border border-[#E8E4DC]/14 flex items-center justify-center">
                    <div className="w-5 h-5">
                      <ChessPiece
                        type="k"
                        color={seat === 'w' || seat === 'l' ? 'w' : 'b'}
                        fourWayColor={seat}
                        brightness={settings.colorBrightness}
                      />
                    </div>
                  </div>
                ) : (
                  <BotAvatar bot={seatBot} size="sm" />
                )}

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-black/45 shrink-0"
                      style={{ backgroundColor: pal.pieceFill }}
                    />
                    <span className="text-xs font-semibold text-[#F4F0E8] truncate">
                      {isHumanSeat ? 'You' : seatBot.name}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#9C968C] flex items-center gap-1 truncate mt-0.5">
                    <span>{seatMeta.label}</span>
                    <span aria-hidden="true">·</span>
                    <span>{pos}</span>
                    {isElim && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#D98A7C] font-medium">Eliminated</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0">
                <div className="font-mono-tabular text-xs font-semibold text-[#E8E4DC]">
                  {score} <span className="text-[10px] font-normal text-[#8A847A]">pts</span>
                </div>
                {isHumanSeat && premove ? (
                  <button
                    type="button"
                    onClick={() => setPremove(null)}
                    className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#EB7373] hover:text-[#F59595]"
                  >
                    <span>
                      {premove.from}→{premove.to}
                    </span>
                    <X className="w-3 h-3" />
                  </button>
                ) : isTurnNow ? (
                  <div className="text-[10px] font-medium text-[#C69C53] whitespace-nowrap">
                    {isBotVsBot && botMatchPaused
                      ? moves.length === 0
                        ? 'Ready'
                        : 'Paused'
                      : !isHumanSeat && botThinking
                        ? 'Thinking…'
                        : 'To move'}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const renderPlayerStrip = (side: Color) => {
    const isBotSide = isBotVsBot || side === botColor;
    const stripBot = isBotVsBot ? (side === 'w' ? whiteBot : blackBot) : activeBot;
    const captured = side === 'w' ? material.capturedByWhite : material.capturedByBlack;
    const pocket = side === 'w' ? material.pockets.w : material.pockets.b;
    const groupedPocket = variant === 'tinyhouse' ? groupPocketPieces(pocket) : [];
    const canInteractDrop =
      variant === 'tinyhouse' &&
      !isBotSide &&
      isLiveView &&
      !gameOver &&
      (isPlayerTurn || settings.allowPremoves);
    const matAdv = side === 'w' ? material.whiteDiff : -material.whiteDiff;
    const isTurnNow = !gameOver && !isCustomEditorActive && liveTurn === side;

    return (
      <div className="flex items-center justify-between gap-3 px-1 py-1.5 min-h-[50px]">
        <div className="flex items-center gap-3 min-w-0">
          {isBotSide ? (
            <BotAvatar bot={stripBot} size="sm" />
          ) : (
            <div className="w-9 h-9 rounded-lg shrink-0 bg-[#25221E] border border-[#E8E4DC]/12 flex items-center justify-center">
              <div className="w-6 h-6">
                <ChessPiece
                  type="k"
                  color={playerColor}
                  colorId={playerColor === 'w' ? settings.whitePieceColor : settings.blackPieceColor}
                  brightness={settings.colorBrightness}
                  backrooms={variant === 'backrooms'}
                />
              </div>
            </div>
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[#F4F0E8] truncate">
                {isBotSide ? stripBot.name : 'You'}
              </span>
              <span className="text-xs font-mono-tabular text-[#9C968C] whitespace-nowrap">
                {isBotSide ? stripBot.eloLabel : side === 'w' ? 'White' : 'Black'}
              </span>
              {isBotSide && (
                <span className="hidden sm:inline text-xs text-[#7D776E] truncate">
                  <span aria-hidden="true">·</span> {isBotVsBot ? (side === 'w' ? 'White' : 'Black') : stripBot.role}
                </span>
              )}
            </div>

            {variant === 'tinyhouse' ? (
              <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                {groupedPocket.length > 0 ? (
                  groupedPocket.map(({ type, count }) => {
                    const isSelectedDrop = !isBotSide && selectedDropPiece === type;
                    return (
                      <button
                        key={type}
                        type="button"
                        disabled={!canInteractDrop}
                        onClick={() => {
                          if (!canInteractDrop) return;
                          setSelectedDropPiece((prev) => (prev === type ? null : type));
                        }}
                        title={
                          canInteractDrop
                            ? `Drop ${DROP_PIECE_LABEL[type] ?? type} onto an empty square`
                            : `${DROP_PIECE_LABEL[type] ?? type} in reserve`
                        }
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] font-mono-tabular transition-colors ${
                          isSelectedDrop
                            ? 'bg-[#C69C53]/25 border-[#C69C53] text-[#F9E79F]'
                            : canInteractDrop
                              ? 'bg-[#26231F] border-[#E8E4DC]/16 hover:border-[#C69C53]/70 text-[#E8E4DC] cursor-pointer'
                              : 'bg-[#201D1A] border-[#E8E4DC]/10 text-[#9C968C] cursor-default'
                        }`}
                      >
                        <div className="w-4 h-4">
                          <ChessPiece
                            type={type}
                            color={side}
                            colorId={side === 'w' ? settings.whitePieceColor : settings.blackPieceColor}
                            brightness={settings.colorBrightness}
                          />
                        </div>
                        <span>×{count}</span>
                      </button>
                    );
                  })
                ) : (
                  <span className="text-[11px] text-[#6D675F]">
                    {isBotSide && isTurnNow && botThinking ? 'Calculating move…' : 'Reserve empty'}
                  </span>
                )}
                {matAdv > 0 && (
                  <span className="ml-1 font-mono-tabular text-[11px] font-semibold text-[#C69C53]">
                    +{matAdv}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1 h-4 mt-0.5">
                {captured.length > 0 ? (
                  <div className="flex items-center -space-x-1">
                    {captured.map((p, idx) => (
                      <div key={`${p}-${idx}`} className="w-3.5 h-3.5">
                        <ChessPiece
                          type={p}
                          color={side === 'w' ? 'b' : 'w'}
                          colorId={side === 'w' ? settings.blackPieceColor : settings.whitePieceColor}
                          brightness={settings.colorBrightness}
                          backrooms={variant === 'backrooms'}
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="text-[11px] text-[#6D675F]">
                    {isBotSide && isTurnNow && botThinking
                      ? 'Calculating move…'
                      : side === 'w'
                        ? 'White pieces'
                        : 'Black pieces'}
                  </span>
                )}
                {matAdv > 0 && (
                  <span className="ml-1.5 font-mono-tabular text-[11px] font-semibold text-[#C69C53]">
                    +{matAdv}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="shrink-0 text-right">
          {!isBotSide && selectedDropPiece ? (
            <button
              type="button"
              onClick={() => setSelectedDropPiece(null)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#C69C53] hover:text-[#E2BC72] whitespace-nowrap"
            >
              <span>Drop {DROP_PIECE_LABEL[selectedDropPiece]}</span>
              <X className="w-3.5 h-3.5" />
            </button>
          ) : !isBotSide && premove ? (
            <button
              type="button"
              onClick={() => setPremove(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#EB7373] hover:text-[#F59595] transition-colors whitespace-nowrap"
              title="Click or right-click board to cancel premove"
            >
              <span>
                Premove {premove.dropPiece ? `${premove.dropPiece.toUpperCase()}@` : `${premove.from}→`}
                {premove.to}
              </span>
              <X className="w-3.5 h-3.5" />
            </button>
          ) : isTurnNow ? (
            <span className="text-xs font-medium text-[#C69C53] whitespace-nowrap">
              {isBotVsBot && botMatchPaused
                ? moves.length === 0
                  ? 'Ready'
                  : 'Paused'
                : isBotSide && botThinking
                  ? modifiers.includes('double-move')
                    ? `Thinking (${3 - subMovesLeft}/2)…`
                    : 'Thinking…'
                  : modifiers.includes('double-move')
                    ? `Move ${3 - subMovesLeft} of 2`
                    : 'To move'}
            </span>
          ) : null}
        </div>
      </div>
    );
  };

  const formattedEvalText = useMemo(() => {
    if (displayedEval.mate !== null) {
      if (displayedEval.mate === 0) return displayedEval.cp > 0 ? '1-0' : '0-1';
      return `${displayedEval.mate > 0 ? '+' : '-'}M${Math.abs(displayedEval.mate)}`;
    }
    const v = displayedEval.cp / 100;
    return `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
  }, [displayedEval]);

  const botSelectOptions = (
    <>
      <optgroup label="Standard Ladder (7 Bots)">
        {BOT_PROFILES.filter((b) => b.category === 'standard').map((b) => (
          <option key={b.id} value={b.id}>
            {b.name} — {b.eloLabel}
          </option>
        ))}
      </optgroup>
      <optgroup label="Grandmasters & Creators (4 Bots)">
        {BOT_PROFILES.filter((b) => b.category === 'masters').map((b) => (
          <option key={b.id} value={b.id}>
            {b.name} — {b.eloLabel}
          </option>
        ))}
      </optgroup>
      <optgroup label="Special Personalities (5 Bots)">
        {BOT_PROFILES.filter((b) => b.category === 'special').map((b) => (
          <option key={b.id} value={b.id}>
            {b.name} — {b.role}
          </option>
        ))}
      </optgroup>
    </>
  );

  // Fullscreen Mode: ONLY the full-screen board + the vertical evaluation bar (+ minimal exit trigger)
  if (isFullscreen) {
    const humanPocket =
      variant === 'tinyhouse' && !isBotVsBot
        ? groupPocketPieces(playerColor === 'w' ? material.pockets.w : material.pockets.b)
        : [];

    return (
      <div className="fixed inset-0 z-40 bg-[#161512] flex items-center justify-center p-3 sm:p-5 select-none">
        <button
          type="button"
          onClick={exitFullscreen}
          aria-label="Exit fullscreen"
          title="Exit fullscreen (Esc)"
          className="fixed top-3.5 right-3.5 z-50 px-3 py-1.5 rounded-lg bg-[#201E1B]/85 hover:bg-[#2C2925] border border-[#E8E4DC]/14 text-xs font-medium text-[#D8D2C5] hover:text-[#F4F0E8] flex items-center gap-1.5 transition-colors backdrop-blur-sm"
        >
          <Minimize2 className="w-3.5 h-3.5" />
          <span>Exit</span>
        </button>

        {/* Unobtrusive reserve tray only in Tiny House when the player holds reserve pieces */}
        {humanPocket.length > 0 && isLiveView && !gameOver && (
          <div className="fixed bottom-4 right-4 z-50 flex items-center gap-1.5 p-1.5 rounded-xl bg-[#201E1B]/90 border border-[#E8E4DC]/15 backdrop-blur-sm">
            {humanPocket.map(({ type, count }) => (
              <button
                key={type}
                type="button"
                onClick={() => setSelectedDropPiece((prev) => (prev === type ? null : type))}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-mono-tabular ${
                  selectedDropPiece === type
                    ? 'bg-[#C69C53]/30 border-[#C69C53] text-[#F9E79F]'
                    : 'bg-[#2A2621] border-[#E8E4DC]/12 text-[#E8E4DC]'
                }`}
              >
                <div className="w-5 h-5">
                  <ChessPiece
                    type={type}
                    color={playerColor}
                    colorId={playerColor === 'w' ? settings.whitePieceColor : settings.blackPieceColor}
                    brightness={settings.colorBrightness}
                  />
                </div>
                <span>×{count}</span>
              </button>
            ))}
          </div>
        )}

        <div
          className="flex items-stretch justify-center gap-3"
          style={{
            height:
              variant === 'chess128'
                ? 'min(calc(100dvh - 2.5rem), calc((100vw - 4.75rem) / 2))'
                : 'min(calc(100dvh - 2.5rem), calc(100vw - 4.75rem))',
          }}
        >
          <div className="h-full shrink-0">
            <EvalBar
              evalScore={displayedEval}
              orientation={orientation}
              gameOverWinner={isLiveView ? gameOver?.winner ?? null : null}
              whitePieceColor={settings.whitePieceColor}
              blackPieceColor={settings.blackPieceColor}
              whiteSquareColor={settings.whiteSquareColor}
              blackSquareColor={settings.blackSquareColor}
              colorBrightness={settings.colorBrightness}
            />
          </div>

          <div
            className={`${variant === 'chess128' ? 'aspect-[2/1]' : 'aspect-square'} h-full shrink-0`}
            style={{
              width:
                variant === 'chess128'
                  ? 'min(calc((100dvh - 2.5rem) * 2), calc(100vw - 4.75rem))'
                  : 'min(calc(100dvh - 2.5rem), calc(100vw - 4.75rem))',
            }}
          >
            <ChessBoard
              fen={displayedFen}
              variant={variant}
              modifiers={modifiers}
              subMovesLeft={subMovesLeft}
              orientation={orientation}
              playerColor={playerColor}
              fourWayOrientation={fourWayOrientation}
              fourWayPlayerColor={fourWayPlayerColor}
              isPlayerTurn={isPlayerTurn}
              isLiveView={isLiveView}
              isGameOver={Boolean(gameOver)}
              whitePieceColor={settings.whitePieceColor}
              blackPieceColor={settings.blackPieceColor}
              whiteSquareColor={settings.whiteSquareColor}
              blackSquareColor={settings.blackSquareColor}
              colorBrightness={settings.colorBrightness}
              showLegalMoves={settings.showLegalMoves}
              allowPremoves={!isBotVsBot && settings.allowPremoves}
              showMoveRatings={settings.showMoveRatings}
              selectedDropPiece={selectedDropPiece}
              onClearDropPiece={() => setSelectedDropPiece(null)}
              lastMove={
                displayedMove
                  ? {
                      ply: displayedMove.ply,
                      from: displayedMove.from,
                      to: displayedMove.to,
                      classification: displayedMove.classification,
                    }
                  : null
              }
              premove={isBotVsBot ? null : premove}
              editorMode={isCustomEditorActive}
              editorTool={customEditorTool}
              onEditorSquareAction={handleCustomEditorSquareAction}
              onEditorMovePiece={handleCustomEditorMovePiece}
              onPlayerMove={handlePlayerMove}
              onSetPremove={handleSetPremove}
            />
          </div>
        </div>

        <GameOverModal
          gameOver={gameOver}
          dismissed={gameOverDismissed}
          matchMode={matchMode}
          variant={variant}
          bot={activeBot}
          whiteBot={whiteBot}
          blackBot={blackBot}
          fourWayBots={fourWayBotProfiles}
          playerColor={playerColor}
          fourWayPlayerColor={fourWayPlayerColor}
          moves={moves}
          showMoveRatings={settings.showMoveRatings}
          whitePieceColor={settings.whitePieceColor}
          blackPieceColor={settings.blackPieceColor}
          whiteSquareColor={settings.whiteSquareColor}
          blackSquareColor={settings.blackSquareColor}
          colorBrightness={settings.colorBrightness}
          onDismiss={() => setGameOverDismissed(true)}
          onJumpToPly={(ply) => {
            setViewPly(ply === moves.length ? null : ply);
            setGameOverDismissed(true);
          }}
          onRematch={() =>
            variant === 'custom'
              ? restartCurrentMatch()
              : variant === 'fourway'
                ? matchMode === 'bot-vs-bot'
                  ? startFourWayBotMatch(fourWayBots, true)
                  : startFourWayHumanMatch(fourWayBots, fourWaySideChoice)
                : matchMode === 'bot-vs-bot'
                  ? startBotVsBotMatch(whiteBotId, blackBotId, true, variant)
                  : startHumanMatch(botId, sideChoice, variant)
          }
          onEditCustomBoard={
            variant === 'custom'
              ? () => {
                  exitFullscreen();
                  handleOpenCustomEditor(false);
                }
              : undefined
          }
          onChooseOpponent={() => {
            setGameOverDismissed(true);
            exitFullscreen();
            setActiveView('opponents');
          }}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#161512] text-[#E8E4DC]">
      {/* Strict 3-Zone Top Bar */}
      <header className="h-14 border-b border-[#E8E4DC]/10 bg-[#1A1815]/95 backdrop-blur-sm sticky top-0 z-30">
        <div className="max-w-[1320px] h-full mx-auto px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element wordmark */}
          <button
            type="button"
            onClick={() => setActiveView('play')}
            className="font-display text-lg sm:text-xl font-semibold tracking-tight text-[#F4F0E8] whitespace-nowrap shrink-0 hover:text-[#C69C53] transition-colors"
          >
            Grandmaster Arena
          </button>

          {/* Zone 2: Clean single-line text nav links */}
          <nav className="flex items-center gap-5 sm:gap-7 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveView('play')}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
                activeView === 'play'
                  ? 'text-[#F4F0E8] border-[#C69C53]'
                  : 'text-[#9C968C] border-transparent hover:text-[#E8E4DC]'
              }`}
            >
              Play
            </button>
            <button
              type="button"
              onClick={() => {
                setSetupTab('setup');
                setActiveView('opponents');
              }}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
                activeView === 'opponents' && setupTab === 'setup'
                  ? 'text-[#F4F0E8] border-[#C69C53]'
                  : 'text-[#9C968C] border-transparent hover:text-[#E8E4DC]'
              }`}
            >
              Opponents
            </button>
            <button
              type="button"
              onClick={() => {
                setSetupTab('modifiers');
                setActiveView('opponents');
              }}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 flex items-center gap-1.5 ${
                activeView === 'opponents' && setupTab === 'modifiers'
                  ? 'text-[#F4F0E8] border-[#C69C53]'
                  : 'text-[#9C968C] border-transparent hover:text-[#E8E4DC]'
              }`}
            >
              <span>Modifiers</span>
              {modifiers.length > 0 && (
                <span className="font-mono-tabular text-[11px] text-[#C69C53]">
                  ({modifiers.length})
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveView('online')}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 flex items-center gap-1.5 ${
                activeView === 'online'
                  ? 'text-[#F4F0E8] border-[#C69C53]'
                  : 'text-[#9C968C] border-transparent hover:text-[#E8E4DC]'
              }`}
            >
              <span>Online</span>
              {mp.room && (
                <span className="font-mono-tabular text-[11px] text-[#C69C53]">
                  ({mp.room.code})
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="py-1 whitespace-nowrap shrink-0 text-[#9C968C] hover:text-[#E8E4DC] border-b-2 border-transparent transition-colors"
            >
              Settings
            </button>
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={restartCurrentMatch}
              className="px-4 py-1.5 rounded-lg bg-[#C69C53] hover:bg-[#D5AC65] text-[#161512] text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              New Game
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {activeView === 'online' ? (
          mp.room && (mp.room.status === 'playing' || mp.room.status === 'finished') ? (
            <OnlineGameArena
              mp={mp}
              settings={settings}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          ) : (
            <OnlineLobby
              mp={mp}
              settings={settings}
              initialJoinCode={pendingJoinCode}
              onClearInitialJoinCode={() => setPendingJoinCode(null)}
            />
          )
        ) : activeView === 'opponents' ? (
          <BotSelector
            matchMode={matchMode}
            variant={variant}
            modifiers={modifiers}
            initialTab={setupTab}
            selectedBotId={botId}
            whiteBotId={whiteBotId}
            blackBotId={blackBotId}
            sideChoice={sideChoice}
            fourWayBots={fourWayBots}
            fourWaySideChoice={fourWaySideChoice}
            onChangeMode={handleSelectorModeChange}
            onSelectVariant={handleSelectorVariantChange}
            onToggleModifier={handleToggleModifier}
            onClearModifiers={handleClearModifiers}
            onSelectBot={setBotId}
            onSelectWhiteBot={setWhiteBotId}
            onSelectBlackBot={setBlackBotId}
            onSelectSide={setSideChoice}
            onSelectFourWayBot={(seat, id) =>
              setFourWayBots((prev) => ({ ...prev, [seat]: id }))
            }
            onSelectFourWaySide={setFourWaySideChoice}
            onStartHumanMatch={(b, s, v) => startHumanMatch(b, s, v ?? variant, modifiers)}
            onStartBotVsBotMatch={(w, b, v) => startBotVsBotMatch(w, b, true, v ?? variant, modifiers)}
            onStartFourWayHumanMatch={(bots, side) =>
              startFourWayHumanMatch(bots, side, modifiers)
            }
            onStartFourWayBotMatch={(bots) => startFourWayBotMatch(bots, true, modifiers)}
          />
        ) : (
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-4 sm:py-5 flex flex-col lg:flex-row items-center lg:items-stretch justify-center gap-6">
            {/* Primary Focal Anchor: Board + Evaluation Bar */}
            <div
              className={`w-full flex flex-col justify-center shrink-0 ${
                variant === 'chess128'
                  ? 'max-w-[820px] lg:max-w-[780px]'
                  : variant === 'chess256' || variant === 'fourway'
                    ? 'max-w-[740px] lg:max-w-[min(76vh,720px)]'
                    : 'max-w-[650px] lg:max-w-[min(68vh,640px)]'
              }`}
            >
              {isFourWay
                ? renderFourWayStrip(fwTopSeat, fwRightSeat, ['Top', 'Right'])
                : renderPlayerStrip(topSide)}

              <div className="flex items-stretch gap-2.5">
                {settings.showEvalBar && (
                  <div className="self-stretch">
                    <EvalBar
                      evalScore={displayedEval}
                      orientation={orientation}
                      gameOverWinner={isLiveView ? gameOver?.winner ?? null : null}
                      whitePieceColor={settings.whitePieceColor}
                      blackPieceColor={settings.blackPieceColor}
                      whiteSquareColor={settings.whiteSquareColor}
                      blackSquareColor={settings.blackSquareColor}
                      colorBrightness={settings.colorBrightness}
                    />
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  <ChessBoard
                    fen={displayedFen}
                    variant={variant}
                    modifiers={modifiers}
                    subMovesLeft={subMovesLeft}
                    orientation={orientation}
                    playerColor={playerColor}
                    fourWayOrientation={fourWayOrientation}
                    fourWayPlayerColor={fourWayPlayerColor}
                    isPlayerTurn={isPlayerTurn}
                    isLiveView={isLiveView}
                    isGameOver={Boolean(gameOver)}
                    whitePieceColor={settings.whitePieceColor}
                    blackPieceColor={settings.blackPieceColor}
                    whiteSquareColor={settings.whiteSquareColor}
                    blackSquareColor={settings.blackSquareColor}
                    colorBrightness={settings.colorBrightness}
                    showLegalMoves={settings.showLegalMoves}
                    allowPremoves={!isBotVsBot && settings.allowPremoves}
                    showMoveRatings={settings.showMoveRatings}
                    selectedDropPiece={selectedDropPiece}
                    onClearDropPiece={() => setSelectedDropPiece(null)}
                    lastMove={
                      displayedMove
                        ? {
                            ply: displayedMove.ply,
                            from: displayedMove.from,
                            to: displayedMove.to,
                            classification: displayedMove.classification,
                          }
                        : null
                    }
                    premove={isBotVsBot ? null : premove}
                    editorMode={isCustomEditorActive}
                    editorTool={customEditorTool}
                    onEditorSquareAction={handleCustomEditorSquareAction}
                    onEditorMovePiece={handleCustomEditorMovePiece}
                    onPlayerMove={handlePlayerMove}
                    onSetPremove={handleSetPremove}
                  />
                </div>
              </div>

              {isFourWay
                ? renderFourWayStrip(fwBottomSeat, fwLeftSeat, ['Bottom', 'Left'])
                : renderPlayerStrip(bottomSide)}
            </div>

            {/* Right Match Sidebar */}
            <aside
              className={`w-full max-w-[650px] lg:w-[370px] xl:w-[400px] flex flex-col rounded-2xl bg-[#1E1C19] border border-[#E8E4DC]/10 overflow-hidden ${
                variant === 'chess128'
                  ? 'lg:max-h-[560px]'
                  : variant === 'chess256' || variant === 'fourway'
                    ? 'lg:max-h-[calc(min(76vh,720px)+130px)]'
                    : 'lg:max-h-[calc(min(68vh,640px)+110px)]'
              }`}
            >
              {/* Match Mode + Variant + Quick Bot Switcher Header */}
              <div className="px-4 py-3 border-b border-[#E8E4DC]/10 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#161512] border border-[#E8E4DC]/10">
                    <button
                      type="button"
                      onClick={() => {
                        if (matchMode !== 'human-vs-bot') {
                          if (isCustomEditorActive) {
                            setMatchMode('human-vs-bot');
                            return;
                          }
                          if (isFourWay) {
                            startFourWayHumanMatch(fourWayBots, fourWaySideChoice);
                          } else {
                            startHumanMatch(botId, sideChoice, variant);
                          }
                        }
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        !isBotVsBot
                          ? 'bg-[#2C2823] text-[#F4F0E8]'
                          : 'text-[#8E887E] hover:text-[#D8D2C5]'
                      }`}
                    >
                      Play vs Bot
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (matchMode !== 'bot-vs-bot') {
                          if (isCustomEditorActive) {
                            setMatchMode('bot-vs-bot');
                            setBotMatchPaused(true);
                            return;
                          }
                          if (isFourWay) {
                            startFourWayBotMatch(fourWayBots, false);
                          } else {
                            startBotVsBotMatch(whiteBotId, blackBotId, false, variant);
                          }
                        }
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        isBotVsBot
                          ? 'bg-[#2C2823] text-[#F4F0E8]'
                          : 'text-[#8E887E] hover:text-[#D8D2C5]'
                      }`}
                    >
                      Bot vs Bot
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSetupTab('modifiers');
                        setActiveView('opponents');
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                        modifiers.length > 0
                          ? 'bg-[#C69C53]/18 hover:bg-[#C69C53]/28 text-[#E6C37A] border border-[#C69C53]/40'
                          : 'bg-[#2A2723] hover:bg-[#35312C] text-[#E8E4DC]'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[#C69C53]" />
                      <span>{modifiers.length > 0 ? `Mods (${modifiers.length})` : 'Mods'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSetupTab('setup');
                        setActiveView('opponents');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#2A2723] hover:bg-[#35312C] text-xs font-medium text-[#E8E4DC] transition-colors flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Swords className="w-3.5 h-3.5 text-[#C69C53]" />
                      <span>Bots</span>
                    </button>
                  </div>
                </div>

                {/* Chess Variant Quick Switcher */}
                <div>
                  <label htmlFor="quick-variant-select" className="block text-[11px] text-[#9C968C] mb-1">
                    Chess Variant
                  </label>
                  <select
                    id="quick-variant-select"
                    value={variant}
                    onChange={(e) => handleQuickVariantChange(e.target.value as ChessVariant)}
                    className="w-full bg-[#26231F] border border-[#E8E4DC]/12 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#F4F0E8] focus:outline-none focus:ring-2 focus:ring-[#C69C53]"
                  >
                    {CHESS_VARIANTS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} — {v.tagline}
                      </option>
                    ))}
                  </select>
                </div>

                {modifiers.length > 0 && (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#C7C0B5] bg-[#24211D] border border-[#E8E4DC]/8 rounded-lg px-2.5 py-1.5">
                    <span className="truncate">
                      <span className="text-[#C69C53] font-semibold">Modifiers:</span>{' '}
                      {modifiers.map((id) => MODIFIER_MAP[id]?.shortName ?? id).join(' · ')}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSetupTab('modifiers');
                        setActiveView('opponents');
                      }}
                      className="text-[#C69C53] hover:text-[#E2BC72] font-medium whitespace-nowrap shrink-0"
                    >
                      Edit
                    </button>
                  </div>
                )}

                {isFourWay ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-1.5">
                      {FOURWAY_SEATS.map((seat) => {
                        const isHumanSeat = !isBotVsBot && seat.id === fourWayPlayerColor;
                        const pal = getFourWayPiecePalette(seat.id, settings.colorBrightness);
                        return (
                          <div key={seat.id}>
                            <label
                              htmlFor={`fw-bot-${seat.id}`}
                              className="flex items-center gap-1.5 text-[10px] text-[#9C968C] mb-0.5"
                            >
                              <span
                                className="w-2 h-2 rounded-full border border-black/45 shrink-0"
                                style={{ backgroundColor: pal.pieceFill }}
                              />
                              <span className="truncate">{seat.label}</span>
                            </label>
                            {isHumanSeat ? (
                              <select
                                id={`fw-bot-${seat.id}`}
                                value={fourWayPlayerColor}
                                onChange={(e) => {
                                  const nextSeat = e.target.value as FourWayColor;
                                  startFourWayHumanMatch(fourWayBots, nextSeat);
                                }}
                                className="w-full bg-[#24271F] border border-[#81B64C]/50 rounded-lg px-2 py-1 text-[11px] font-semibold text-[#D6F2B8] focus:outline-none focus:ring-2 focus:ring-[#81B64C]"
                              >
                                {FOURWAY_SEATS.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    You ({opt.label})
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <select
                                id={`fw-bot-${seat.id}`}
                                value={fourWayBots[seat.id]}
                                onChange={(e) => {
                                  const nextBots: FourWaySeatBots = {
                                    ...fourWayBots,
                                    [seat.id]: e.target.value as BotId,
                                  };
                                  setFourWayBots(nextBots);
                                  if (moves.length === 0) {
                                    if (isBotVsBot) {
                                      startFourWayBotMatch(nextBots, false);
                                    } else {
                                      startFourWayHumanMatch(nextBots, fourWayPlayerColor);
                                    }
                                  }
                                }}
                                className="w-full bg-[#26231F] border border-[#E8E4DC]/12 rounded-lg px-2 py-1 text-[11px] font-medium text-[#F4F0E8] focus:outline-none focus:ring-2 focus:ring-[#C69C53]"
                              >
                                {botSelectOptions}
                              </select>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {isBotVsBot && botMatchPaused && moves.length === 0 && !gameOver && (
                      <button
                        type="button"
                        onClick={() => setBotMatchPaused(false)}
                        className="w-full py-2 px-3 rounded-lg bg-[#81B64C] hover:bg-[#90C55B] text-[#141A0E] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Start 4-Way Bot Match
                      </button>
                    )}
                  </div>
                ) : isBotVsBot ? (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="white-bot-select" className="block text-[11px] text-[#9C968C] mb-1">
                          White Bot
                        </label>
                        <select
                          id="white-bot-select"
                          value={whiteBotId}
                          onChange={(e) => {
                            const nextId = e.target.value as BotId;
                            if (isCustomEditorActive) {
                              setWhiteBotId(nextId);
                            } else {
                              startBotVsBotMatch(
                                nextId,
                                blackBotId,
                                false,
                                variant,
                                modifiersRef.current,
                                variant === 'custom' ? savedCustomFenRef.current : undefined,
                              );
                            }
                          }}
                          className="w-full bg-[#26231F] border border-[#E8E4DC]/12 rounded-lg px-2 py-1.5 text-xs font-medium text-[#F4F0E8] focus:outline-none focus:ring-2 focus:ring-[#C69C53]"
                        >
                          {botSelectOptions}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="black-bot-select" className="block text-[11px] text-[#9C968C] mb-1">
                          Black Bot
                        </label>
                        <select
                          id="black-bot-select"
                          value={blackBotId}
                          onChange={(e) => {
                            const nextId = e.target.value as BotId;
                            if (isCustomEditorActive) {
                              setBlackBotId(nextId);
                            } else {
                              startBotVsBotMatch(
                                whiteBotId,
                                nextId,
                                false,
                                variant,
                                modifiersRef.current,
                                variant === 'custom' ? savedCustomFenRef.current : undefined,
                              );
                            }
                          }}
                          className="w-full bg-[#26231F] border border-[#E8E4DC]/12 rounded-lg px-2 py-1.5 text-xs font-medium text-[#F4F0E8] focus:outline-none focus:ring-2 focus:ring-[#C69C53]"
                        >
                          {botSelectOptions}
                        </select>
                      </div>
                    </div>

                    {botMatchPaused && moves.length === 0 && !gameOver && !isCustomEditorActive && (
                      <button
                        type="button"
                        onClick={() => setBotMatchPaused(false)}
                        className="w-full py-2 px-3 rounded-lg bg-[#81B64C] hover:bg-[#90C55B] text-[#141A0E] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Start Bot Match
                      </button>
                    )}
                  </div>
                ) : (
                  <div>
                    <label htmlFor="quick-bot-select" className="block text-[11px] text-[#9C968C] mb-1">
                      Active Opponent
                    </label>
                    <select
                      id="quick-bot-select"
                      value={botId}
                      onChange={(e) => {
                        const nextId = e.target.value as BotId;
                        if (isCustomEditorActive) {
                          setBotId(nextId);
                        } else {
                          startHumanMatch(
                            nextId,
                            sideChoice,
                            variant,
                            modifiersRef.current,
                            variant === 'custom' ? savedCustomFenRef.current : undefined,
                          );
                        }
                      }}
                      className="w-full bg-[#26231F] border border-[#E8E4DC]/12 rounded-lg px-2.5 py-1.5 text-sm font-medium text-[#F4F0E8] focus:outline-none focus:ring-2 focus:ring-[#C69C53]"
                    >
                      {botSelectOptions}
                    </select>
                  </div>
                )}
              </div>

              {isCustomEditorActive && customValidation ? (
                <CustomBoardEditor
                  tool={customEditorTool}
                  turn={liveTurn}
                  matchMode={matchMode}
                  validation={customValidation}
                  whitePieceColor={settings.whitePieceColor}
                  blackPieceColor={settings.blackPieceColor}
                  colorBrightness={settings.colorBrightness}
                  onSelectTool={setCustomEditorTool}
                  onChangeTurn={handleCustomEditorTurnChange}
                  onLoadPresetFen={handleCustomEditorPreset}
                  onStartMatch={handleStartCustomMatch}
                />
              ) : (
                <>
              {/* Live Move Rating Feedback Strip (Expandable to Full Board-Grounded Move Explanation) */}
              {settings.showMoveRatings && (
                <div className="border-b border-[#E8E4DC]/10 bg-[#191714]">
                  {displayedMove?.classification ? (() => {
                    const isBestMove = displayedMove.classification === 'best';
                    const isExpanded = !isBestMove && explanationExpanded;
                    return (
                    <div className="px-4 py-3">
                      <div className="flex items-start gap-3">
                        <div className="mt-0.5 shrink-0">
                          <MoveBadge classification={displayedMove.classification} size="lg" />
                        </div>

                        <div
                          className={`min-w-0 flex-1 ${isBestMove ? '' : 'cursor-pointer group'}`}
                          onClick={isBestMove ? undefined : () => setExplanationExpanded((prev) => !prev)}
                          role={isBestMove ? undefined : 'button'}
                          tabIndex={isBestMove ? undefined : 0}
                          onKeyDown={
                            isBestMove
                              ? undefined
                              : (e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    setExplanationExpanded((prev) => !prev);
                                  }
                                }
                          }
                          aria-expanded={isBestMove ? undefined : isExpanded}
                          title={
                            isBestMove
                              ? undefined
                              : isExpanded
                                ? 'Collapse move explanation'
                                : 'Maximize for full move explanation'
                          }
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-[#F4F0E8] truncate">
                              {isFourWay && displayedMove.fourWayColor ? (
                                <>
                                  {FOURWAY_SEAT_MAP[displayedMove.fourWayColor].shortLabel} #{displayedMove.ply}{' '}
                                  {displayedMove.san}{' '}
                                </>
                              ) : (
                                <>
                                  {Math.ceil(displayedMove.ply / 2)}
                                  {displayedMove.color === 'w' ? '.' : '…'} {displayedMove.san}{' '}
                                </>
                              )}
                              <span aria-hidden="true">·</span>{' '}
                              <span style={{ color: CLASSIFICATION_META[displayedMove.classification].color }}>
                                {CLASSIFICATION_META[displayedMove.classification].label}
                              </span>
                              {displayedMove.isBotPremove && (
                                <span
                                  className="ml-1.5 font-mono-tabular text-[10px] font-semibold text-[#60A5FA]"
                                  title={
                                    displayedMove.premovePredictionHit
                                      ? 'Hikaru predicted your move and premoved in 0.1s!'
                                      : 'Hikaru premoved in 0.1s on a wrong prediction!'
                                  }
                                >
                                  ⚡ 0.1s {displayedMove.premovePredictionHit ? 'Predicted!' : 'Premove'}
                                </span>
                              )}
                            </span>

                            <div className="flex items-center gap-2 shrink-0">
                              {settings.showEvalBar && !isFourWay && (
                                <span className="font-mono-tabular text-xs text-[#9C968C]">
                                  {formattedEvalText}
                                </span>
                              )}
                              {!isBestMove && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExplanationExpanded((prev) => !prev);
                                  }}
                                  aria-label={
                                    isExpanded
                                      ? 'Minimize move explanation'
                                      : 'Maximize move explanation'
                                  }
                                  title={
                                    isExpanded
                                      ? 'Minimize explanation'
                                      : 'Maximize full explanation'
                                  }
                                  className="w-6 h-6 rounded-md bg-[#26231F] group-hover:bg-[#322E28] border border-[#E8E4DC]/12 flex items-center justify-center text-[#C69C53] transition-colors"
                                >
                                  {isExpanded ? (
                                    <Minimize2 className="w-3.5 h-3.5" />
                                  ) : (
                                    <Maximize2 className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>

                          {!isExpanded ? (
                            <>
                              {displayedMove.botTaunt ? (
                                <p className="text-xs italic text-[#E8AE78] mt-0.5 line-clamp-2">
                                  “{displayedMove.botTaunt}”
                                </p>
                              ) : (
                                <p className={`text-xs text-[#9C968C] mt-0.5 truncate ${isBestMove ? '' : 'group-hover:text-[#CFC8BC] transition-colors'}`}>
                                  {isBestMove
                                    ? `${displayedMove.san} is the best engine move`
                                    : (displayedMove.comment ??
                                        CLASSIFICATION_META[displayedMove.classification].description)}
                                </p>
                              )}
                            </>
                          ) : (
                            <div className="mt-2 space-y-2.5 max-h-52 overflow-y-auto arena-scroll pr-1">
                              {displayedMove.botTaunt && (
                                <p className="text-xs sm:text-[13px] italic text-[#E8AE78] leading-relaxed">
                                  “{displayedMove.botTaunt}”
                                </p>
                              )}
                              <p className="text-xs sm:text-[13px] text-[#E6E0D6] leading-relaxed">
                                {displayedMove.detailedExplanation ??
                                  displayedMove.comment ??
                                  CLASSIFICATION_META[displayedMove.classification].description}
                              </p>

                              {(displayedMove.bestMoveSan &&
                                displayedMove.bestMoveSan !== displayedMove.san &&
                                !displayedMove.isCheatMove) ||
                              (displayedMove.pvSan && displayedMove.pvSan.length > 1) ||
                              displayedMove.evalBefore ? (
                                <div className="pt-2 border-t border-[#E8E4DC]/10 space-y-1.5 text-[11px]">
                                  {displayedMove.evalBefore && settings.showEvalBar && (
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-[#8A847A]">Evaluation</span>
                                      <span className="font-mono-tabular text-[#D8D2C5]">
                                        {formatEvalShort(displayedMove.evalBefore)} →{' '}
                                        {formatEvalShort(displayedMove.evalAfter)}
                                      </span>
                                    </div>
                                  )}

                                  {displayedMove.bestMoveSan &&
                                    displayedMove.bestMoveSan !== displayedMove.san &&
                                    !displayedMove.isCheatMove && (
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[#8A847A]">Engine Best</span>
                                        <span className="font-mono-tabular font-semibold text-[#81B64C]">
                                          {displayedMove.bestMoveSan}
                                        </span>
                                      </div>
                                    )}

                                  {displayedMove.pvSan && displayedMove.pvSan.length > 1 && (
                                    <div className="flex items-start justify-between gap-3">
                                      <span className="text-[#8A847A] shrink-0">Line</span>
                                      <span className="font-mono-tabular text-[#B8B1A6] text-right leading-snug">
                                        {displayedMove.pvSan.slice(0, 7).join(' ')}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              ) : null}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    );
                  })() : (
                    <div className="px-4 py-3 min-h-[64px] flex items-center">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-[#D8D2C5]">
                          {moves.length === 0
                            ? `${activeVariant.name} · ${
                                isFourWay
                                  ? isBotVsBot
                                    ? '4-Bot Free-For-All'
                                    : `You (${FOURWAY_SEAT_MAP[fourWayPlayerColor].label}) vs 3 Bots`
                                  : isBotVsBot
                                    ? `${whiteBot.name} vs ${blackBot.name}`
                                    : `${activeBot.name} (${activeBot.eloLabel})`
                              }`
                            : 'Evaluating move…'}
                        </div>
                        <p className="text-xs text-[#8A847A] mt-0.5 line-clamp-1">
                          {moves.length === 0
                            ? variant === 'standard'
                              ? isBotVsBot
                                ? botMatchPaused
                                  ? 'Pick both bots above and press Start Bot Match.'
                                  : 'Live engine match in progress.'
                                : activeBot.description
                              : activeVariant.rulesSummary
                            : 'Calculating board-specific analysis and move rating.'}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Opening Name / Variant / Coin Flip / Double Turn / Review Bar */}
              {(currentOpening ||
                variant !== 'standard' ||
                modifiers.length > 0 ||
                coinFlipNotice ||
                !isLiveView ||
                gameOver) && (
                <div className="px-4 py-2 border-b border-[#E8E4DC]/8 bg-[#221F1B] flex items-center justify-between gap-2 text-xs">
                  <span className="text-[#B8B1A6] truncate">
                    {gameOver
                      ? gameOver.headline
                      : coinFlipNotice
                        ? coinFlipNotice
                        : modifiers.includes('double-move') && isLiveView
                          ? `${liveTurn === 'w' ? 'White' : 'Black'} · Move ${3 - subMovesLeft} of 2`
                          : currentOpening ?? activeVariant.name}
                  </span>
                  <div className="flex items-center gap-2.5 shrink-0">
                    {variant === 'custom' && (
                      <button
                        type="button"
                        onClick={() => handleOpenCustomEditor(false)}
                        className="inline-flex items-center gap-1 text-[#C69C53] hover:text-[#E2BC72] font-medium whitespace-nowrap shrink-0"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit Board</span>
                      </button>
                    )}
                    {!isLiveView && (
                      <button
                        type="button"
                        onClick={() => setViewPly(null)}
                        className="text-[#C69C53] hover:text-[#DDB46B] font-medium whitespace-nowrap shrink-0"
                      >
                        Back to live
                      </button>
                    )}
                    {gameOver && gameOverDismissed && (
                      <button
                        type="button"
                        onClick={() => setGameOverDismissed(false)}
                        className="text-[#81B64C] hover:text-[#98CE62] font-semibold whitespace-nowrap shrink-0"
                      >
                        Game Review
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Scrollable Algebraic Move List */}
              <div
                ref={moveListContainerRef}
                className="flex-1 min-h-[160px] overflow-y-auto arena-scroll px-2 py-2"
              >
                {moves.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-5 py-6">
                    <p className="text-sm font-medium text-[#B8B1A6]">
                      {isFourWay
                        ? isBotVsBot
                          ? botMatchPaused
                            ? '4-Bot Free-For-All Ready'
                            : `${fourWayBotProfiles.w.name} opens as White`
                          : fourWayPlayerColor === 'w'
                            ? 'Your move as White (4-Way Chess)'
                            : `${fourWayBotProfiles.w.name} opens as White`
                        : isBotVsBot
                          ? botMatchPaused
                            ? `${whiteBot.name} vs ${blackBot.name}`
                            : `${whiteBot.name} is opening as White`
                          : playerColor === 'w'
                            ? `Your move as White (${activeVariant.shortName})`
                            : `${activeBot.name} plays first as White`}
                    </p>
                    <p className="text-xs text-[#7D776E] mt-1.5 leading-relaxed">
                      {variant === 'fourway'
                        ? '4-Way Chess (14×14 cross, 160 squares): White → Light Grey → Black → Dark Grey clockwise. Pawns promote on their 8th rank; checkmating eliminates a player (+20 pts) until the last King stands.'
                        : variant === 'tinyhouse'
                          ? '4×4 board: Wazir steps 1 orthogonal, Fers steps 1 diagonal, Horse leaps an L-shape (blockable). Click captured pieces in your reserve to drop them.'
                          : variant === 'backrooms'
                            ? 'Backrooms Chess: Pawns take forward (1–2 on 1st move), diagonally ahead, or straight behind; 2-headed Knights also jump 2 diagonally; Bishops skip distance 2; Rooks capture 1 diagonally; Queens move like Rook + 1 diagonal; Kings cannot step diagonally backward.'
                            : variant === 'chess128'
                              ? '128-Square Chess (16×8): double-wide battlefield with 3 Queens, 4 Rooks, 4 Bishops, 4 Knights, and 16 Pawns per side.'
                              : variant === 'chess256'
                                ? '256-Square Chess (16×16): colossal 16×16 arena. Pawns may sprint up to 4 squares on their opening move, with en passant along the path.'
                                : variant === 'echo'
                                  ? 'Echo Chess: whenever a non-King piece makes a capture, it transforms into the piece it just took.'
                                  : variant === 'fischer'
                                    ? 'Fischer 960: click your King then click your castling Rook (or g/c square) to castle.'
                                    : variant === 'custom'
                                      ? 'Custom Chess: playing from your custom starting position. Click Edit Board above anytime to rearrange pieces.'
                                      : isBotVsBot
                                        ? botMatchPaused
                                          ? 'Choose your variant and both bots, then click Start Bot Match.'
                                          : 'Watch both bots play automatically, or enter Fullscreen for a pure board view.'
                                        : `Click or drag any piece to play.${
                                            settings.allowPremoves ? ' Queue premoves during the bot’s turn.' : ''
                                          }`}
                    </p>
                  </div>
                ) : isFourWay ? (
                  <div className="space-y-0.5">
                    {moves.map((m) => {
                      const seat = m.fourWayColor ?? 'w';
                      const pal = getFourWayPiecePalette(seat, settings.colorBrightness);
                      const seatMeta = FOURWAY_SEAT_MAP[seat];
                      const selected =
                        (isLiveView && m.ply === moves.length) || viewPly === m.ply;
                      return (
                        <button
                          key={m.ply}
                          type="button"
                          onClick={() => setViewPly(m.ply === moves.length ? null : m.ply)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left transition-colors ${
                            selected
                              ? 'bg-[#C69C53]/22 text-[#F5F2EB] font-semibold'
                              : 'odd:bg-[#23201C]/50 text-[#DCD6CA] hover:bg-[#2C2823]'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono-tabular text-[11px] text-[#7D776E] w-7 shrink-0">
                              {m.ply}.
                            </span>
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-black/45 shrink-0"
                              style={{ backgroundColor: pal.pieceFill }}
                              title={seatMeta.label}
                            />
                            <span className="font-mono-tabular text-[11px] text-[#9C968C] w-6 shrink-0">
                              {seatMeta.shortLabel}
                            </span>
                            <span className="font-mono-tabular text-xs sm:text-[13px] truncate">
                              {m.san}
                            </span>
                            {m.eliminatedPlayers && m.eliminatedPlayers.length > 0 && (
                              <span className="text-[10px] font-semibold text-[#E08982] shrink-0">
                                KO {m.eliminatedPlayers.map((c) => FOURWAY_SEAT_MAP[c].shortLabel).join(',')}
                              </span>
                            )}
                          </div>
                          {settings.showMoveRatings && m.classification && (
                            <MoveBadge classification={m.classification} size="inline" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    {moveRows.map((row) => {
                      const whiteSelected =
                        row.white &&
                        ((isLiveView && row.white.ply === moves.length) || viewPly === row.white.ply);
                      const blackSelected =
                        row.black &&
                        ((isLiveView && row.black.ply === moves.length) || viewPly === row.black.ply);

                      return (
                        <div
                          key={row.num}
                          className="grid grid-cols-[36px_1fr_1fr] items-center text-sm rounded-md odd:bg-[#23201C]/50"
                        >
                          <span className="font-mono-tabular text-xs text-[#7D776E] pl-2.5 py-1.5 select-none">
                            {row.num}.
                          </span>

                          {row.white ? (
                            <button
                              type="button"
                              onClick={() =>
                                setViewPly(row.white!.ply === moves.length ? null : row.white!.ply)
                              }
                              className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded text-left transition-colors ${
                                whiteSelected
                                  ? 'bg-[#C69C53]/22 text-[#F5F2EB] font-semibold'
                                  : 'text-[#DCD6CA] hover:bg-[#2C2823]'
                              }`}
                            >
                              <span className="font-mono-tabular text-xs sm:text-[13px]">{row.white.san}</span>
                              {settings.showMoveRatings && row.white.classification && (
                                <MoveBadge classification={row.white.classification} size="inline" />
                              )}
                            </button>
                          ) : (
                            <div />
                          )}

                          {row.black ? (
                            <button
                              type="button"
                              onClick={() =>
                                setViewPly(row.black!.ply === moves.length ? null : row.black!.ply)
                              }
                              className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded text-left transition-colors ${
                                blackSelected
                                  ? 'bg-[#C69C53]/22 text-[#F5F2EB] font-semibold'
                                  : 'text-[#DCD6CA] hover:bg-[#2C2823]'
                              }`}
                            >
                              <span className="font-mono-tabular text-xs sm:text-[13px]">{row.black.san}</span>
                              {settings.showMoveRatings && row.black.classification && (
                                <MoveBadge classification={row.black.classification} size="inline" />
                              )}
                            </button>
                          ) : (
                            <div />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Move History Step Controls */}
              <div className="px-3 py-2 border-t border-[#E8E4DC]/8 bg-[#1A1815] flex items-center justify-between gap-1">
                <button
                  type="button"
                  disabled={moves.length === 0 || viewPly === 0}
                  onClick={() => setViewPly(0)}
                  aria-label="First position"
                  className="flex-1 h-8 rounded-md flex items-center justify-center text-[#B8B1A6] hover:bg-[#2A2723] hover:text-[#F4F0E8] disabled:opacity-30 transition-colors"
                >
                  <ChevronFirst className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={moves.length === 0 || viewPly === 0}
                  onClick={() =>
                    setViewPly((prev) =>
                      prev === null ? Math.max(0, moves.length - 1) : Math.max(0, prev - 1),
                    )
                  }
                  aria-label="Previous move"
                  className="flex-1 h-8 rounded-md flex items-center justify-center text-[#B8B1A6] hover:bg-[#2A2723] hover:text-[#F4F0E8] disabled:opacity-30 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={isLiveView}
                  onClick={() =>
                    setViewPly((prev) => {
                      if (prev === null || prev + 1 >= moves.length) return null;
                      return prev + 1;
                    })
                  }
                  aria-label="Next move"
                  className="flex-1 h-8 rounded-md flex items-center justify-center text-[#B8B1A6] hover:bg-[#2A2723] hover:text-[#F4F0E8] disabled:opacity-30 transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={isLiveView}
                  onClick={() => setViewPly(null)}
                  aria-label="Latest move"
                  className="flex-1 h-8 rounded-md flex items-center justify-center text-[#B8B1A6] hover:bg-[#2A2723] hover:text-[#F4F0E8] disabled:opacity-30 transition-colors"
                >
                  <ChevronLast className="w-4 h-4" />
                </button>
              </div>
                </>
              )}

              {/* Match Action Controls */}
              <div className="p-3 border-t border-[#E8E4DC]/10 bg-[#1B1916] grid grid-cols-5 gap-1.5">
                {isBotVsBot ? (
                  <button
                    type="button"
                    disabled={Boolean(gameOver) || isCustomEditorActive}
                    onClick={() => setBotMatchPaused((prev) => !prev)}
                    className="py-2 px-1.5 rounded-lg bg-[#26231F] hover:bg-[#312D28] disabled:opacity-35 text-[11px] font-medium text-[#E8E4DC] flex flex-col items-center gap-1 transition-colors whitespace-nowrap"
                  >
                    {botMatchPaused ? (
                      <Play className="w-4 h-4 text-[#81B64C]" />
                    ) : (
                      <Pause className="w-4 h-4 text-[#C69C53]" />
                    )}
                    {botMatchPaused ? (moves.length === 0 ? 'Start' : 'Resume') : 'Pause'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={moves.length === 0 || isCustomEditorActive}
                    className="py-2 px-1.5 rounded-lg bg-[#26231F] hover:bg-[#312D28] disabled:opacity-35 text-[11px] font-medium text-[#E8E4DC] flex flex-col items-center gap-1 transition-colors whitespace-nowrap"
                  >
                    <Undo2 className="w-4 h-4 text-[#B8B1A6]" />
                    Undo
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (isFourWay) {
                      setFourWayOrientation(
                        (prev) => FOURWAY_CW_ORDER[(FOURWAY_CW_ORDER.indexOf(prev) + 1) % 4],
                      );
                    } else {
                      setOrientation((prev) => (prev === 'w' ? 'b' : 'w'));
                    }
                  }}
                  title={isFourWay ? 'Rotate board 90° clockwise' : 'Flip board'}
                  className="py-2 px-1.5 rounded-lg bg-[#26231F] hover:bg-[#312D28] text-[11px] font-medium text-[#E8E4DC] flex flex-col items-center gap-1 transition-colors whitespace-nowrap"
                >
                  <FlipVertical2 className="w-4 h-4 text-[#B8B1A6]" />
                  {isFourWay ? 'Rotate' : 'Flip'}
                </button>

                <button
                  type="button"
                  onClick={enterFullscreen}
                  className="py-2 px-1.5 rounded-lg bg-[#26231F] hover:bg-[#312D28] text-[11px] font-medium text-[#E8E4DC] flex flex-col items-center gap-1 transition-colors whitespace-nowrap"
                >
                  <Maximize2 className="w-4 h-4 text-[#C69C53]" />
                  Full
                </button>

                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="py-2 px-1.5 rounded-lg bg-[#26231F] hover:bg-[#312D28] text-[11px] font-medium text-[#E8E4DC] flex flex-col items-center gap-1 transition-colors whitespace-nowrap"
                >
                  <Settings className="w-4 h-4 text-[#B8B1A6]" />
                  Settings
                </button>

                {gameOver || isBotVsBot ? (
                  <button
                    type="button"
                    onClick={restartCurrentMatch}
                    className="py-2 px-1.5 rounded-lg bg-[#81B64C] hover:bg-[#90C55B] text-[11px] font-semibold text-[#141A0E] flex flex-col items-center gap-1 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-4 h-4" />
                    Restart
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleResign}
                    disabled={moves.length === 0}
                    className="py-2 px-1.5 rounded-lg bg-[#26231F] hover:bg-[#3A2524] disabled:opacity-35 text-[11px] font-medium text-[#E08982] flex flex-col items-center gap-1 transition-colors whitespace-nowrap"
                  >
                    <Flag className="w-4 h-4" />
                    Resign
                  </button>
                )}
              </div>
            </aside>
          </div>
        )}
      </main>

      {/* Settings Modal */}
      <SettingsModal
        isOpen={settingsOpen}
        settings={settings}
        onUpdate={updateSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {/* End-of-Game Summary Modal */}
      <GameOverModal
        gameOver={gameOver}
        dismissed={gameOverDismissed}
        matchMode={matchMode}
        variant={variant}
        bot={activeBot}
        whiteBot={whiteBot}
        blackBot={blackBot}
        fourWayBots={fourWayBotProfiles}
        playerColor={playerColor}
        fourWayPlayerColor={fourWayPlayerColor}
        moves={moves}
        showMoveRatings={settings.showMoveRatings}
        whitePieceColor={settings.whitePieceColor}
        blackPieceColor={settings.blackPieceColor}
        whiteSquareColor={settings.whiteSquareColor}
        blackSquareColor={settings.blackSquareColor}
        colorBrightness={settings.colorBrightness}
        onDismiss={() => setGameOverDismissed(true)}
        onJumpToPly={(ply) => {
          setViewPly(ply === moves.length ? null : ply);
          setGameOverDismissed(true);
        }}
        onRematch={() =>
          variant === 'custom'
            ? restartCurrentMatch()
            : variant === 'fourway'
              ? matchMode === 'bot-vs-bot'
                ? startFourWayBotMatch(fourWayBots, true)
                : startFourWayHumanMatch(fourWayBots, fourWaySideChoice)
              : matchMode === 'bot-vs-bot'
                ? startBotVsBotMatch(whiteBotId, blackBotId, true, variant)
                : startHumanMatch(botId, sideChoice, variant)
        }
        onEditCustomBoard={variant === 'custom' ? () => handleOpenCustomEditor(false) : undefined}
        onChooseOpponent={() => {
          setGameOverDismissed(true);
          setActiveView('opponents');
        }}
      />
    </div>
  );
}
