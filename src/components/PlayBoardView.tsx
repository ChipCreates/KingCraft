import React, { useState } from 'react';
import { GitBranch, Lightbulb, List, SlidersHorizontal, Undo2 } from 'lucide-react';
import { oppositeColor } from '../engine/core';
import { useChessGame } from '../hooks/useChessGame';
import { ChessBoard } from './ChessBoard';
import { MoveHistorySidebar } from './MoveHistorySidebar';
import { PlanReviewPanel } from './PlanReviewPanel';
import { GameControlsCard, MobileActionRail } from './play/GameControlsCard';
import { GameReviewPanel } from './play/GameReviewPanel';
import { LoadPositionModal } from './play/LoadPositionModal';
import { MiniEvalBar } from './play/MiniEvalBar';
import { MobilePlayersClockStrip, PlayerClockCard } from './play/PlayerClockCard';
import { PromotionModal } from './play/PromotionModal';
import { SavedGamesList } from './play/SavedGamesList';

interface PlayBoardViewProps {
  mobileHistoryOpen: boolean;
  onCloseMobileHistory: () => void;
  onOpenSettings: () => void;
  archiveVersion: number;
}

export const PlayBoardView: React.FC<PlayBoardViewProps> = ({
  mobileHistoryOpen,
  onCloseMobileHistory,
  onOpenSettings,
  archiveVersion,
}) => {
  const game = useChessGame(archiveVersion);
  const [loadModalOpen, setLoadModalOpen] = useState(false);
  const [moveText, setMoveText] = useState('');
  const [moveError, setMoveError] = useState('');

  const sidebarTabsNode = (
    <div className="grid grid-cols-4 gap-1 p-1 bg-[#080D18] border border-[#2B3B59] rounded-md">
      {(
        [
          ['moves', 'Moves'],
          ['review', 'Review'],
          ['plans', 'Plans'],
          ['saved', `Saved (${game.savedGames.length})`],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          onClick={() => game.setSidebarTab(id)}
          className={`px-1.5 py-1.5 text-[11px] font-semibold rounded transition-colors whitespace-nowrap truncate cursor-pointer ${
            game.sidebarTab === id
              ? 'bg-[#E5B84B] text-[#1E1404]'
              : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  const alternateSidebarBody =
    game.sidebarTab === 'review' ? (
      <GameReviewPanel
        gameOver={game.phase === 'GAME_OVER'}
        playerColor={game.playerColor}
        totalPlies={game.history.length}
        currentPly={game.currentPly}
        report={game.gameReview}
        loading={game.reviewLoading}
        onSelectPly={game.handleSelectPly}
        onRunReview={(force) => {
          void game.runGameReview(force);
        }}
      />
    ) : game.sidebarTab === 'plans' ? (
      <PlanReviewPanel
        gameOver={game.phase === 'GAME_OVER'}
        planLog={game.planLog}
        activeViewPly={game.viewPly}
        totalPlies={game.history.length}
        existingGuess={game.currentGameGuess}
        recognitionStats={game.recognitionStats}
        liveCalibration={game.liveCalibration}
        companionPlanJson={game.companionPlanJson}
        downloadFilename={`kingcraft-${game.activeLevelId}-${game.activeSeed}.plan.json`}
        onSelectPly={game.handleSelectPly}
        onSubmitPlanGuess={game.handleSubmitPlanGuess}
      />
    ) : game.sidebarTab === 'saved' ? (
      <SavedGamesList
        savedGames={game.savedGames}
        onLoadForReview={game.handleLoadSavedGameForReview}
      />
    ) : undefined;

  const isUserTurnActive =
    game.phase === 'PLAYING' && game.livePosition.sideToMove === game.playerColor;
  const isBotTurnActive =
    game.phase === 'PLAYING' && game.livePosition.sideToMove !== game.playerColor;
  const canRequestHint = game.isPlayerTurn && !game.botThinking && !game.hintLoading;

  return (
    <div className="flex flex-col lg:flex-row gap-4 xl:gap-5 items-start">
      {/* Desktop Left Sidebar: Clocks & Game Controls */}
      <aside
        aria-label="Clocks and game controls"
        className="hidden lg:flex flex-col gap-3 w-[224px] xl:w-[238px] shrink-0"
      >
        <PlayerClockCard
          title={`You (${game.playerColor === 'w' ? 'White' : 'Black'})`}
          sideColor={game.playerColor}
          isActiveTurn={isUserTurnActive}
          clockText={game.userClockText}
          clockPct={game.userClockPct}
          isLowTime={game.userClockLow}
          materialDiff={game.userMatDiff}
          capturedPieces={game.userCaps}
        />

        <PlayerClockCard
          title="Computer"
          subtitle={`${game.activeLevel.name} (~${game.activeLevel.estimatedElo})`}
          sideColor={oppositeColor(game.playerColor)}
          isActiveTurn={isBotTurnActive}
          clockText={game.botClockText}
          clockPct={game.botClockPct}
          isOpponent
          materialDiff={game.botMatDiff}
          capturedPieces={game.botCaps}
        />

        <GameControlsCard
          canTakeBack={game.history.length > 0}
          canRequestHint={canRequestHint}
          hintLoading={game.hintLoading}
          canOfferDraw={game.phase === 'PLAYING' && !game.botThinking}
          canClaimDraw={game.canClaimDrawNow}
          claimDrawReason={game.claimDrawReason}
          announcedDrawMoves={game.announcedDrawMoves}
          canResign={game.phase === 'PLAYING'}
          onNewGame={() => game.startNewGame()}
          onTakeBack={game.handleTakeBack}
          onRequestHint={game.handleRequestHint}
          onOfferDraw={game.handleOfferDraw}
          onClaimDraw={game.handleClaimDraw}
          onClaimDrawWithMove={game.handleClaimDrawWithMove}
          onResign={game.handleResign}
          onFlipBoard={() => game.setFlipped((f) => !f)}
          onOpenLoadModal={() => setLoadModalOpen(true)}
        />
      </aside>

      {/* Center Column: Dominant Walnut-Framed Board + Mobile Strip & Rail */}
      <div className="flex-1 min-w-0 w-full flex flex-col items-center gap-3">
        {game.outcome && (
          <div className="w-full max-w-[600px] bg-[#111B2E] border border-[#E5B84B] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-mono text-[#E5B84B] tabular-nums">
                Game complete · {game.outcome.result} · {game.history.length} plies · Seed{' '}
                {game.activeSeed}
              </div>
              <h2 className="font-display text-lg text-[#F2F5FA] mt-0.5">
                {game.outcome.headline}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => game.setSidebarTab('review')}
                className="px-3 py-2 text-xs font-semibold text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded-lg hover:bg-[#1E2E4D] whitespace-nowrap cursor-pointer"
              >
                Game Review
              </button>
              <button
                type="button"
                onClick={() => game.setSidebarTab('plans')}
                className="px-3 py-2 text-xs font-semibold text-[#B4C0D4] bg-[#17243D] border border-[#2B3B59] rounded-lg hover:text-[#F2F5FA] hover:bg-[#1E2E4D] whitespace-nowrap cursor-pointer"
              >
                Plan Review
              </button>
              <button
                type="button"
                onClick={() => game.startNewGame(Math.floor(Math.random() * 900_000) + 100_000)}
                className="px-4 py-2 text-xs font-semibold text-[#1E1404] bg-[#E5B84B] border border-[#9C6D16] rounded-lg hover:bg-[#EFC663] whitespace-nowrap cursor-pointer"
              >
                Play Again
              </button>
            </div>
          </div>
        )}

        {/* Variation Exploration Banner */}
        {game.variation && (
          <div className="w-full max-w-[560px] px-3.5 py-2.5 bg-[#111B2E] border border-[#64A6FA]/70 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <GitBranch className="w-4 h-4 text-[#64A6FA] shrink-0" />
              <div className="min-w-0">
                <span className="font-semibold text-[#F2F5FA]">Exploring variation</span>
                <span className="text-[#B4C0D4] font-mono ml-2 truncate">
                  {game.variation.plies.map((p) => p.san).join(' ')}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={game.undoVariationMove}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] cursor-pointer"
              >
                <Undo2 className="w-3 h-3" />
                Undo
              </button>
              <button
                type="button"
                onClick={game.exitVariation}
                className="font-semibold text-[#E5B84B] hover:underline whitespace-nowrap cursor-pointer"
              >
                Return to game
              </button>
            </div>
          </div>
        )}

        <MobilePlayersClockStrip
          playerColor={game.playerColor}
          activeSeed={game.activeSeed}
          userMatDiff={game.userMatDiff}
          userClockText={game.userClockText}
          botClockText={game.botClockText}
          userClockLow={game.userClockLow}
          isUserTurnActive={isUserTurnActive}
          isBotTurnActive={isBotTurnActive}
          botEstimatedElo={game.activeLevel.estimatedElo}
        />

        {game.canExploreVariationFromHere && game.showMiniEval && (
          <MiniEvalBar whiteCp={game.displayedEvalWhiteCp} />
        )}

        {/* Board Row: Mobile Board + Vertical Action Rail / Desktop Centered Board */}
        <div className="w-full max-w-[600px] grid grid-cols-[1fr_62px] lg:grid-cols-1 gap-2 items-stretch">
          <div className="relative flex justify-center">
            <ChessBoard
              position={game.displayedPosition}
              legalMoves={game.interactiveLegalMoves}
              selectedSquare={game.selectedSquare}
              lastMove={game.displayedLastMove}
              highlightMove={game.isViewingLive ? game.activeHint?.mv ?? null : null}
              arrows={game.boardArrows}
              flipped={game.flipped}
              onSquareClick={game.handleSquareClick}
              onPieceDrop={game.handlePieceDrop}
              interactive={game.boardInteractive}
              maxWidthClass="max-w-[560px]"
            />

            {game.pendingPromo && (
              <PromotionModal
                color={game.displayedPosition.sideToMove}
                onSelect={game.handleChoosePromotion}
                onCancel={() => game.setPendingPromo(null)}
              />
            )}
          </div>

          <MobileActionRail
            canTakeBack={game.history.length > 0}
            canRequestHint={canRequestHint}
            canResign={game.phase === 'PLAYING'}
            onNewGame={() => game.startNewGame()}
            onTakeBack={game.handleTakeBack}
            onRequestHint={game.handleRequestHint}
            onResign={game.handleResign}
            onFlipBoard={() => game.setFlipped((f) => !f)}
          />
        </div>

        <form
          className="w-full max-w-[560px] flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (game.submitTextMove(moveText)) {
              setMoveText('');
              setMoveError('');
            } else {
              setMoveError(`Could not play "${moveText}" — try SAN (Nf3) or UCI (g1f3).`);
            }
          }}
        >
          <input
            value={moveText}
            onChange={(e) => setMoveText(e.target.value)}
            placeholder="Type a move (Nf3 or g1f3) — premoves queue while KingCraft thinks"
            aria-label="Keyboard move entry"
            className="flex-1 px-3 py-2 rounded-lg bg-[#0B1220] border border-[#2B3B59] text-sm"
          />
          <button type="submit" className="px-4 py-2 rounded-lg bg-[#E5B84B] text-[#0B1220] text-sm font-bold">
            Play
          </button>
          <button
            type="button"
            onClick={() => {
              const blob = new Blob([game.currentPgn], { type: 'application/x-chess-pgn' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'kingcraft-game.pgn';
              a.click();
              URL.revokeObjectURL(url);
            }}
            className="px-4 py-2 rounded-lg bg-[#16233C] border border-[#2B3B59] text-sm font-semibold"
          >
            Export PGN
          </button>
        </form>
        {moveError && <p className="text-xs text-[#E5B84B]" aria-live="polite">{moveError}</p>}
        {game.premove && (
          <p className="text-xs text-[#9BB4D8]" aria-live="polite">
            Premove queued — it plays when your turn arrives if still legal.
          </p>
        )}

        {/* Bottom Board Strip: Compact Move Preview + Show Arrows / Eval Switches + Coach Bar */}
        <div className="w-full max-w-[560px] bg-[#111B2E] border border-[#2B3B59] rounded-xl p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <List className="w-4 h-4 text-[#B4C0D4] shrink-0" />
              {game.recentMovePairs.length === 0 ? (
                <span className="text-xs text-[#B4C0D4]">
                  {game.isPlayerTurn
                    ? 'Your move — drag or tap a piece to play.'
                    : 'KingCraft is thinking...'}
                </span>
              ) : (
                <div className="flex items-center gap-2 overflow-x-auto font-mono text-xs tabular-nums">
                  {game.recentMovePairs.map((pair, idx) => {
                    const isLatestPair = idx === game.recentMovePairs.length - 1;
                    return (
                      <span
                        key={pair.num}
                        className={
                          isLatestPair
                            ? 'px-2 py-0.5 rounded bg-[#17243D] border border-[#E5B84B] text-[#E5B84B] whitespace-nowrap'
                            : 'text-[#B4C0D4] whitespace-nowrap'
                        }
                      >
                        {pair.num}. {pair.white}
                        {pair.black ? ` ${pair.black}` : ''}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {game.canExploreVariationFromHere && (
                <button
                  type="button"
                  onClick={() => game.setShowMiniEval((v) => !v)}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors cursor-pointer ${
                    game.showMiniEval
                      ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
                      : 'bg-[#17243D] text-[#B4C0D4] border-[#2B3B59] hover:text-[#F2F5FA]'
                  }`}
                >
                  Eval Bar
                </button>
              )}

              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-[#B4C0D4]">Arrows</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={game.showBoardArrows}
                  aria-label="Toggle board analysis arrows"
                  onClick={() => game.setShowBoardArrows((v) => !v)}
                  className={`w-10 h-5 rounded-full p-0.5 flex items-center transition-colors cursor-pointer ${
                    game.showBoardArrows
                      ? 'bg-[#E5B84B] justify-end'
                      : 'bg-[#25385C] border border-[#2B3B59] justify-start'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full block ${
                      game.showBoardArrows ? 'bg-[#1E1404]' : 'bg-[#B4C0D4]'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>

          {game.phase === 'PLAYING' && game.settings.showLiveConfidencePrompt && (
            <div className="pt-2.5 border-t border-[#2B3B59] flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#B4C0D4]">Confidence on next move:</span>
              <div className="flex items-center gap-1 p-0.5 bg-[#080D18] border border-[#2B3B59] rounded">
                {(
                  [
                    [null, 'Off'],
                    ['low', 'Low'],
                    ['medium', 'Med'],
                    ['high', 'High'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => game.setMoveConfidenceTag(val)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-sm whitespace-nowrap cursor-pointer transition-colors ${
                      game.moveConfidenceTag === val
                        ? 'bg-[#E5B84B] text-[#1E1404]'
                        : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {game.activeHint && game.isViewingLive && (
            <div className="pt-2.5 border-t border-[#2B3B59] flex items-start justify-between gap-2 text-xs">
              <div className="flex items-start gap-2">
                <Lightbulb className="w-4 h-4 text-[#E5B84B] shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold text-[#E5B84B]">Suggested: </span>
                  <span className="font-mono font-semibold text-[#F2F5FA]">
                    {game.activeHint.san}
                  </span>
                  <span className="text-[#B4C0D4] ml-2">{game.activeHint.primaryReason}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => game.setActiveHint(null)}
                className="text-[#B4C0D4] hover:text-[#F2F5FA] shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {game.drawNotice && game.phase === 'PLAYING' && !game.activeHint && (
            <div className="pt-2.5 border-t border-[#2B3B59] flex items-baseline justify-between gap-2 text-xs">
              <span className="text-[#E5B84B]">{game.drawNotice}</span>
              <button
                type="button"
                onClick={() => game.setDrawNotice(null)}
                className="text-[#647696] hover:text-[#F2F5FA] shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {game.lastMoveEvalNote &&
            game.phase === 'PLAYING' &&
            !game.activeHint &&
            !game.drawNotice && (
              <div className="pt-2.5 border-t border-[#2B3B59] flex items-baseline justify-between gap-2 text-xs">
                <span className="text-[#B4C0D4]">{game.lastMoveEvalNote}</span>
                <button
                  type="button"
                  onClick={() => game.setLastMoveEvalNote(null)}
                  className="text-[#647696] hover:text-[#F2F5FA] shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

          {!game.activeHint && !game.lastMoveEvalNote && game.latestMoveEntry && (
            <div className="lg:hidden pt-2 border-t border-[#2B3B59] flex items-center gap-2 text-xs text-[#B4C0D4]">
              <Lightbulb className="w-3.5 h-3.5 text-[#E5B84B] shrink-0" />
              <span>
                Last move{' '}
                <span className="font-mono text-[#E5B84B]">{game.latestMoveEntry.san}</span>. Tap
                the history icon in the header to step through the game.
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Fixed Right-Hand Move History Sidebar on Desktop / Sliding Drawer on Mobile */}
      <MoveHistorySidebar
        title="Move History"
        subtitle={`${game.activeLevel.name} (~${game.activeLevel.estimatedElo}) · Seed ${game.activeSeed}`}
        entries={game.historyEntries}
        currentPly={game.currentPly}
        onSelectPly={game.handleSelectPly}
        pgnText={game.currentPgn}
        pgnFilename={`kingcraft-${game.activeLevelId}-${game.activeSeed}.pgn`}
        mobileOpen={mobileHistoryOpen}
        onMobileClose={onCloseMobileHistory}
        topTabsSlot={sidebarTabsNode}
        alternateBodySlot={alternateSidebarBody}
        emptyState={
          <div className="space-y-1.5">
            <div className="font-semibold text-[#F2F5FA]">
              Playing against {game.activeLevel.name} (~{game.activeLevel.estimatedElo})
            </div>
            <p className="text-[#B4C0D4]">
              {game.playerColor === 'w'
                ? 'Drag or click any White piece to begin. Right-drag on the board anytime to draw analysis arrows.'
                : 'KingCraft is making the opening move as White.'}
            </p>
          </div>
        }
        footerSlot={
          <div className="flex items-center justify-between gap-2 text-xs text-[#B4C0D4]">
            <span className="font-mono tabular-nums">
              Depth {game.activeLevel.maxDepth} · {game.activeLevel.maxNodes.toLocaleString()} nodes
            </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 text-[#E5B84B] font-semibold hover:underline whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3" />
              Settings
            </button>
          </div>
        }
      />

      {loadModalOpen && (
        <LoadPositionModal
          currentFen={game.displayedFen}
          onLoad={game.loadImportedPosition}
          onClose={() => setLoadModalOpen(false)}
        />
      )}
    </div>
  );
};
