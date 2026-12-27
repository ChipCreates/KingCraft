import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Pause,
  Play,
  X,
} from 'lucide-react';

export interface MoveHistoryEntry {
  ply: number; // 1-based
  san: string;
  hasNote?: boolean;
  isPlanChanged?: boolean;
}

interface MoveHistorySidebarProps {
  title: string;
  subtitle?: string;
  entries: MoveHistoryEntry[];
  /** Currently viewed ply (0 = start position, 1..entries.length = after that ply). */
  currentPly: number;
  onSelectPly: (ply: number) => void;
  pgnText?: string;
  pgnFilename?: string;
  emptyState?: React.ReactNode;
  /** Mobile sliding drawer state controlled from header toggle button. */
  mobileOpen: boolean;
  onMobileClose: () => void;
  /** Optional autoplay controls for stepping through historic games. */
  autoplay?: {
    playing: boolean;
    onToggle: () => void;
  };
  /** Optional custom header tabs (e.g., Moves | Plan Review | Saved in Play view). */
  topTabsSlot?: React.ReactNode;
  /** When provided, replaces the standard move list body (e.g. when Plan Review or Saved tab is active). */
  alternateBodySlot?: React.ReactNode;
  footerSlot?: React.ReactNode;
  /** Optional extra class to control desktop sidebar width. */
  desktopWidthClass?: string;
}

const MoveHistorySidebarInner: React.FC<MoveHistorySidebarProps> = ({
  title,
  subtitle,
  entries,
  currentPly,
  onSelectPly,
  pgnText,
  pgnFilename = 'kingcraft-game.pgn',
  emptyState,
  mobileOpen,
  onMobileClose,
  autoplay,
  topTabsSlot,
  alternateBodySlot,
  footerSlot,
  desktopWidthClass = 'w-[300px] xl:w-[330px]',
}) => {
  const [copied, setCopied] = useState(false);

  // Keyboard arrow stepping when focus is not inside an input/textarea/select
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileOpen) {
        onMobileClose();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (alternateBodySlot) return;
      if (entries.length === 0) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onSelectPly(Math.max(0, currentPly - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onSelectPly(Math.min(entries.length, currentPly + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        onSelectPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        onSelectPly(entries.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [entries.length, currentPly, onSelectPly, mobileOpen, onMobileClose, alternateBodySlot]);

  const moveRows = useMemo(() => {
    const rows: { num: number; white?: MoveHistoryEntry; black?: MoveHistoryEntry }[] = [];
    for (let i = 0; i < entries.length; i += 2) {
      rows.push({
        num: i / 2 + 1,
        white: entries[i],
        black: entries[i + 1],
      });
    }
    return rows;
  }, [entries]);

  const handleCopyPgn = async () => {
    if (!pgnText) return;
    await navigator.clipboard.writeText(pgnText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const handleDownloadPgn = () => {
    if (!pgnText) return;
    const blob = new Blob([pgnText], { type: 'application/x-chess-pgn;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = pgnFilename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderPanelContent = (isMobileDrawer: boolean) => (
    <div className="flex flex-col h-full bg-[#111B2E] text-[#F2F5FA]">
      {/* Sidebar header */}
      <div className="px-4 py-3 border-b border-[#2B3B59] flex items-center justify-between gap-2 shrink-0 bg-[#080D18]/50">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[#F2F5FA] truncate">{title}</h2>
          {subtitle && (
            <div className="text-[11px] text-[#B4C0D4] font-mono tabular-nums truncate mt-0.5">
              {subtitle}
            </div>
          )}
        </div>
        {isMobileDrawer && (
          <button
            type="button"
            onClick={onMobileClose}
            aria-label="Close move history"
            className="p-1.5 text-[#B4C0D4] hover:text-[#F2F5FA] rounded bg-[#17243D] border border-[#2B3B59] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Optional segmented tab switcher (e.g. Moves | Plan Review | Saved) */}
      {topTabsSlot && (
        <div className="px-3.5 py-2.5 border-b border-[#2B3B59] shrink-0">{topTabsSlot}</div>
      )}

      {alternateBodySlot ? (
        <div className="flex-1 overflow-y-auto">{alternateBodySlot}</div>
      ) : (
        <>
          {/* Step-by-step transport toolbar */}
          <div className="px-3.5 py-2.5 border-b border-[#2B3B59] flex items-center justify-between gap-2 shrink-0 bg-[#080D18]/40">
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={entries.length === 0 || currentPly === 0}
                onClick={() => onSelectPly(0)}
                aria-label="Start of game"
                className="p-1.5 text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded hover:bg-[#1E2E4D] disabled:opacity-35 cursor-pointer transition-colors"
              >
                <ChevronFirst className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={entries.length === 0 || currentPly === 0}
                onClick={() => onSelectPly(Math.max(0, currentPly - 1))}
                aria-label="Previous move"
                className="p-1.5 text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded hover:bg-[#1E2E4D] disabled:opacity-35 cursor-pointer transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              {autoplay && (
                <button
                  type="button"
                  disabled={entries.length === 0}
                  onClick={autoplay.onToggle}
                  aria-label={autoplay.playing ? 'Pause replay' : 'Auto-play moves'}
                  className={`p-1.5 rounded border disabled:opacity-35 cursor-pointer transition-colors ${
                    autoplay.playing
                      ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
                      : 'text-[#F2F5FA] bg-[#17243D] border-[#2B3B59] hover:bg-[#1E2E4D]'
                  }`}
                >
                  {autoplay.playing ? (
                    <Pause className="w-4 h-4" />
                  ) : (
                    <Play className="w-4 h-4" />
                  )}
                </button>
              )}
              <button
                type="button"
                disabled={entries.length === 0 || currentPly >= entries.length}
                onClick={() => onSelectPly(Math.min(entries.length, currentPly + 1))}
                aria-label="Next move"
                className="p-1.5 text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded hover:bg-[#1E2E4D] disabled:opacity-35 cursor-pointer transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={entries.length === 0 || currentPly >= entries.length}
                onClick={() => onSelectPly(entries.length)}
                aria-label="Latest move"
                className="p-1.5 text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded hover:bg-[#1E2E4D] disabled:opacity-35 cursor-pointer transition-colors"
              >
                <ChevronLast className="w-4 h-4" />
              </button>
            </div>

            <span className="text-[11px] font-mono text-[#E5B84B] tabular-nums whitespace-nowrap">
              Ply {currentPly}/{entries.length}
            </span>
          </div>

          {/* Reviewing earlier move banner */}
          {entries.length > 0 && currentPly < entries.length && (
            <div className="px-3.5 py-2 bg-[#17243D] border-b border-[#2B3B59] flex items-center justify-between gap-2 text-xs shrink-0">
              <span className="text-[#B4C0D4] tabular-nums">
                Viewing {currentPly === 0 ? 'start' : `ply ${currentPly}`}
              </span>
              <button
                type="button"
                onClick={() => onSelectPly(entries.length)}
                className="font-semibold text-[#E5B84B] hover:underline whitespace-nowrap cursor-pointer"
              >
                Jump to latest
              </button>
            </div>
          )}

          {/* Algebraic 2-column scoresheet */}
          <div className="flex-1 overflow-y-auto min-h-[200px]">
            {moveRows.length === 0 ? (
              <div className="p-4 text-xs text-[#B4C0D4] leading-relaxed">
                {emptyState ?? 'No moves played yet. Make a move on the board to begin.'}
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <tbody className="divide-y divide-[#2B3B59]/45">
                  {moveRows.map((row) => (
                    <tr key={row.num}>
                      <td className="py-1.5 pl-3.5 pr-1.5 text-[#647696] w-9">{row.num}.</td>
                      <td className="py-1 px-1 w-[45%]">
                        {row.white && (
                          <button
                            type="button"
                            onClick={() => onSelectPly(row.white!.ply)}
                            className={`w-full text-left px-2 py-1 rounded flex items-center justify-between gap-1 cursor-pointer transition-colors ${
                              currentPly === row.white.ply
                                ? 'bg-[#17243D] border border-[#E5B84B] text-[#E5B84B] font-semibold'
                                : 'text-[#F2F5FA] hover:bg-[#17243D] border border-transparent'
                            }`}
                          >
                            <span>{row.white.san}</span>
                            {row.white.hasNote && (
                              <span
                                className={`text-[10px] font-sans ${
                                  currentPly === row.white.ply
                                    ? 'text-[#FFF0C7]'
                                    : 'text-[#E5B84B]'
                                }`}
                              >
                                note
                              </span>
                            )}
                          </button>
                        )}
                      </td>
                      <td className="py-1 pr-3.5 pl-1 w-[45%]">
                        {row.black && (
                          <button
                            type="button"
                            onClick={() => onSelectPly(row.black!.ply)}
                            className={`w-full text-left px-2 py-1 rounded flex items-center justify-between gap-1 cursor-pointer transition-colors ${
                              currentPly === row.black.ply
                                ? 'bg-[#17243D] border border-[#E5B84B] text-[#E5B84B] font-semibold'
                                : 'text-[#F2F5FA] hover:bg-[#17243D] border border-transparent'
                            }`}
                          >
                            <span>{row.black.san}</span>
                            {row.black.hasNote && (
                              <span
                                className={`text-[10px] font-sans ${
                                  currentPly === row.black.ply
                                    ? 'text-[#FFF0C7]'
                                    : 'text-[#E5B84B]'
                                }`}
                              >
                                note
                              </span>
                            )}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* PGN actions + footer slot */}
          {(pgnText || footerSlot) && (
            <div className="px-3.5 py-3 border-t border-[#2B3B59] space-y-2.5 shrink-0 bg-[#080D18]/40">
              {pgnText && entries.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyPgn}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded hover:bg-[#1E2E4D] whitespace-nowrap cursor-pointer transition-colors"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#8BC38A]" />
                        Copied PGN
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#B4C0D4]" />
                        Copy PGN
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadPgn}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded hover:bg-[#1E2E4D] whitespace-nowrap cursor-pointer transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 text-[#B4C0D4]" />
                    PGN
                  </button>
                </div>
              )}
              {footerSlot}
            </div>
          )}
        </>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop: Fixed / sticky right-hand sidebar */}
      <aside className={`hidden lg:block ${desktopWidthClass} shrink-0`}>
        <div className="sticky top-6 h-[calc(100vh-12rem)] min-h-[500px] max-h-[700px] border border-[#2B3B59] rounded-xl overflow-hidden bg-[#111B2E]">
          {renderPanelContent(false)}
        </div>
      </aside>

      {/* Mobile / Tablet: Sliding off-canvas panel from the right toggled via header icon */}
      <div
        className={`lg:hidden fixed inset-0 z-50 transition-opacity duration-200 ${
          mobileOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={!mobileOpen}
      >
        <div
          className="absolute inset-0 bg-[#080D18]/75 backdrop-blur-[1px]"
          onClick={onMobileClose}
        />
        <aside
          role="dialog"
          aria-modal={mobileOpen}
          aria-label="Move History Viewer"
          className={`absolute inset-y-0 right-0 w-[340px] max-w-[90vw] bg-[#111B2E] border-l border-[#2B3B59] transform transition-transform duration-200 ease-out ${
            mobileOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          {renderPanelContent(true)}
        </aside>
      </div>
    </>
  );
};

/** Memoized so clock ticks do not re-render the move list. */
export const MoveHistorySidebar = React.memo(MoveHistorySidebarInner);
