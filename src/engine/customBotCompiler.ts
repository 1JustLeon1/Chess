import type { PieceSymbol } from 'chess.js';
import type {
  BotProfile,
  CustomBotConfig,
  CustomPieceWeights,
  CustomTargetQuality,
} from '../types/chess';

export interface CustomBotPreset {
  id: string;
  label: string;
  prompt: string;
}

export const DEFAULT_CUSTOM_BOT_PROMPT =
  'Play like a 3000 elo player who will protect their knights at all cost and will always try deviously good knight plays and forks.';

export const CUSTOM_BOT_PRESETS: CustomBotPreset[] = [
  {
    id: 'knight-forker',
    label: '3000 Elo Knight Forker',
    prompt:
      'Play like a 3000 elo player who will protect their knights at all cost and will always try deviously good knight plays and forks.',
  },
  {
    id: 'inaccuracy-bot',
    label: 'Inaccuracy Artist',
    prompt: 'A bot who will always try to play inaccuracies.',
  },
  {
    id: 'bongcloud-gm',
    label: 'Bongcloud Chaos GM',
    prompt:
      'Play like a 2600 elo player who refuses to castle, marches the king forward early, and launches aggressive attacks with checks.',
  },
  {
    id: 'queen-hunter',
    label: 'Queen Assassin',
    prompt:
      'A 2400 elo player obsessed with hunting the enemy queen, trading pieces early, and grinding clean endgames.',
  },
  {
    id: 'rook-sac',
    label: 'Rook Sacrifice Maniac',
    prompt:
      'Play like a 2800 elo Mikhail Tal who loves sacrificing rooks, chasing brilliant moves, and relentlessly attacking the king.',
  },
];

const PIECE_LABELS: Record<PieceSymbol, { singular: string; plural: string }> = {
  p: { singular: 'Pawn', plural: 'Pawns' },
  n: { singular: 'Knight', plural: 'Knights' },
  b: { singular: 'Bishop', plural: 'Bishops' },
  r: { singular: 'Rook', plural: 'Rooks' },
  q: { singular: 'Queen', plural: 'Queens' },
  k: { singular: 'King', plural: 'Kings' },
};

const PIECE_PATTERNS: Array<{ piece: PieceSymbol; regex: RegExp }> = [
  { piece: 'n', regex: /\b(knights?|hors(?:e|es|ey|eys|ie|ies)|pon(?:y|ies)|steeds?|cavalry)\b/i },
  { piece: 'b', regex: /\b(bishops?|snipers?|diagonals?)\b/i },
  { piece: 'r', regex: /\b(rooks?|towers?)\b/i },
  { piece: 'q', regex: /\b(queens?|ladies)\b/i },
  { piece: 'p', regex: /\b(pawns?|peasants?|foot\s*soldiers?)\b/i },
  { piece: 'k', regex: /\b(kings?|monarchs?|bongcloud)\b/i },
];

function emptyPieceWeights(): Record<PieceSymbol, CustomPieceWeights> {
  return {
    p: { protect: 0, favorite: 0, huntEnemy: 0, sacrifice: 0 },
    n: { protect: 0, favorite: 0, huntEnemy: 0, sacrifice: 0 },
    b: { protect: 0, favorite: 0, huntEnemy: 0, sacrifice: 0 },
    r: { protect: 0, favorite: 0, huntEnemy: 0, sacrifice: 0 },
    q: { protect: 0, favorite: 0, huntEnemy: 0, sacrifice: 0 },
    k: { protect: 0, favorite: 0, huntEnemy: 0, sacrifice: 0 },
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function detectPiecesInText(text: string): PieceSymbol[] {
  const found: PieceSymbol[] = [];
  for (const { piece, regex } of PIECE_PATTERNS) {
    if (regex.test(text)) found.push(piece);
  }
  return found;
}

function extractElo(text: string): { elo: number; explicit: boolean } {
  // Explicit Elo number patterns: "3000 elo", "elo 1400", "play like a 2200", "rated 800", "-500 elo"
  const patterns = [
    /(-?\d{2,4})\s*(?:elo|rating|rated|fide|uscf|player|bot|level|strength)\b/i,
    /\b(?:elo|rating|rated|strength|level)\s*(?:of|at|around|about|:|=)?\s*(-?\d{2,4})\b/i,
    /\b(?:play|plays|playing)\s+(?:like|at)\s+(?:a|an)?\s*(-?\d{3,4})\b/i,
    /\b(-?\d{3,4})\s*-\s*elo\b/i,
  ];
  for (const rx of patterns) {
    const m = text.match(rx);
    if (m) {
      const val = parseInt(m[1], 10);
      if (!Number.isNaN(val) && val >= -500 && val <= 4000) {
        return { elo: clamp(val, 100, 3600), explicit: true };
      }
    }
  }

  // Named strength tiers
  if (/\b(stockfish|superhuman|unbeatable|god\s*mode|godlike|perfect\s*play|engine\s*strength|max\s*strength)\b/i.test(text)) {
    return { elo: 3400, explicit: true };
  }
  if (/\b(super\s*gm|magnus|carlsen|kasparov|fischer|hikaru|nakamura|tal|mikhail\s*tal|world\s*champion)\b/i.test(text)) {
    return { elo: 2900, explicit: true };
  }
  if (/\b(grandmaster|grand\s*master|\bgm\b)\b/i.test(text)) {
    return { elo: 2700, explicit: true };
  }
  if (/\b(international\s*master|\bim\b|fide\s*master|\bfm\b|master|genius|deviously\s+good|elite|pro\b)\b/i.test(text)) {
    return { elo: 2400, explicit: true };
  }
  if (/\b(expert|strong|very\s+good|smart|sharp\s+player|advanced)\b/i.test(text)) {
    return { elo: 2100, explicit: true };
  }
  if (/\b(intermediate|club\s+player|average|decent|casual|okay)\b/i.test(text)) {
    return { elo: 1450, explicit: true };
  }
  if (/\b(beginner|novice|newbie|amateur|weak|bad\s+player)\b/i.test(text)) {
    return { elo: 600, explicit: true };
  }
  if (/\b(complete\s+beginner|terrible|horrible|clueless|noob|dumb|idiotic|random\s+moves)\b/i.test(text)) {
    return { elo: 250, explicit: true };
  }

  return { elo: 2200, explicit: false };
}

function detectTargetQuality(text: string): CustomTargetQuality {
  if (
    /\b(lose\s+on\s+purpose|get\s+checkmated|get\s+mated|self[\s-]*mate|throw\s+the\s+game|worst\s+possible|worst\s+moves?|always\s+lose|suicide|help\s+me\s+win)\b/i.test(
      text,
    )
  ) {
    return 'worst';
  }
  if (
    /\b(always\s+draw|try\s+to\s+draw|keep\s+it\s+(?:0\.00|equal|even|drawn)|0\.00|draw\s*fish|stalemate\s+seeker|force\s+a?\s*draw|equalize\s+every)\b/i.test(
      text,
    )
  ) {
    return 'draw';
  }
  // Check explicit move-rating targeting (avoiding negated forms like "never blunder" or "no inaccuracies")
  const hasNegatedInaccuracy = /\b(no|never|avoid|without|zero)\s+(?:any\s+)?inaccurac(?:y|ies)\b/i.test(text);
  const hasNegatedMistake = /\b(no|never|avoid|without|zero)\s+(?:any\s+)?mistakes?\b/i.test(text);
  const hasNegatedBlunder = /\b(no|never|avoid|without|zero)\s+(?:any\s+)?blunders?\b/i.test(text);

  if (
    !hasNegatedInaccuracy &&
    /\b(inaccurac(?:y|ies)|inaccurate|dubious\s+moves?|slightly\s+bad\s+moves?|\?!)\b/i.test(text)
  ) {
    return 'inaccuracy';
  }
  if (
    !hasNegatedMistake &&
    /\b(play\s+mistakes?|always\s+(?:make|play)\s+mistakes?|only\s+mistakes?|try\s+to\s+(?:make|play)\s+mistakes?|mistake\s+bot)\b/i.test(
      text,
    )
  ) {
    return 'mistake';
  }
  if (
    !hasNegatedBlunder &&
    /\b(always\s+blunder|only\s+blunders?|play\s+blunders?|try\s+to\s+blunder|blunder\s+bot|blunder\s+everything|hang\s+(?:all\s+)?(?:its|their|my)?\s*pieces)\b/i.test(
      text,
    )
  ) {
    return 'blunder';
  }
  if (
    /\b(brilliant|sacrifices?|gambits?|mikhail\s*tal|flashy|spectacular|dazzling|!!)\b/i.test(text)
  ) {
    return 'brilliant';
  }
  if (/\b(only\s+excellent|always\s+excellent|excellent\s+moves?)\b/i.test(text)) {
    return 'excellent';
  }
  if (/\b(only\s+good\s+moves?|always\s+play\s+good\s+moves?|mediocre\s+moves?)\b/i.test(text)) {
    return 'good';
  }
  if (/\b(only\s+best\s+moves?|always\s+play\s+(?:the\s+)?best|engine\s+best|perfect\s+moves?)\b/i.test(text)) {
    return 'best';
  }
  return 'normal';
}

function getIntensityMultiplier(clause: string): number {
  if (
    /\b(at\s+all\s+costs?|with\s+(?:its|their|my)\s+life|obsessed|maniac|fanatic|only\s+ever|above\s+all|never\s+ever|desperately|extreme(?:ly)?|100%|always)\b/i.test(
      clause,
    )
  ) {
    return 1.5;
  }
  if (/\b(very|really|super|heavily|strongly|deviously|relentlessly|constantly|every\s+turn)\b/i.test(clause)) {
    return 1.25;
  }
  if (/\b(slightly|sometimes|occasionally|a\s+bit|mildly)\b/i.test(clause)) {
    return 0.65;
  }
  return 1.0;
}

export function compileCustomBotPrompt(rawPrompt: string, userCustomName?: string): CustomBotConfig {
  const prompt = rawPrompt.trim() || DEFAULT_CUSTOM_BOT_PROMPT;
  const lower = prompt.toLowerCase();

  const pieces = emptyPieceWeights();
  const eloInfo = extractElo(prompt);
  let targetElo = eloInfo.elo;
  const targetQuality = detectTargetQuality(prompt);

  // If the prompt targets a specific move quality without naming an Elo, pick a fitting display Elo
  if (!eloInfo.explicit) {
    if (targetQuality === 'inaccuracy') targetElo = 1350;
    else if (targetQuality === 'mistake') targetElo = 950;
    else if (targetQuality === 'blunder') targetElo = 450;
    else if (targetQuality === 'worst') targetElo = 100;
    else if (targetQuality === 'brilliant') targetElo = 2750;
    else if (targetQuality === 'best') targetElo = 3300;
    else if (targetQuality === 'draw') targetElo = 2300;
  }

  let forkWeight = 0;
  let checkWeight = 0;
  let aggression = 0;
  let tradePreference = 0;
  let centerControl = 0;
  let castlingPreference = 0;
  let promotionGreed = 0;
  let preferUnderpromoKnight = false;
  let cheatChance = 0;

  // Split into meaningful clauses so piece-specific directives bind cleanly to the exact piece mentioned
  const clauses = prompt
    .split(/(?:[.!?;,\n]+|\b(?:and|but|while|who|that|which|then)\b)/i)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);

  let lastMentionedPieces: PieceSymbol[] = [];

  for (const clause of clauses) {
    const mult = getIntensityMultiplier(clause);
    const mentioned = detectPiecesInText(clause);
    const activePieces = mentioned.length > 0 ? mentioned : lastMentionedPieces;
    if (mentioned.length > 0) {
      lastMentionedPieces = mentioned;
    }

    const isEnemyContext =
      /\b(enemy|opponent(?:'s|s)?|their\s+opponent|my\s+opponent|hunter|hunt|kill|destroy|eliminate|capture|snipe|target|take\s+(?:down|out)|murder|assassinate)\b/i.test(
        clause,
      ) && !/\bprotect\s+their\b/i.test(clause);

    // 1. Protect / Never lose / Keep safe / Never trade
    const isProtect =
      /\b(protect|guard|defend|save|keep\s+(?:the\s+|their\s+|its\s+|my\s+)?(?:\w+\s+)?safe|cherish|value|treasure|preserve|never\s+(?:lose|sacrifice|sac|hang|trade|give\s+up)|don'?t\s+(?:lose|sacrifice|sac|hang|trade)|refuse\s+to\s+(?:lose|trade|sacrifice))\b/i.test(
        clause,
      );
    if (isProtect && activePieces.length > 0) {
      for (const p of activePieces) {
        if (p === 'k' && /\b(safe|protect|guard)\b/i.test(clause)) {
          castlingPreference = clamp(castlingPreference + 1.4 * mult, -2, 2);
          aggression = clamp(aggression - 0.3, -1.5, 3);
        } else {
          pieces[p].protect = clamp(pieces[p].protect + 2.0 * mult, 0, 3);
        }
      }
    }

    // 2. Sacrifice specific piece
    const isSac =
      /\b(sac(?:rifice|rificing|s)?|gambit|throw\s+away|offer\s+up|kamikaze)\b/i.test(clause) &&
      !/\b(never|don'?t|avoid|refuse\s+to)\s+(?:ever\s+)?sac/i.test(clause);
    if (isSac) {
      if (activePieces.length > 0) {
        for (const p of activePieces) {
          pieces[p].sacrifice = clamp(pieces[p].sacrifice + 1.8 * mult, 0, 3);
        }
      } else {
        aggression = clamp(aggression + 1.1 * mult, -1.5, 3);
      }
    }

    // 3. Hunt / Target enemy piece
    const isHunt =
      /\b(hunt|kill|destroy|eliminate|assassinate|snipe|murder|capture|target|go\s+after|chase|trap|trade\s+(?:off\s+)?(?:the\s+)?(?:enemy\s+)?)\b/i.test(
        clause,
      );
    if (isHunt && activePieces.length > 0 && (isEnemyContext || /\btrade\s+(?:off\s+)?queens?\b/i.test(clause))) {
      for (const p of activePieces) {
        pieces[p].huntEnemy = clamp(pieces[p].huntEnemy + 1.9 * mult, 0, 3);
      }
    }

    // 4. Favor / Use / Obsessed with / Play with specific piece
    const isAvoidPiece =
      /\b(never\s+move|don'?t\s+move|refuse\s+to\s+move|hate|ignore|never\s+use|without\s+moving)\b/i.test(clause);
    const isFavorPiece =
      !isAvoidPiece &&
      !isEnemyContext &&
      /\b(play(?:s|ing)?|use|love(?:s|ing)?|favor|focus|obsess(?:ed)?|specialist|master|main|only\s+move|push|storm|march|raid|active|outpost|maneuver|jump|hop|leap|fork|sneaky|devious|tricky|awesome|good|great|clever|crazy|wild|bongcloud)\b/i.test(
        clause,
      );
    if (isAvoidPiece && mentioned.length > 0) {
      for (const p of mentioned) {
        pieces[p].favorite = clamp(pieces[p].favorite - 1.5, -1.5, 3);
      }
    } else if (isFavorPiece && mentioned.length > 0) {
      for (const p of mentioned) {
        if (p === 'k' && !/\b(bongcloud|march|walk|active\s+king|attack\s+with\s+(?:the\s+)?king|king\s+charge|lead\s+with\s+(?:the\s+)?king)\b/i.test(clause)) {
          continue;
        }
        pieces[p].favorite = clamp(pieces[p].favorite + 1.75 * mult, -1.5, 3);
      }
    }

    // 5. Forks & Double Attacks
    if (/\b(forks?|forking|double\s+attacks?|royal\s+fork|family\s+fork|skewer|tricky|devious|sneaky|tactical\s+traps?)\b/i.test(clause)) {
      forkWeight = clamp(forkWeight + 1.9 * mult, 0, 3);
      if (/\b(devious|sneaky|tricky|tactical)\b/i.test(clause)) {
        aggression = clamp(aggression + 0.9 * mult, -1.5, 3);
      }
    }

    // 6. Checks & King Hunts
    if (
      /\b(checks?|checking|harass(?:ing)?\s+the\s+king|king\s+hunt|chase\s+the\s+king|always\s+check|checkmate\s+hunter)\b/i.test(
        clause,
      ) &&
      !/\b(get\s+checkmated|checkmate\s+me)\b/i.test(clause)
    ) {
      checkWeight = clamp(checkWeight + 1.8 * mult, 0, 3);
      aggression = clamp(aggression + 0.7 * mult, -1.5, 3);
    }

    // 7. Aggression vs Defensive/Solid
    if (
      /\b(aggressive|attack(?:ing|s|er)?|violent|ruthless|relentless|sharp|wild|chaos|chaotic|berserk|hyper[\s-]*aggressive|bloodthirsty|all[\s-]*out|vicious|brutal|reckless)\b/i.test(
        clause,
      )
    ) {
      aggression = clamp(aggression + 1.7 * mult, -1.5, 3);
    }
    if (
      /\b(defensive|solid|safe|cautious|passive|fortress|turtle|positional|calm|patient|petrosian|karpov|prophylactic|slow|quiet)\b/i.test(
        clause,
      )
    ) {
      aggression = clamp(aggression - 1.0 * mult, -1.5, 3);
    }

    // 8. Trade Preference
    if (/\b(avoid\s+trades?|no\s+trades?|never\s+trade|keep\s+pieces|avoid\s+exchanges?|complex\s+middlegame)\b/i.test(clause)) {
      tradePreference = clamp(tradePreference - 1.5 * mult, -2, 2);
    } else if (/\b(trade\s+(?:everything|pieces|early|often|down)|liquidat(?:e|ing)|simplif(?:y|ying)|endgame\s+grind|swap\s+pieces)\b/i.test(clause)) {
      tradePreference = clamp(tradePreference + 1.5 * mult, -2, 2);
    }

    // 9. Center Control vs Flank/Weird
    if (/\b(center|central|outpost|classical|dominate\s+the\s+middle)\b/i.test(clause)) {
      centerControl = clamp(centerControl + 1.3 * mult, -1.5, 2);
    }
    if (/\b(flank|edge|rim|weird|unusual|bizarre|unorthodox|offbeat|crab|a4\s*h4)\b/i.test(clause)) {
      centerControl = clamp(centerControl - 1.2 * mult, -1.5, 2);
    }

    // 10. Castling / Bongcloud / King March
    if (/\b(bongcloud|never\s+castle|refuse\s+to\s+castle|don'?t\s+castle|no\s+castling|king\s+(?:walk|march|charge|raid)|march\s+(?:the\s+|its\s+|their\s+)?king)\b/i.test(clause)) {
      castlingPreference = clamp(castlingPreference - 2.0, -2, 2);
      pieces.k.favorite = clamp(pieces.k.favorite + 1.8 * mult, -1.5, 3);
    } else if (/\b(castle\s+early|always\s+castle|safe\s+king|king\s+safety)\b/i.test(clause)) {
      castlingPreference = clamp(castlingPreference + 1.6 * mult, -2, 2);
    }

    // 11. Pawn Storm & Promotion
    if (/\b(pawn\s+storm|push\s+pawns?|promote|promotion|passed\s+pawns?|make\s+queens?|queen\s+rush)\b/i.test(clause)) {
      promotionGreed = clamp(promotionGreed + 1.6 * mult, 0, 2.5);
      pieces.p.favorite = clamp(pieces.p.favorite + 1.2 * mult, -1.5, 3);
    }
    if (/\b(underpromot(?:e|ion)|promote\s+to\s+(?:a\s+)?knight)\b/i.test(clause)) {
      preferUnderpromoKnight = true;
      promotionGreed = clamp(promotionGreed + 1.2, 0, 2.5);
    }

    // 12. Optional Illegal / Cheating moves if explicitly requested
    if (/\b(cheat(?:s|ing|er)?|illegal\s+moves?|break\s+the\s+rules|hack(?:s|ing|er)?|teleport)\b/i.test(clause)) {
      cheatChance = clamp(cheatChance + 0.28 * mult, 0, 0.45);
    }
  }

  // If the prompt mentions "knight plays" or "knight forks" generally, make sure both forkWeight & knight favorite are strong
  if (/\bknight\s+(?:plays?|tactics?|tricks?|forks?|outposts?|jumps?)\b/i.test(lower)) {
    pieces.n.favorite = Math.max(pieces.n.favorite, 2.3);
    forkWeight = Math.max(forkWeight, 2.0);
  }
  if (/\bpawn\s+storm\b/i.test(lower)) {
    pieces.p.favorite = Math.max(pieces.p.favorite, 2.2);
    promotionGreed = Math.max(promotionGreed, 1.8);
    aggression = Math.max(aggression, 1.4);
  }
  if (/\bqueen\s+(?:raid|rush|attack|early)\b/i.test(lower)) {
    pieces.q.favorite = Math.max(pieces.q.favorite, 2.2);
    aggression = Math.max(aggression, 1.4);
  }

  // Determine whether to skip opening book so personality kicks in right on Move 1
  const hasPieceStyle = (['p', 'n', 'b', 'r', 'q', 'k'] as PieceSymbol[]).some(
    (p) =>
      pieces[p].favorite >= 1.0 ||
      pieces[p].protect >= 1.5 ||
      pieces[p].sacrifice >= 1.0 ||
      pieces[p].huntEnemy >= 1.0,
  );
  const skipBook =
    targetQuality !== 'normal' ||
    hasPieceStyle ||
    forkWeight >= 1.2 ||
    checkWeight >= 1.2 ||
    castlingPreference <= -1.0 ||
    centerControl <= -0.8 ||
    cheatChance > 0;

  // Build clean, concise human-readable traits list
  const traits: string[] = [];
  if (targetQuality === 'inaccuracy') traits.push('Target: Inaccuracy (?!)');
  else if (targetQuality === 'mistake') traits.push('Target: Mistake (?)');
  else if (targetQuality === 'blunder') traits.push('Target: Blunder (??)');
  else if (targetQuality === 'worst') traits.push('Self-Sabotage');
  else if (targetQuality === 'draw') traits.push('0.00 Equilibrium');
  else if (targetQuality === 'brilliant') traits.push('Sacrifice & Brilliant (!!)');
  else if (targetQuality === 'excellent') traits.push('Target: Excellent');
  else if (targetQuality === 'good') traits.push('Target: Good Moves');
  else if (targetQuality === 'best') traits.push('Engine Best');

  if (targetQuality === 'normal' || eloInfo.explicit) {
    traits.push(`${targetElo} Elo Strength`);
  }

  for (const p of ['n', 'q', 'r', 'b', 'p', 'k'] as PieceSymbol[]) {
    const w = pieces[p];
    const lbl = PIECE_LABELS[p];
    if (w.protect >= 2.2) traits.push(`Protect ${lbl.plural} (At All Cost)`);
    else if (w.protect >= 1.0) traits.push(`Guard ${lbl.plural}`);
    if (w.favorite >= 1.5) traits.push(`Favor ${lbl.singular} Plays`);
    else if (w.favorite <= -1.0) traits.push(`Avoid Moving ${lbl.plural}`);
    if (w.huntEnemy >= 1.2) traits.push(`Hunt Enemy ${lbl.singular}`);
    if (w.sacrifice >= 1.2) traits.push(`Sacrifice ${lbl.plural}`);
  }

  if (forkWeight >= 1.4) traits.push('Fork & Setup Hunter');
  if (checkWeight >= 1.2) traits.push('Relentless Checks');
  if (aggression >= 1.3) traits.push('Sharp & Aggressive');
  else if (aggression <= -0.8) traits.push('Solid & Defensive');
  if (tradePreference >= 1.1) traits.push('Simplify & Trade');
  else if (tradePreference <= -1.1) traits.push('Avoid Trades');
  if (castlingPreference <= -1.2) traits.push('No Castling / King Walk');
  else if (castlingPreference >= 1.2) traits.push('Early Castling');
  if (promotionGreed >= 1.3) traits.push(preferUnderpromoKnight ? 'Underpromote to Knight' : 'Promotion Rush');
  if (cheatChance > 0) traits.push('Rule-Breaking Moves');

  if (traits.length === 0) {
    traits.push(`${targetElo} Elo Strength`, 'Balanced Custom Style');
  }

  // Pick fitting emblem piece, accent color, auto-name, and role
  let emblemPiece: PieceSymbol = 'k';
  let topPieceScore = 0;
  for (const p of ['n', 'q', 'r', 'b', 'p', 'k'] as PieceSymbol[]) {
    const score =
      pieces[p].favorite * 1.2 +
      pieces[p].protect * 1.1 +
      pieces[p].sacrifice * 1.0 +
      pieces[p].huntEnemy * 0.8;
    if (score > topPieceScore) {
      topPieceScore = score;
      emblemPiece = p;
    }
  }
  if (topPieceScore === 0) {
    if (forkWeight >= 1.4) emblemPiece = 'n';
    else if (targetQuality === 'brilliant' || aggression >= 1.3) emblemPiece = 'q';
    else if (targetQuality === 'inaccuracy' || targetQuality === 'mistake') emblemPiece = 'b';
    else if (targetQuality === 'blunder' || targetQuality === 'worst') emblemPiece = 'p';
  }

  let emblemAccent = '#C69C53';
  if (targetQuality === 'inaccuracy') emblemAccent = '#E6B830';
  else if (targetQuality === 'mistake') emblemAccent = '#E58F2A';
  else if (targetQuality === 'blunder' || targetQuality === 'worst') emblemAccent = '#CA3431';
  else if (targetQuality === 'brilliant') emblemAccent = '#1BADA6';
  else if (targetQuality === 'draw') emblemAccent = '#6E93B5';
  else if (cheatChance > 0) emblemAccent = '#9B5DE5';
  else if (aggression >= 1.3 || checkWeight >= 1.4) emblemAccent = '#D15B4B';
  else if (pieces.n.favorite >= 1.5 || forkWeight >= 1.5) emblemAccent = '#38B2AC';
  else if (aggression <= -0.8) emblemAccent = '#6C8EAD';

  const autoName = generateAutoBotName(targetQuality, targetElo, pieces, forkWeight, aggression, castlingPreference, cheatChance);
  const name = userCustomName?.trim() ? userCustomName.trim() : autoName;

  const eloLabel =
    targetQuality === 'inaccuracy' && !eloInfo.explicit
      ? '?! Bot'
      : targetQuality === 'mistake' && !eloInfo.explicit
        ? '? Bot'
        : targetQuality === 'blunder' && !eloInfo.explicit
          ? '?? Bot'
          : targetQuality === 'worst' && !eloInfo.explicit
            ? '-500 Elo'
            : targetQuality === 'draw' && !eloInfo.explicit
              ? '0.00 Elo'
              : `${targetElo} Elo`;

  const role =
    targetQuality === 'inaccuracy'
      ? 'Inaccuracy Specialist'
      : targetQuality === 'mistake'
        ? 'Mistake Generator'
        : targetQuality === 'blunder'
          ? 'Chaos Blunderer'
          : targetQuality === 'brilliant'
            ? 'Custom Sacrifice AI'
            : targetQuality === 'draw'
              ? 'Custom Equalizer'
              : targetQuality === 'worst'
                ? 'Custom Self-Saboteur'
                : 'Custom Prompt AI';

  const openingStyle = traits.slice(0, 2).join(' · ');

  return {
    prompt,
    name,
    autoName,
    targetElo,
    eloLabel,
    targetQuality,
    pieces,
    forkWeight,
    checkWeight,
    aggression,
    tradePreference,
    centerControl,
    castlingPreference,
    promotionGreed,
    preferUnderpromoKnight,
    cheatChance,
    skipBook,
    emblemPiece,
    emblemAccent,
    role,
    openingStyle,
    traits: traits.slice(0, 6),
  };
}

function generateAutoBotName(
  targetQuality: CustomTargetQuality,
  targetElo: number,
  pieces: Record<PieceSymbol, CustomPieceWeights>,
  forkWeight: number,
  aggression: number,
  castlingPreference: number,
  cheatChance: number,
): string {
  if (cheatChance > 0) return 'Rogue Prompt Bot';
  if (targetQuality === 'inaccuracy') return 'Inaccuracy Artist';
  if (targetQuality === 'mistake') return 'Mistake Engine';
  if (targetQuality === 'blunder') return 'Blunder Machine';
  if (targetQuality === 'worst') return 'Reverse Custom';
  if (targetQuality === 'draw') return 'Custom Equalizer';
  if (castlingPreference <= -1.5 && pieces.k.favorite >= 1.5) return 'Bongcloud Monarch';
  if (pieces.n.protect >= 1.5 && (pieces.n.favorite >= 1.5 || forkWeight >= 1.5)) return 'Knight Forkmaster';
  if (pieces.n.favorite >= 1.5 || forkWeight >= 1.8) return 'Devious Knight';
  if (pieces.q.huntEnemy >= 1.5) return 'Queen Assassin';
  if (pieces.r.sacrifice >= 1.5) return 'Rook Gambiteer';
  if (pieces.b.favorite >= 1.5 || pieces.b.protect >= 1.5) return 'Bishop Sniper';
  if (pieces.p.favorite >= 1.5) return 'Pawn Stormer';
  if (targetQuality === 'brilliant') return 'Brilliant Architect';
  if (aggression >= 1.5) return 'Berserk Tactician';
  if (aggression <= -1.0) return 'Iron Fortress';
  if (targetElo >= 2800) return 'Custom Super-GM';
  if (targetElo <= 700) return 'Custom Novice';
  return 'Custom Chess AI';
}

export function buildCustomBotProfile(config: CustomBotConfig): BotProfile {
  return {
    id: 'custom-ai',
    name: config.name,
    category: 'custom',
    eloLabel: config.eloLabel,
    numericElo: config.targetElo,
    role: config.role,
    description: config.prompt,
    emblemPiece: config.emblemPiece,
    emblemAccent: config.emblemAccent,
    openingStyle: config.openingStyle,
  };
}
