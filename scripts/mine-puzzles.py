#!/usr/bin/env python3
"""Expand data/puzzles-v1.json by mining historic games + curriculum lessons.

Requires python-chess (pip install python-chess). Run from repo root:
    python3 scripts/mine-puzzles.py

Method: candidate positions are forcing sequences from the actual game score
(player move is check/capture/promotion, opponent reply is constrained or a
recapture, follow-up is forcing again) whose material outcome is not losing,
plus lesson main lines. Every solution line is replay-validated for legality
and canonical SAN. Positions are deduped by FEN against the existing pack.

Rating heuristic (documented calibration, not engine-anchored):
    base 800
    + 220 per additional player move in the solution
    + 120 if the first move is a sacrifice (captured value < mover value - 100)
    + 40 per plausible alternative forcing first move (capped +200)
    + 150 if mate, +80 if promotion, +60 if endgame (<= 12 pieces)
    clamped to 700..2300, rounded to nearest 10.
"""
import json
import re
import sys
from pathlib import Path

import chess

ROOT = Path(__file__).resolve().parent.parent
TARGET_TOTAL = 252
MAX_NEW_PER_GAME = 3
VALUES = {chess.PAWN: 100, chess.KNIGHT: 320, chess.BISHOP: 330,
          chess.ROOK: 500, chess.QUEEN: 900, chess.KING: 0}


def parse_historic_games():
    games = []
    for name in ("historicGames.ts", "historicGamesExtended.ts", "historicGamesMore.ts"):
        text = (ROOT / "src/engine" / name).read_text()
        # Split on game object starts: id: '...'
        for chunk in re.split(r"\n  \{\n", text):
            idm = re.search(r"""id: ['"]([^'"]+)['"]""", chunk)
            moves_m = re.search(r"moves: \[(.*?)\],\n  \}", chunk, re.S)
            if not idm or not moves_m:
                continue
            moves = re.findall(r"""['"]([^'"]+)['"]""", moves_m.group(1))
            def field(key):
                m = re.search(rf'''{key}: ['"]([^'"]*)['"]''', chunk)
                return m.group(1) if m else ""
            year_m = re.search(r"year: (\d+)", chunk)
            crit_m = re.search(r"criticalPly: (\d+)", chunk)
            games.append({
                "id": idm.group(1),
                "white": field("white"),
                "black": field("black"),
                "year": int(year_m.group(1)) if year_m else 0,
                "criticalPly": int(crit_m.group(1)) if crit_m else 0,
                "moves": moves,
            })
    return games


def material(board, color):
    return sum(VALUES[p.piece_type] for p in board.piece_map().values() if p.color == color)


def forcing(board, move):
    return board.is_capture(move) or board.gives_check(move) or bool(move.promotion)


def alternatives(board, chosen):
    """Other forcing first moves that do not immediately hang material."""
    count = 0
    for move in board.legal_moves:
        if move == chosen or not forcing(board, move):
            continue
        captured = board.piece_at(move.to_square)
        mover = board.piece_at(move.from_square)
        gain = (VALUES[captured.piece_type] if captured else 0)
        if mover and gain >= VALUES[mover.piece_type] - 100:
            count += 1
    return count


def rate(board, solution_moves, themes):
    player_moves = (len(solution_moves) + 1) // 2
    rating = 800 + 220 * (player_moves - 1)
    first = solution_moves[0]
    captured = board.piece_at(first.to_square)
    mover = board.piece_at(first.from_square)
    if mover and (VALUES[captured.piece_type] if captured else 0) < VALUES[mover.piece_type] - 100:
        rating += 120  # sacrifice
    rating += min(200, 40 * alternatives(board, first))
    if "mate" in themes:
        rating += 150
    if "promotion" in themes:
        rating += 80
    if len(board.piece_map()) <= 12:
        rating += 60
    return max(700, min(2300, round(rating / 10) * 10))


def themes_for(board, solution_san, solution_moves):
    themes = []
    if solution_san[-1].endswith("#"):
        themes.append("mate")
    if any(board.is_capture(m) for m in solution_moves[::2]):
        themes.append("capture")
    if any("+" in s or "#" in s for s in solution_san[::2]):
        themes.append("check")
    if any(m.promotion for m in solution_moves):
        themes.append("promotion")
    if len(board.piece_map()) <= 12:
        themes.append("endgame")
    return themes or ["tactic"]


def validate(fen, solution_san):
    board = chess.Board(fen)
    for san in solution_san:
        move = board.parse_san(san)  # raises if illegal
        if board.san(move) != san:
            return False
        board.push(move)
    return True


def mine_game(game, existing_fens):
    board = chess.Board()
    positions = []  # (ply, fen, board copy)
    sans = []
    for san in game["moves"]:
        positions.append((len(sans) + 1, board.fen(), board.copy()))
        move = board.parse_san(san)
        sans.append(board.san(move))
        board.push(move)
    candidates = []
    for ply, fen, pos in positions:
        if fen in existing_fens:
            continue
        # Solution lengths: 1 (mate), 3, or 5 plies from this position.
        for length in (5, 3, 1):
            if ply + length - 1 > len(sans):
                continue
            solution_san = sans[ply - 1: ply - 1 + length]
            sim = pos.copy()
            moves = []
            ok = True
            for san in solution_san:
                mv = sim.parse_san(san)
                moves.append(mv)
                sim.push(mv)
            first = moves[0]
            if length == 1 and not solution_san[0].endswith("#"):
                continue
            if not forcing(pos, first):
                continue
            if length >= 3:
                # Opponent reply constrained: in check with few replies, or recapture.
                after_first = pos.copy()
                after_first.push(first)
                reply = moves[1]
                constrained = (
                    (after_first.is_check() and after_first.legal_moves.count() <= 4)
                    or after_first.is_capture(reply)
                )
                if not constrained:
                    continue
                # Follow-up must be forcing too.
                after_reply = after_first.copy()
                after_reply.push(reply)
                if not forcing(after_reply, moves[2]):
                    continue
            # Material outcome must not be losing for the player (unless mate).
            player = pos.turn
            before = material(pos, player) - material(pos, not player)
            after = material(sim, player) - material(sim, not player)
            if not sim.is_checkmate() and after < before - 100:
                continue
            themes = themes_for(pos, solution_san, moves)
            # Prefer positions near the game's critical moment.
            distance = abs(ply - game["criticalPly"]) if game["criticalPly"] else ply
            candidates.append({
                "id": f"hist-{game['id']}-p{ply}",
                "fen": fen,
                "solutionSan": solution_san,
                "rating": rate(pos, moves, themes),
                "themes": themes,
                "source": f"{game['white']} vs {game['black']}, {game['year']}",
                "_score": (length, -distance),
            })
            break  # longest solution for this position only
    candidates.sort(key=lambda c: c["_score"], reverse=True)
    picked = []
    used_plies = []
    for cand in candidates:
        ply = int(cand["id"].rsplit("-p", 1)[1])
        if any(abs(ply - p) < 4 for p in used_plies):
            continue
        picked.append(cand)
        used_plies.append(ply)
        if len(picked) >= MAX_NEW_PER_GAME:
            break
    return picked


def mine_lessons(existing_fens):
    data = json.loads((ROOT / "lessons/curriculum-v2.json").read_text())
    out = []
    for lesson in data["lessons"]:
        fen = lesson["fen"]
        if fen in existing_fens:
            continue
        # Main line: correct player move, first opponent child, repeat.
        solution = []
        node = lesson.get("root", [])
        while node:
            correct = next((n for n in node if n.get("correct")), None)
            if not correct:
                break
            solution.append(correct["move"])
            children = correct.get("children", [])
            if not children:
                break
            solution.append(children[0]["move"])
            node = children[0].get("children", [])
            if len(solution) >= 5:
                break
        if len(solution) % 2 == 0:
            solution = solution[:-1]
        if not solution or not validate(fen, solution):
            continue
        board = chess.Board(fen)
        moves = []
        sim = board.copy()
        for san in solution:
            mv = sim.parse_san(san)
            moves.append(mv)
            sim.push(mv)
        themes = themes_for(board, solution, moves)
        if lesson["stage"] == "openings":
            themes = ["opening"] if themes == ["tactic"] else themes
        out.append({
            "id": f"lesson-{lesson['id']}",
            "fen": fen,
            "solutionSan": solution,
            "rating": rate(board, moves, themes),
            "themes": themes,
            "source": f"KingCraft lesson: {lesson['title']}",
            "_score": (len(solution), 0),
        })
    return out


def main():
    pack_path = ROOT / "data/puzzles-v1.json"
    pack = json.loads(pack_path.read_text())
    existing = pack["puzzles"]
    existing_fens = {p["fen"] for p in existing}
    print(f"existing puzzles: {len(existing)}")

    games = parse_historic_games()
    print(f"historic games parsed: {len(games)}")
    pool = []
    for game in games:
        pool.extend(mine_game(game, existing_fens))
    pool.extend(mine_lessons(existing_fens))
    # Dedupe by FEN, prefer longer solutions / lesson sources last.
    pool.sort(key=lambda c: c["_score"], reverse=True)
    seen = set(existing_fens)
    fresh = []
    for cand in pool:
        if cand["fen"] in seen:
            continue
        seen.add(cand["fen"])
        fresh.append(cand)
    print(f"fresh candidates: {len(fresh)}")

    need = TARGET_TOTAL - len(existing)
    chosen = fresh[:need]
    used_ids = {p["id"] for p in existing}
    for cand in chosen:
        base = cand["id"]
        suffix = 2
        while cand["id"] in used_ids:
            cand["id"] = f"{base}-{suffix}"
            suffix += 1
        used_ids.add(cand["id"])
    for cand in chosen:
        assert validate(cand["fen"], cand["solutionSan"]), cand["id"]
        del cand["_score"]
    # Validate the whole pack before writing.
    for puzzle in existing:
        assert validate(puzzle["fen"], puzzle["solutionSan"]), puzzle["id"]

    pack["puzzles"] = existing + chosen
    pack["generatedFrom"] = (
        "Historic games (public domain scores) mined for forcing sequences + "
        "curriculum lesson main lines; scripts/mine-puzzles.py; ratings by "
        "documented depth/sacrifice/alternatives heuristic"
    )
    pack_path.write_text(json.dumps(pack, indent=1) + "\n")
    print(f"wrote {len(pack['puzzles'])} puzzles ({len(chosen)} new)")


if __name__ == "__main__":
    sys.exit(main())
