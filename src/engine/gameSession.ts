export {
  type BoardCellView,
  type ParsedVariantBoard,
  type VariantLegalMove,
  type AppliedVariantMove,
  simplifyVariantFen,
  getTurnFromFen,
  getFourWayTurnFromFen,
  parseVariantBoard,
} from './gameSession.1.ts';

export {
  getVariantLegalMoves,
  applyVariantMoveByUci,
  findMatchingLegalUci,
} from './gameSession.2.ts';

export {
  evaluateVariantGameOver,
  computeVariantMaterial,
  getVariantPremoveTargets,
} from './gameSession.3.ts';
