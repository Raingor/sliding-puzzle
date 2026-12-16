import { createDailyGame, dailyDateAt, elapsed, isSolved, isValidBoard, type Challenge, type Game, type Size } from './engine';

export const STORAGE_KEY = 'puzzle-sliding-v1';
export interface Best { moves: number; timeMs: number }
type Scores = Partial<Record<Size, Best>>;
export type StoredGame = Omit<Game, 'startedAt' | 'shufflePath' | 'mode' | 'dailyDate'> & Challenge;
export interface SavedData { version: 1; best: Scores; daily?: Record<string, Scores>; current?: StoredGame }
export interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void }
const empty = (): SavedData => ({ version: 1, best: {} });
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
const count = (v: unknown): v is number => finite(v) && Number.isInteger(v);

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
function readScores(raw: Record<string, unknown>): Scores {
  const scores: Scores = {};
  for (const size of [3, 4] as const) {
    const value = raw[size];
    if (object(value) && count(value.moves) && value.moves > 0 && finite(value.timeMs)) scores[size] = { moves: value.moves, timeMs: value.timeMs };
  }
  return scores;
}
function currentGame(v: unknown): StoredGame | undefined {
  if (!object(v) || (v.size !== 3 && v.size !== 4) || !isValidBoard(v.board, v.size) || !count(v.moves) || !finite(v.elapsedMs)) return;
  if (v.status !== 'ready' && v.status !== 'playing' && v.status !== 'won') return;
  const solved = isSolved(v.board);
  if ((v.status === 'won') !== solved) return;
  if (v.status === 'ready' && (v.moves !== 0 || v.elapsedMs !== 0)) return;
  if (v.status !== 'ready' && v.moves === 0) return;
  const current: StoredGame = { size: v.size, board: [...v.board], moves: v.moves, elapsedMs: v.elapsedMs, status: v.status };
  if (v.mode === 'daily' && validDate(v.dailyDate)) return { ...current, mode: 'daily', dailyDate: v.dailyDate };
  if ((v.mode === undefined || v.mode === 'classic') && v.dailyDate === undefined) return current;
}
export function load(storage?: StorageLike): SavedData {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
    if (!object(raw) || raw.version !== 1 || !object(raw.best)) return empty();
    const data: SavedData = { version: 1, best: readScores(raw.best), current: currentGame(raw.current) };
    if (object(raw.daily)) {
      for (const [date, values] of Object.entries(raw.daily)) {
        if (!validDate(date) || !object(values)) continue;
        const scores = readScores(values);
        if (scores[3] || scores[4]) (data.daily ??= {})[date] = scores;
      }
    }
    return data;
  } catch { return empty(); }
}
export function save(storage: StorageLike | undefined, data: SavedData, game: Game, now: number): boolean {
  try {
    if (!storage) return false;
    const { startedAt, shufflePath, ...state } = game;
    const current: StoredGame = { ...state, elapsedMs: elapsed(game, now) };
    storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, best: data.best, daily: data.daily, current }));
    return true;
  } catch { return false; }
}
export function restore(stored: StoredGame, now: number): Game {
  if (stored.mode === 'daily' && stored.dailyDate !== dailyDateAt(now)) return createDailyGame(stored.size, dailyDateAt(now));
  return { ...stored, board: [...stored.board], startedAt: stored.status === 'playing' ? now : null, shufflePath: [] };
}
export function bestFor(data: SavedData, game: Game): Best | undefined {
  return game.mode === 'daily' ? data.daily?.[game.dailyDate]?.[game.size] : data.best[game.size];
}
export function record(data: SavedData, game: Game): { data: SavedData; improved: boolean } {
  if (game.status !== 'won') return { data, improved: false };
  const previous = bestFor(data, game);
  if (game.mode === 'daily') {
    const improved = !previous || game.moves < previous.moves || (game.moves === previous.moves && game.elapsedMs < previous.timeMs);
    if (!improved) return { data, improved };
    const scores = { ...data.daily?.[game.dailyDate], [game.size]: { moves: game.moves, timeMs: game.elapsedMs } };
    return { data: { ...data, daily: { ...data.daily, [game.dailyDate]: scores } }, improved };
  }
  const best = { moves: Math.min(previous?.moves ?? Infinity, game.moves), timeMs: Math.min(previous?.timeMs ?? Infinity, game.elapsedMs) };
  const improved = !previous || best.moves < previous.moves || best.timeMs < previous.timeMs;
  return { data: { ...data, best: { ...data.best, [game.size]: best } }, improved };
}
