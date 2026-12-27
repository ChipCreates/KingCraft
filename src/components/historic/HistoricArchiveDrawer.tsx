import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronLeft, ChevronRight, Play, Search, X } from 'lucide-react';
import { HistoricGame, HistoricGameTag } from '../../engine/historicGames';

export type ArchiveFilter = 'all' | HistoricGameTag | 'black-wins';

interface HistoricArchiveDrawerProps {
  open: boolean;
  games: HistoricGame[];
  selectedGameId: string;
  onSelectGame: (game: HistoricGame) => void;
  onClose: () => void;
  selectedIndex: number;
  onStepGame: (delta: -1 | 1) => void;
}

const FILTER_OPTIONS: { id: ArchiveFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'tactical', label: 'Tactical' },
  { id: 'positional', label: 'Positional' },
  { id: 'endgame', label: 'Endgame' },
  { id: 'black-wins', label: 'Black Wins' },
];

const TAG_LABELS: Record<HistoricGameTag, string> = {
  tactical: 'Tactical',
  positional: 'Positional',
  endgame: 'Endgame',
};

// Estimated row heights for list virtualization (px, incl. gap).
const ROW_H = 84;
const EXPANDED_H = 392;

export const HistoricArchiveDrawer: React.FC<HistoricArchiveDrawerProps> = ({
  open,
  games,
  selectedGameId,
  onSelectGame,
  onClose,
  selectedIndex,
  onStepGame,
}) => {
  const [filter, setFilter] = useState<ArchiveFilter>('all');
  const [query, setQuery] = useState('');
  const [expandedGameId, setExpandedGameId] = useState<string | null>(selectedGameId);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  // Virtualized list: only a window of rows is mounted (80 games x 2 panels
  // otherwise). Row heights are estimates; rendered rows keep natural height
  // between top/bottom spacers, so an expanded dossier can exceed its estimate
  // without overlapping neighbours.
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(640);

  useEffect(() => {
    if (!open) return;
    setExpandedGameId(selectedGameId);
  }, [open, selectedGameId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Scroll the selected game into the rendered window when it changes
  // (pagination / selection), without scrollIntoView on unmounted rows.
  useEffect(() => {
    const idx = filteredGames.findIndex((g) => g.id === selectedGameId);
    if (idx < 0) return;
    const top = rowOffsets[idx] ?? 0;
    // Panel mounts twice (desktop sidebar + mobile drawer); adjust whichever
    // scroll container is actually visible.
    for (const el of document.querySelectorAll<HTMLDivElement>('[data-archive-scroll]')) {
      if (el.clientHeight === 0) continue;
      if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - ROW_H) {
        el.scrollTop = Math.max(0, top - ROW_H);
      }
    }
    // rowOffsets identity changes with filter/expand; selection is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedGameId]);

  const filteredGames = useMemo(() => {
    const q = query.trim().toLowerCase();
    return games.filter((g) => {
      if (filter === 'black-wins' && g.result !== '0-1') return false;
      if (filter !== 'all' && filter !== 'black-wins' && !g.tags.includes(filter)) return false;
      if (!q) return true;
      const haystack = `${g.title} ${g.white} ${g.black} ${g.opening} ${g.location} ${g.year} ${g.summary} ${g.significance} ${g.whatYouWillLearn}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [games, filter, query]);

  const yearSpan = useMemo(() => {
    if (games.length === 0) return '';
    const years = games.map((g) => g.year);
    return `${Math.min(...years)}–${Math.max(...years)}`;
  }, [games]);

  const rowHeights = useMemo(
    () => filteredGames.map((g) => (g.id === expandedGameId ? EXPANDED_H : ROW_H)),
    [filteredGames, expandedGameId]
  );
  const rowOffsets = useMemo(() => {
    const offsets: number[] = [];
    let acc = 0;
    for (const h of rowHeights) {
      offsets.push(acc);
      acc += h;
    }
    return offsets;
  }, [rowHeights]);
  const totalH = rowOffsets.length
    ? rowOffsets[rowOffsets.length - 1] + rowHeights[rowHeights.length - 1]
    : 0;
  const OVERSCAN = 6;
  let winStart = 0;
  while (winStart < filteredGames.length && rowOffsets[winStart] + rowHeights[winStart] < scrollTop) winStart++;
  winStart = Math.max(0, winStart - OVERSCAN);
  let winEnd = winStart;
  while (winEnd < filteredGames.length && rowOffsets[winEnd] < scrollTop + viewportH) winEnd++;
  winEnd = Math.min(filteredGames.length, winEnd + OVERSCAN);
  const visibleGames = filteredGames.slice(winStart, winEnd);
  const spacerTop = winStart > 0 ? rowOffsets[winStart] : 0;
  const spacerBottom = winEnd < filteredGames.length ? totalH - rowOffsets[winEnd] : 0;

  const onListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    setScrollTop(el.scrollTop);
    if (el.clientHeight > 0 && Math.abs(el.clientHeight - viewportH) > 4) {
      setViewportH(el.clientHeight);
    }
  };

  // Arrow-key navigation between mounted row headers; scrolling follows focus.
  const onListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-archive-index]');
    if (!target) return;
    const idx = Number(target.dataset.archiveIndex);
    const nextIdx = e.key === 'ArrowDown' ? idx + 1 : idx - 1;
    if (nextIdx < 0 || nextIdx >= filteredGames.length) return;
    e.preventDefault();
    const container = e.currentTarget;
    const top = rowOffsets[nextIdx] ?? 0;
    if (top < container.scrollTop || top > container.scrollTop + container.clientHeight - ROW_H) {
      container.scrollTop = Math.max(0, top - ROW_H);
    }
    window.requestAnimationFrame(() => {
      container
        .querySelector<HTMLElement>(`[data-archive-index="${nextIdx}"]`)
        ?.focus();
    });
  };

  const handleToggleExpand = (gameId: string) => {
    setExpandedGameId((prev) => (prev === gameId ? null : gameId));
  };

  const panel = (
    <>
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[#2B3B59] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="w-4 h-4 text-[#E5B84B] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#F2F5FA] leading-tight">
                Master Archive
              </h2>
              <p className="font-mono text-[11px] tabular-nums text-[#B4C0D4] mt-0.5">
                {yearSpan} · {filteredGames.length} of {games.length} games · Tap any game for history
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Master Archive"
            className="lg:hidden w-8 h-8 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#B4C0D4] hover:text-[#F2F5FA] hover:bg-[#1E2E4D] flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Game pagination */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[#2B3B59] shrink-0 bg-[#0D1627]">
          <button
            type="button"
            onClick={() => onStepGame(-1)}
            title="Previous master game"
            aria-label="Previous master game"
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#B4C0D4] hover:text-[#F2F5FA] hover:bg-[#1E2E4D] transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" /> Prev
          </button>
          <span className="font-mono text-xs tabular-nums text-[#E5B84B]">
            {selectedIndex + 1} / {games.length}
          </span>
          <button
            type="button"
            onClick={() => onStepGame(1)}
            title="Next master game"
            aria-label="Next master game"
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#B4C0D4] hover:text-[#F2F5FA] hover:bg-[#1E2E4D] transition-colors cursor-pointer"
          >
            Next <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Filter Controls */}
        <div className="px-4 py-3 border-b border-[#2B3B59] space-y-2.5 shrink-0 bg-[#0D1627]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#647696] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search player, opening, theme, year..."
              aria-label="Search master games"
              className="w-full h-9 pl-8 pr-8 rounded-lg bg-[#080D18] border border-[#2B3B59] focus:border-[#E5B84B] focus:outline-none text-xs text-[#F2F5FA] placeholder:text-[#647696]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#647696] hover:text-[#F2F5FA] p-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Filter historic games"
            className="grid grid-cols-5 gap-1 p-1 rounded-lg bg-[#080D18] border border-[#2B3B59]"
          >
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(opt.id)}
                  className={`py-1.5 px-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap text-center cursor-pointer ${
                    active
                      ? 'bg-[#E5B84B] text-[#1E1404]'
                      : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                  }`}
                >
                  {opt.id === 'black-wins' ? 'Black' : opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Vertical Expandable Game List */}
        <div
          data-archive-scroll="true"
          onScroll={onListScroll}
          onKeyDown={onListKeyDown}
          role="list"
          aria-label={`${filteredGames.length} master games`}
          className="flex-1 overflow-y-auto px-3 py-3"
        >
          {filteredGames.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <p className="text-xs font-semibold text-[#F2F5FA]">No matching master games</p>
              <p className="text-xs text-[#B4C0D4]">
                Try clearing your search or switching back to All games.
              </p>
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setQuery('');
                }}
                className="mt-1 px-3 py-1.5 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#E5B84B] hover:bg-[#1E2E4D] cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <>
              <div aria-hidden="true" style={{ height: spacerTop }} />
              {visibleGames.map((game, vi) => {
              const gameIndex = winStart + vi;
              const isLoaded = game.id === selectedGameId;
              const isExpanded = game.id === expandedGameId;
              const moveCount = Math.ceil(game.moves.length / 2);
              const tagText = game.tags.map((t) => TAG_LABELS[t]).join(', ');

              return (
                <div
                  key={game.id}
                  role="listitem"
                  aria-posinset={gameIndex + 1}
                  aria-setsize={filteredGames.length}
                  className={`mb-2 rounded-lg border transition-colors ${
                    isLoaded
                      ? 'bg-[#17243D] border-[#E5B84B]'
                      : isExpanded
                        ? 'bg-[#132038] border-[#4A628D]'
                        : 'bg-[#080D18] border-[#2B3B59] hover:bg-[#142038] hover:border-[#3A4F75]'
                  }`}
                >
                  {/* Accordion Header Row */}
                  <button
                    type="button"
                    data-archive-index={gameIndex}
                    aria-expanded={isExpanded}
                    onClick={() => handleToggleExpand(game.id)}
                    className="w-full text-left px-3 py-2.5 flex items-start justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span
                          className={`text-xs font-semibold truncate ${
                            isLoaded || isExpanded ? 'text-[#E5B84B]' : 'text-[#F2F5FA]'
                          }`}
                        >
                          {game.title}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-[#B4C0D4] shrink-0">
                          {game.year}
                        </span>
                      </div>

                      <div className="flex items-baseline justify-between gap-2">
                        <span
                          className={`text-xs truncate ${
                            isLoaded || isExpanded ? 'text-[#F2F5FA]' : 'text-[#D3DCEB]'
                          }`}
                        >
                          {game.white} vs. {game.black}
                        </span>
                        <span
                          className={`font-mono text-[11px] tabular-nums shrink-0 ${
                            game.result === '0-1' ? 'text-[#8BC38A]' : 'text-[#E5B84B]'
                          }`}
                        >
                          {game.result}
                        </span>
                      </div>

                      {!isExpanded && (
                        <div className="text-[11px] text-[#8E9FB9] truncate pt-0.5">
                          {game.opening} · {tagText} ·{' '}
                          <span className="font-mono tabular-nums">{moveCount} moves</span>
                        </div>
                      )}
                    </div>

                    <ChevronDown
                      className={`w-4 h-4 text-[#8E9FB9] shrink-0 mt-0.5 transition-transform duration-150 ${
                        isExpanded ? 'rotate-180 text-[#E5B84B]' : ''
                      }`}
                    />
                  </button>

                  {/* Expanded Game History & Learning Dossier */}
                  {isExpanded && (
                    <div className="px-3 pb-3 pt-2.5 border-t border-[#2B3B59]/80 space-y-3">
                      {/* Structured Fact Grid: Players, When, Where, Opening */}
                      <dl className="grid grid-cols-[66px_minmax(0,1fr)] gap-x-2 gap-y-1 text-[11px]">
                        <dt className="text-[#8E9FB9]">White</dt>
                        <dd className="text-[#F2F5FA] font-medium truncate">{game.white}</dd>

                        <dt className="text-[#8E9FB9]">Black</dt>
                        <dd className="text-[#F2F5FA] font-medium truncate">{game.black}</dd>

                        <dt className="text-[#8E9FB9]">Played</dt>
                        <dd className="text-[#D3DCEB] font-mono tabular-nums">
                          {game.year} · <span className="font-sans">{game.location}</span>
                        </dd>

                        <dt className="text-[#8E9FB9]">Opening</dt>
                        <dd className="text-[#D3DCEB]">
                          {game.opening} · {tagText} ·{' '}
                          <span className="font-mono tabular-nums">{moveCount} moves</span>
                        </dd>
                      </dl>

                      {/* Historical Significance */}
                      <div className="space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8E9FB9]">
                          Historical Significance
                        </div>
                        <p className="text-xs text-[#D8E1EE] leading-relaxed">
                          {game.significance}
                        </p>
                      </div>

                      {/* What You'll Learn */}
                      <div className="space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#E5B84B]">
                          What You’ll Learn
                        </div>
                        <p className="text-xs text-[#F2F5FA] leading-relaxed">
                          {game.whatYouWillLearn}
                        </p>
                      </div>

                      {/* Play CTA */}
                      <button
                        type="button"
                        onClick={() => {
                          onSelectGame(game);
                          onClose();
                        }}
                        className="w-full py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#EFC663] transition-colors cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 shrink-0" />
                        Play This Game
                      </button>
                    </div>
                  )}
                </div>
              );
              })}
              <div aria-hidden="true" style={{ height: spacerBottom }} />
            </>
          )}
        </div>
    </>
  );

  return (
    <>
      {/* Desktop: fixed left sidebar, always visible and scrollable */}
      <aside
        aria-label="Master Archive game list"
        className="hidden lg:flex flex-col bg-[#111B2E] border border-[#2B3B59] rounded-xl overflow-hidden lg:sticky lg:top-4 lg:h-[calc(100vh-7rem)] min-w-0"
      >
        {panel}
      </aside>

      {/* Mobile: fly-out drawer */}
      <div
        aria-hidden={!open}
        className={`lg:hidden fixed inset-0 z-50 transition-opacity duration-200 ${
          open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div onClick={onClose} className="absolute inset-0 bg-[#04070E]/75 backdrop-blur-[2px]" />
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Master Archive game selector"
          className={`absolute inset-y-0 left-0 w-[min(420px,94vw)] bg-[#111B2E] border-r border-[#2B3B59] shadow-2xl flex flex-col transition-transform duration-200 ease-out ${
            open ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {panel}
        </aside>
      </div>
    </>
  );
};
