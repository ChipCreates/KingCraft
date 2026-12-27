//! `chess-cli`: Developer verification, perft runner, FEN/PGN validator,
//! deterministic self-play harness, and optional dev-time external `--stockfish` check.
//!
//! Licensing boundary (PROVENANCE.md):
//! - KingCraft is MIT licensed and NEVER bundles, links, or ships Stockfish (GPLv3).
//! - The optional `--stockfish <PATH>` check spawns a user-installed local binary
//!   solely during development to cross-check positions and lessons.

use std::env;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, ExitCode, Stdio};
use std::time::Instant;

use chess_core::{perft, Color, DrawReason, GameStatus, MatePossibility, Position, START_FEN};
use chess_engine::{evaluate, search, SearchLimits};
use chess_opponent::{
    choose_level_move, choose_planned_move, level_config, LevelId, PlanState,
    MAX_PLAN_EVAL_SACRIFICE_CP,
};
mod elo_anchor;
use chess_tutor::{audit_lesson, load_core_curriculum, parse_lesson_pack_json};

struct PerftCase {
    name: &'static str,
    fen: &'static str,
    targets: &'static [(u8, u64)],
}

/// Exact verification targets pinned in `rules.md`.
const RULES_PERFT_SUITE: &[PerftCase] = &[
    PerftCase {
        name: "Start position",
        fen: START_FEN,
        targets: &[(1, 20), (2, 400), (3, 8_902), (4, 197_281), (5, 4_865_609)],
    },
    PerftCase {
        name: "Kiwipete",
        fen: "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        targets: &[(1, 48), (2, 2_039), (3, 97_862), (4, 4_085_603)],
    },
    PerftCase {
        name: "Position 3",
        fen: "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
        targets: &[(1, 14), (2, 191), (3, 2_812), (4, 43_238), (5, 674_624)],
    },
    PerftCase {
        name: "Position 4",
        fen: "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
        targets: &[(1, 6), (2, 264), (3, 9_467), (4, 422_333)],
    },
    PerftCase {
        name: "Position 5",
        fen: "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
        targets: &[(1, 44), (2, 1_486), (3, 62_379), (4, 2_103_487)],
    },
];

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() || matches!(args[0].as_str(), "-h" | "--help" | "help") {
        print_usage();
        return ExitCode::SUCCESS;
    }

    let result = match args[0].as_str() {
        "perft" => cmd_perft(&args[1..]),
        "validate-fen" => cmd_validate_fen(&args[1..]),
        "validate-pgn" => cmd_validate_pgn(&args[1..]),
        "self-play" => cmd_self_play(&args[1..]),
        "plan-self-play" => cmd_plan_self_play(&args[1..]),
        "gauntlet" => cmd_gauntlet(&args[1..]),
        "elo-anchor" => elo_anchor::cmd_elo_anchor(&args[1..]),
        "check" => cmd_check(&args[1..]),
        "check-lessons" => cmd_check_lessons(&args[1..]),
        "rules-probe" => cmd_rules_probe(),
        other => Err(format!("Unknown subcommand '{other}'. Run with --help.")),
    };

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(msg) => {
            eprintln!("error: {msg}");
            ExitCode::FAILURE
        }
    }
}

fn print_usage() {
    println!(
        "\
KingCraft chess-cli (MIT, offline-first)

USAGE:
  chess-cli perft [--suite] [--max-depth <N>] [--fen <FEN>] [--depth <N>] [--divide]
  chess-cli validate-fen <FEN>
  chess-cli validate-pgn <PATH> | --inline <PGN>
  chess-cli self-play [--games <N>] [--depth <D>] [--nodes <N>] [--seed <S>] [--max-plies <P>] [--pgn-out <PATH>]
  chess-cli plan-self-play [--level <novice|casual|club-beginner|club-intermediate|steady|advanced|master>] [--games <N>] [--max-plies <P>] [--seed <S>]
  chess-cli gauntlet [--games <N>] [--max-plies <P>] [--seed <S>]
  chess-cli elo-anchor --stockfish <LOCAL_BIN> [--games <N>] [--chain-games <N>] [--threads <N>] [--movetime-ms <N>] [--seed <S>]
  chess-cli check --fen <FEN> [--depth <D>] [--nodes <N>] [--seed <S>] [--stockfish <LOCAL_BIN>]
  chess-cli check-lessons [--pack <JSON_PATH>] [--margin-cp <N>] [--seed <S>]

NOTE:
  --stockfish invokes a local user-supplied binary solely for dev-time verification.
  Stockfish (GPLv3) is never bundled or shipped with KingCraft."
    );
}

fn cmd_perft(args: &[String]) -> Result<(), String> {
    let mut suite = false;
    let mut divide = false;
    let mut fen = START_FEN.to_string();
    let mut depth: u8 = 3;
    let mut suite_max_depth: u8 = 4;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--suite" => suite = true,
            "--divide" => divide = true,
            "--fen" => {
                i += 1;
                fen = args.get(i).ok_or("--fen requires a value")?.clone();
            }
            "--depth" => {
                i += 1;
                depth = args
                    .get(i)
                    .ok_or("--depth requires a number")?
                    .parse()
                    .map_err(|_| "invalid --depth value")?;
            }
            "--max-depth" => {
                i += 1;
                suite_max_depth = args
                    .get(i)
                    .ok_or("--max-depth requires a number")?
                    .parse()
                    .map_err(|_| "invalid --max-depth value")?;
            }
            flag => return Err(format!("Unknown perft flag '{flag}'")),
        }
        i += 1;
    }

    if suite {
        let mut all_ok = true;
        for case in RULES_PERFT_SUITE {
            let pos = Position::from_fen(case.fen).map_err(|e| e.to_string())?;
            println!("== {} ==", case.name);
            for &(d, expected) in case.targets {
                if d > suite_max_depth {
                    continue;
                }
                let t0 = Instant::now();
                let actual = perft(&pos, d);
                let ms = t0.elapsed().as_millis();
                let ok = actual == expected;
                if !ok {
                    all_ok = false;
                }
                println!(
                    "  depth {d}: actual={actual:>10} expected={expected:>10}  [{:>4}]  ({ms} ms)",
                    if ok { "PASS" } else { "FAIL" }
                );
            }
        }
        return if all_ok {
            Ok(())
        } else {
            Err("One or more perft targets failed".into())
        };
    }

    let pos = Position::from_fen(&fen).map_err(|e| e.to_string())?;
    let t0 = Instant::now();
    if divide {
        let mut total = 0u64;
        for mv in pos.legal_moves() {
            let sub = if depth <= 1 {
                1
            } else {
                perft(&pos.make_move(mv), depth - 1)
            };
            println!("{}: {sub}", mv.uci());
            total += sub;
        }
        println!("Total (depth {depth}): {total} ({} ms)", t0.elapsed().as_millis());
    } else {
        let nodes = perft(&pos, depth);
        println!("Nodes (depth {depth}): {nodes} ({} ms)", t0.elapsed().as_millis());
    }
    Ok(())
}

fn cmd_validate_fen(args: &[String]) -> Result<(), String> {
    if args.is_empty() {
        return Err("validate-fen requires a FEN string".into());
    }
    let fen = args.join(" ");
    let pos = Position::from_fen(&fen).map_err(|e| format!("Invalid FEN: {e}"))?;
    let legal = pos.legal_moves();
    let ev = evaluate(&pos);

    println!("Status:          VALID");
    println!("Normalized FEN:  {}", pos.to_fen());
    println!("Side to move:    {:?}", pos.side_to_move);
    println!("In check:        {}", pos.in_check());
    println!("Legal moves:     {}", legal.len());
    println!("Game status:     {:?}", pos.status());
    println!(
        "Static eval:     {:+} cp (White POV) | phase {}/24",
        ev.white_cp, ev.phase
    );
    println!(
        "Separated terms: material={:+} pst={:+} mobility={:+} pawns={:+} king={:+} files={:+}",
        ev.terms.material,
        ev.terms.piece_square,
        ev.terms.mobility,
        ev.terms.pawn_structure,
        ev.terms.king_safety,
        ev.terms.file_control,
    );
    Ok(())
}

/// Validates PGN movetext by legally replaying every SAN token against `chess-core`.
pub fn validate_pgn_text(pgn: &str) -> Result<(usize, Position, Option<String>), String> {
    let mut start_fen: Option<String> = None;
    let mut movetext_lines = Vec::new();

    for line in pgn.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            if let Some(rest) = trimmed.strip_prefix("[FEN \"") {
                if let Some(val) = rest.strip_suffix("\"]") {
                    start_fen = Some(val.to_string());
                }
            }
        } else if !trimmed.is_empty() {
            movetext_lines.push(trimmed);
        }
    }

    let mut pos = match start_fen {
        Some(ref fen) => Position::from_fen(fen).map_err(|e| format!("Invalid PGN FEN header: {e}"))?,
        None => Position::start_position(),
    };

    let tokens = tokenize_pgn_movetext(&movetext_lines.join(" "));
    let mut plies = 0usize;
    let mut result_token: Option<String> = None;

    for tok in tokens {
        if matches!(tok.as_str(), "1-0" | "0-1" | "1/2-1/2" | "*") {
            result_token = Some(tok);
            break;
        }
        let mv = pos
            .parse_san(&tok)
            .map_err(|e| format!("Ply {}: {e} (FEN: {})", plies + 1, pos.to_fen()))?;
        pos = pos.make_move(mv);
        plies += 1;
    }

    Ok((plies, pos, result_token))
}

fn tokenize_pgn_movetext(raw: &str) -> Vec<String> {
    let mut cleaned = String::with_capacity(raw.len());
    let mut brace_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut in_line_comment = false;

    for ch in raw.chars() {
        if in_line_comment {
            if ch == '\n' {
                in_line_comment = false;
                cleaned.push(' ');
            }
            continue;
        }
        match ch {
            ';' if brace_depth == 0 && paren_depth == 0 => in_line_comment = true,
            '{' => brace_depth += 1,
            '}' => brace_depth = brace_depth.saturating_sub(1),
            '(' if brace_depth == 0 => paren_depth += 1,
            ')' if brace_depth == 0 => paren_depth = paren_depth.saturating_sub(1),
            _ if brace_depth == 0 && paren_depth == 0 => cleaned.push(ch),
            _ => {}
        }
    }

    cleaned
        .split_whitespace()
        .filter_map(|tok| {
            // Strip leading move numbers like "1." or "12..." or "1.e4"
            let t = tok.trim();
            if t.is_empty() || t.starts_with('$') {
                return None;
            }
            if let Some(pos) = t.rfind('.') {
                let prefix = &t[..pos];
                if prefix.chars().all(|c| c.is_ascii_digit() || c == '.') {
                    let rem = &t[pos + 1..];
                    return if rem.is_empty() {
                        None
                    } else {
                        Some(rem.to_string())
                    };
                }
            }
            Some(t.to_string())
        })
        .collect()
}

fn cmd_validate_pgn(args: &[String]) -> Result<(), String> {
    if args.is_empty() {
        return Err("validate-pgn requires a file path or --inline <PGN>".into());
    }
    let pgn = if args[0] == "--inline" {
        args[1..].join(" ")
    } else {
        fs::read_to_string(&args[0]).map_err(|e| format!("Failed to read '{}': {e}", args[0]))?
    };

    let (plies, final_pos, result_tok) = validate_pgn_text(&pgn)?;
    println!("Status:     VALID");
    println!("Plies:      {plies}");
    println!("Result tag: {}", result_tok.as_deref().unwrap_or("(none)"));
    println!("Board end:  {:?}", final_pos.status());
    println!("Final FEN:  {}", final_pos.to_fen());
    Ok(())
}

fn cmd_self_play(args: &[String]) -> Result<(), String> {
    let mut games: u32 = 1;
    let mut max_plies: u16 = 200;
    let mut max_depth: u8 = 3;
    let mut max_nodes: u64 = 12_000;
    let mut seed: u64 = 1;
    let mut pgn_out: Option<String> = None;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--games" => {
                i += 1;
                games = args.get(i).ok_or("--games needs value")?.parse().map_err(|_| "bad --games")?;
            }
            "--max-plies" => {
                i += 1;
                max_plies = args.get(i).ok_or("--max-plies needs value")?.parse().map_err(|_| "bad --max-plies")?;
            }
            "--depth" => {
                i += 1;
                max_depth = args.get(i).ok_or("--depth needs value")?.parse().map_err(|_| "bad --depth")?;
            }
            "--nodes" => {
                i += 1;
                max_nodes = args.get(i).ok_or("--nodes needs value")?.parse().map_err(|_| "bad --nodes")?;
            }
            "--seed" => {
                i += 1;
                seed = args.get(i).ok_or("--seed needs value")?.parse().map_err(|_| "bad --seed")?;
            }
            "--pgn-out" => {
                i += 1;
                pgn_out = Some(args.get(i).ok_or("--pgn-out needs path")?.clone());
            }
            flag => return Err(format!("Unknown self-play flag '{flag}'")),
        }
        i += 1;
    }

    let limits = SearchLimits {
        max_depth,
        max_nodes,
        tt_entries: 32_768,
        root_window_margin: Some(0),
    };

    let mut white_wins = 0u32;
    let mut black_wins = 0u32;
    let mut draws = 0u32;
    let mut all_pgns = String::new();

    for g in 0..games {
        let mut pos = Position::start_position();
        let mut san_moves = Vec::new();
        let game_seed = seed.wrapping_add((g as u64).wrapping_mul(10_000));

        for ply in 0..max_plies {
            if pos.status() != GameStatus::Ongoing {
                break;
            }
            let res = search(&pos, limits, game_seed.wrapping_add(ply as u64));
            let Some(mv) = res.best_move else {
                break;
            };
            san_moves.push(pos.move_to_san(mv));
            pos = pos.make_move(mv);
        }

        let (result_tag, reason) = match pos.status() {
            GameStatus::Checkmate { winner: Color::White } => {
                white_wins += 1;
                ("1-0", "Checkmate")
            }
            GameStatus::Checkmate { winner: Color::Black } => {
                black_wins += 1;
                ("0-1", "Checkmate")
            }
            GameStatus::Draw(DrawReason::Stalemate) => {
                draws += 1;
                ("1/2-1/2", "Stalemate")
            }
            GameStatus::Draw(DrawReason::FiftyMoveRule) => {
                draws += 1;
                ("1/2-1/2", "50-move rule")
            }
            GameStatus::Draw(DrawReason::ThreefoldRepetition) => {
                draws += 1;
                ("1/2-1/2", "Threefold repetition")
            }
            GameStatus::Draw(DrawReason::InsufficientMaterial) => {
                draws += 1;
                ("1/2-1/2", "Insufficient material")
            }
            GameStatus::Draw(DrawReason::FivefoldRepetition) => {
                draws += 1;
                ("1/2-1/2", "Fivefold repetition")
            }
            GameStatus::Draw(DrawReason::SeventyFiveMoveRule) => {
                draws += 1;
                ("1/2-1/2", "75-move rule")
            }
            GameStatus::Ongoing => {
                draws += 1;
                ("1/2-1/2", "Max plies reached")
            }
        };

        let pgn = format_pgn(g + 1, game_seed, result_tag, &san_moves);
        println!(
            "Game {:>2}: {} ({}, {} plies)",
            g + 1,
            result_tag,
            reason,
            san_moves.len()
        );
        all_pgns.push_str(&pgn);
        all_pgns.push('\n');
    }

    println!("Summary: +{white_wins} -{black_wins} ={draws} (seed={seed}, depth={max_depth}, nodes={max_nodes})");

    if let Some(path) = pgn_out {
        fs::write(&path, all_pgns).map_err(|e| format!("Failed to write PGN to '{path}': {e}"))?;
        println!("Wrote PGN to {path}");
    } else if games == 1 {
        println!("\n{all_pgns}");
    }

    Ok(())
}

fn format_pgn(round: u32, seed: u64, result: &str, moves: &[String]) -> String {
    let mut out = format!(
        "[Event \"KingCraft Self-Play\"]\n\
         [Site \"Offline\"]\n\
         [Round \"{round}\"]\n\
         [White \"KingCraft Engine\"]\n\
         [Black \"KingCraft Engine\"]\n\
         [Result \"{result}\"]\n\
         [Seed \"{seed}\"]\n\n"
    );
    for (idx, san) in moves.iter().enumerate() {
        if idx % 2 == 0 {
            out.push_str(&format!("{}. ", idx / 2 + 1));
        }
        out.push_str(san);
        out.push(' ');
    }
    out.push_str(result);
    out.push('\n');
    out
}

/// Inspects a position with `chess-engine` and optionally cross-checks against an external
/// user-installed local Stockfish binary (`--stockfish <PATH>`).
fn cmd_check(args: &[String]) -> Result<(), String> {
    let mut fen = START_FEN.to_string();
    let mut depth: u8 = 4;
    let mut nodes: u64 = 40_000;
    let mut seed: u64 = 1;
    let mut stockfish_bin: Option<String> = None;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--fen" => {
                i += 1;
                fen = args.get(i).ok_or("--fen needs value")?.clone();
            }
            "--depth" => {
                i += 1;
                depth = args.get(i).ok_or("--depth needs value")?.parse().map_err(|_| "bad --depth")?;
            }
            "--nodes" => {
                i += 1;
                nodes = args.get(i).ok_or("--nodes needs value")?.parse().map_err(|_| "bad --nodes")?;
            }
            "--seed" => {
                i += 1;
                seed = args.get(i).ok_or("--seed needs value")?.parse().map_err(|_| "bad --seed")?;
            }
            "--stockfish" => {
                i += 1;
                stockfish_bin = Some(args.get(i).ok_or("--stockfish needs path to local binary")?.clone());
            }
            flag => return Err(format!("Unknown check flag '{flag}'")),
        }
        i += 1;
    }

    let pos = Position::from_fen(&fen).map_err(|e| format!("Invalid FEN: {e}"))?;
    let limits = SearchLimits {
        max_depth: depth,
        max_nodes: nodes,
        tt_entries: 65_536,
        root_window_margin: None,
    };
    let kc = search(&pos, limits, seed);

    println!("Position: {}", pos.to_fen());
    println!(
        "KingCraft: depth={} nodes={} qnodes={} tt_hits={}",
        kc.depth_reached, kc.nodes, kc.qnodes, kc.tt_hits
    );
    for (rank, cand) in kc.candidates.iter().take(5).enumerate() {
        println!(
            "  #{:<2} {:<8} {:>+6} cp  (mat:{:+} pst:{:+} mob:{:+} pawn:{:+} king:{:+} file:{:+})",
            rank + 1,
            cand.san,
            cand.score_cp,
            cand.eval_after.terms.material,
            cand.eval_after.terms.piece_square,
            cand.eval_after.terms.mobility,
            cand.eval_after.terms.pawn_structure,
            cand.eval_after.terms.king_safety,
            cand.eval_after.terms.file_control,
        );
    }

    if let Some(sf_path) = stockfish_bin {
        println!("\nRunning optional dev-time external Stockfish check ({sf_path})...");
        let sf = query_external_stockfish(&sf_path, &pos.to_fen(), depth.max(8))?;
        println!("External Stockfish: bestmove={} score={:+} cp", sf.best_uci, sf.score_cp);
        if let Some(best) = kc.candidates.first() {
            let delta = (sf.score_cp - best.score_cp).abs();
            let same_move = best.mv.uci() == sf.best_uci;
            println!(
                "Comparison: move_match={} | score_delta={} cp",
                same_move, delta
            );
        }
    }

    Ok(())
}

struct ExternalStockfishResult {
    best_uci: String,
    score_cp: i32,
}

/// Dev-time external process invocation only. Never links or ships GPLv3 code.
fn query_external_stockfish(
    binary_path: &str,
    fen: &str,
    depth: u8,
) -> Result<ExternalStockfishResult, String> {
    let mut child = Command::new(binary_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to spawn local Stockfish binary '{binary_path}': {e}"))?;

    let mut stdin = child.stdin.take().ok_or("Failed to open Stockfish stdin")?;
    let stdout = child.stdout.take().ok_or("Failed to open Stockfish stdout")?;

    writeln!(stdin, "uci").map_err(|e| e.to_string())?;
    writeln!(stdin, "isready").map_err(|e| e.to_string())?;
    writeln!(stdin, "position fen {fen}").map_err(|e| e.to_string())?;
    writeln!(stdin, "go depth {depth}").map_err(|e| e.to_string())?;
    stdin.flush().map_err(|e| e.to_string())?;

    let reader = BufReader::new(stdout);
    let mut last_cp: i32 = 0;
    let mut best_uci: Option<String> = None;

    for line in reader.lines() {
        let line = line.map_err(|e| e.to_string())?;
        if line.starts_with("info ") {
            let parts: Vec<&str> = line.split_whitespace().collect();
            for win in parts.windows(3) {
                if win[0] == "score" && win[1] == "cp" {
                    if let Ok(v) = win[2].parse::<i32>() {
                        last_cp = v;
                    }
                } else if win[0] == "score" && win[1] == "mate" {
                    if let Ok(m) = win[2].parse::<i32>() {
                        last_cp = if m >= 0 { 29_900 - m } else { -29_900 - m };
                    }
                }
            }
        } else if line.starts_with("bestmove ") {
            best_uci = line.split_whitespace().nth(1).map(|s| s.to_string());
            break;
        }
    }

    let _ = writeln!(stdin, "quit");
    let _ = child.wait();

    Ok(ExternalStockfishResult {
        best_uci: best_uci.ok_or("External Stockfish returned no bestmove")?,
        score_cp: last_cp,
    })
}

/// Audits a Lesson Schema v1 JSON pack (or the embedded core curriculum) for legal FENs,
/// legal branches, and unlisted legal moves scoring within `--margin-cp` of `correct: true`.
fn cmd_check_lessons(args: &[String]) -> Result<(), String> {
    let mut pack_path: Option<String> = None;
    let mut margin_cp: i32 = 50;
    let mut seed: u64 = 42;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--pack" => {
                i += 1;
                pack_path = Some(args.get(i).ok_or("--pack needs a JSON path")?.clone());
            }
            "--margin-cp" => {
                i += 1;
                margin_cp = args
                    .get(i)
                    .ok_or("--margin-cp needs integer centipawns")?
                    .parse()
                    .map_err(|_| "bad --margin-cp")?;
            }
            "--seed" => {
                i += 1;
                seed = args
                    .get(i)
                    .ok_or("--seed needs integer")?
                    .parse()
                    .map_err(|_| "bad --seed")?;
            }
            flag => return Err(format!("Unknown check-lessons flag '{flag}'")),
        }
        i += 1;
    }

    let pack = match pack_path {
        Some(ref path) => {
            let raw = fs::read_to_string(path)
                .map_err(|e| format!("Failed to read lesson pack '{path}': {e}"))?;
            parse_lesson_pack_json(&raw)?
        }
        None => load_core_curriculum()?,
    };

    println!(
        "Auditing pack '{}' v{} ({} lessons, unlisted margin = {} cp)...",
        pack.pack_id,
        pack.pack_version,
        pack.lessons.len(),
        margin_cp
    );

    let mut any_error = false;
    let mut warning_count = 0usize;
    let mut defect_count = 0usize;

    for lesson in &pack.lessons {
        let report = audit_lesson(lesson, margin_cp, seed);
        if report.legal_ok && report.unlisted_close_moves.is_empty() {
            println!("  [PASS] {:<30} ({:?})", lesson.id, lesson.stage);
        } else {
            if !report.legal_ok {
                any_error = true;
                println!("  [FAIL] {:<30}", lesson.id);
                for err in &report.errors {
                    println!("         error: {err}");
                }
            } else if report.unlisted_close_moves.iter().any(|w| w.defect) {
                println!("  [DEFECT] {:<28}", lesson.id);
            } else {
                println!("  [WARN] {:<30}", lesson.id);
            }
            for w in &report.unlisted_close_moves {
                warning_count += 1;
                if w.defect {
                    defect_count += 1;
                }
                println!(
                    "         {} unlisted '{}' ({:+} cp) within {} cp of marked correct '{}' ({:+} cp) at {:?}",
                    if w.defect { "DEFECT" } else { "also-good" },
                    w.unlisted_san,
                    w.unlisted_score_cp,
                    w.delta_cp,
                    w.correct_san,
                    w.correct_score_cp,
                    w.move_path
                );
            }
        }
    }

    println!(
        "Audit complete: {} unlisted-move warnings ({} defects, {} also-good alternatives).",
        warning_count,
        defect_count,
        warning_count - defect_count
    );
    if any_error {
        Err("One or more lessons failed structural or legality checks".into())
    } else if defect_count > 0 {
        Err(format!(
            "{defect_count} lesson defect(s): unlisted moves outclass the marked-correct move"
        ))
    } else {
        Ok(())
    }
}

/// Phase 5: Runs deterministic planned self-play to audit plan activation,
/// plan-changed-choice rates, and the strict `MAX_PLAN_EVAL_SACRIFICE_CP = 75` invariant.
fn cmd_plan_self_play(args: &[String]) -> Result<(), String> {
    let mut level_id = LevelId::ClubBeginner;
    let mut games: u32 = 1;
    let mut max_plies: u16 = 60;
    let mut seed: u64 = 42;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--level" => {
                i += 1;
                let v = args.get(i).ok_or("--level needs a level id")?;
                level_id = match v.as_str() {
                    "novice" => LevelId::Novice,
                    "casual" => LevelId::Casual,
                    "club-beginner" => LevelId::ClubBeginner,
                    "club-intermediate" => LevelId::ClubIntermediate,
                    "steady" => LevelId::Steady,
                    "advanced" => LevelId::Advanced,
                    "master" => LevelId::Master,
                    other => return Err(format!("Unknown level '{other}'")),
                };
            }
            "--games" => {
                i += 1;
                games = args.get(i).ok_or("--games needs value")?.parse().map_err(|_| "bad --games")?;
            }
            "--max-plies" => {
                i += 1;
                max_plies = args.get(i).ok_or("--max-plies needs value")?.parse().map_err(|_| "bad --max-plies")?;
            }
            "--seed" => {
                i += 1;
                seed = args.get(i).ok_or("--seed needs value")?.parse().map_err(|_| "bad --seed")?;
            }
            flag => return Err(format!("Unknown plan-self-play flag '{flag}'")),
        }
        i += 1;
    }

    let cfg = level_config(level_id);
    let mut total_planned_moves = 0u32;
    let mut changed_choices = 0u32;
    let mut max_sacrifice_seen = i32::MIN;

    for g in 0..games {
        let mut pos = Position::start_position();
        let mut white_plan = PlanState::default();
        let mut black_plan = PlanState::default();
        let game_seed = seed.wrapping_add((g as u64).wrapping_mul(10_000));

        for ply_idx in 0..max_plies {
            if pos.status() != GameStatus::Ongoing {
                break;
            }
            let ply_num = ply_idx + 1;
            let state_ref = if pos.side_to_move == Color::White {
                &white_plan
            } else {
                &black_plan
            };
            let Some(planned) =
                choose_planned_move(&pos, &cfg, state_ref, ply_num, game_seed.wrapping_add(ply_idx as u64))
            else {
                break;
            };

            total_planned_moves += 1;
            if planned.log_entry.plan_changed_choice {
                changed_choices += 1;
            }
            if planned.log_entry.eval_given_up > max_sacrifice_seen {
                max_sacrifice_seen = planned.log_entry.eval_given_up;
            }
            if planned.log_entry.eval_given_up > MAX_PLAN_EVAL_SACRIFICE_CP {
                return Err(format!(
                    "Honesty invariant violated on ply {}: evalGivenUp={} > {}",
                    ply_num, planned.log_entry.eval_given_up, MAX_PLAN_EVAL_SACRIFICE_CP
                ));
            }

            if pos.side_to_move == Color::White {
                white_plan = planned.plan_state;
            } else {
                black_plan = planned.plan_state;
            }
            pos = pos.make_move(planned.decision.mv);
        }

        println!(
            "Game {}: finished {:?} (level={}, seed={})",
            g + 1,
            pos.status(),
            cfg.name,
            game_seed
        );
    }

    println!(
        "Plan Honesty Summary: moves={total_planned_moves}, planChangedChoice={changed_choices}, maxEvalGivenUp={} cp (cap={} cp)",
        if max_sacrifice_seen == i32::MIN { 0 } else { max_sacrifice_seen },
        MAX_PLAN_EVAL_SACRIFICE_CP
    );
    Ok(())
}

/// Phase D: Runs seeded Elo gauntlet matches between adjacent tiers across the 7-tier ladder.
fn cmd_gauntlet(args: &[String]) -> Result<(), String> {
    let mut games_per_pair: u32 = 10;
    let mut max_plies: u16 = 120;
    let mut seed: u64 = 2026;
    let mut pair_filter: Option<String> = None;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--games" => {
                i += 1;
                games_per_pair = args.get(i).ok_or("--games needs value")?.parse().map_err(|_| "bad --games")?;
            }
            "--max-plies" => {
                i += 1;
                max_plies = args.get(i).ok_or("--max-plies needs value")?.parse().map_err(|_| "bad --max-plies")?;
            }
            "--seed" => {
                i += 1;
                seed = args.get(i).ok_or("--seed needs value")?.parse().map_err(|_| "bad --seed")?;
            }
            "--pair" => {
                i += 1;
                pair_filter = Some(args.get(i).ok_or("--pair needs strong:weak")?.clone());
            }
            flag => return Err(format!("Unknown gauntlet flag '{flag}'")),
        }
        i += 1;
    }

    let ladder = [
        LevelId::Novice,
        LevelId::Casual,
        LevelId::ClubBeginner,
        LevelId::ClubIntermediate,
        LevelId::Steady,
        LevelId::Advanced,
        LevelId::Master,
    ];

    println!("KingCraft 7-Tier Gauntlet ({games_per_pair} games/pair, max {max_plies} plies, seed={seed})");
    for pair in ladder.windows(2) {
        let weak = level_config(pair[0]);
        let strong = level_config(pair[1]);
        if let Some(filter) = &pair_filter {
            let want = format!("{}:{}", strong.name.to_lowercase().replace(' ', "-"), weak.name.to_lowercase().replace(' ', "-"));
            if &want != filter {
                continue;
            }
        }
        let mut strong_pts = 0.0f64;
        let mut wins = 0u32;
        let mut losses = 0u32;
        let mut draws = 0u32;

        for g in 0..games_per_pair {
            let strong_is_white = g % 2 == 0;
            let mut pos = Position::start_position();
            let game_seed = seed.wrapping_add((g as u64).wrapping_mul(10_000));

            for ply in 0..max_plies {
                if pos.status() != GameStatus::Ongoing {
                    break;
                }
                let use_strong = (pos.side_to_move == Color::White) == strong_is_white;
                let cfg = if use_strong { &strong } else { &weak };
                let Some(decision) = choose_level_move(&pos, cfg, game_seed.wrapping_add(ply as u64)) else {
                    break;
                };
                pos = pos.make_move(decision.mv);
            }

            match pos.status() {
                GameStatus::Checkmate { winner } => {
                    let strong_won = (winner == Color::White) == strong_is_white;
                    if strong_won {
                        wins += 1;
                        strong_pts += 1.0;
                    } else {
                        losses += 1;
                    }
                }
                _ => {
                    draws += 1;
                    strong_pts += 0.5;
                }
            }
        }

        let pct = (strong_pts / games_per_pair.max(1) as f64) * 100.0;
        // Elo difference implied by score fraction (clamped away from 0/1).
        let frac = (strong_pts / games_per_pair.max(1) as f64).clamp(0.02, 0.98);
        let elo_diff = -400.0 * ((1.0 / frac) - 1.0).log10();
        println!(
            "  {:>18} (~{}) vs {:<18} (~{}): +{wins} -{losses} ={draws} ({pct:.1}%, implied +{elo_diff:.0} Elo)",
            strong.name, strong.estimated_elo, weak.name, weak.estimated_elo
        );
    }

    Ok(())
}

/// Reads JSONL requests `{ "fen": "...", "moves": ["e2e4", ...] }` from stdin
/// and emits JSONL responses with canonical `chess-core` state for differential
/// Rust-vs-TypeScript rules parity testing.
fn cmd_rules_probe() -> Result<(), String> {
    #[derive(serde::Deserialize)]
    struct ProbeReq {
        fen: String,
        #[serde(default)]
        moves: Vec<String>,
    }

    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();

    for line in stdin.lock().lines() {
        let line = line.map_err(|e| format!("stdin read failed: {e}"))?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: ProbeReq =
            serde_json::from_str(trimmed).map_err(|e| format!("invalid probe JSON: {e}"))?;

        let parsed = Position::from_fen(&req.fen);
        let mut pos = match parsed {
            Ok(p) => p,
            Err(e) => {
                let resp = serde_json::json!({ "ok": false, "error": e.0 });
                writeln!(out, "{resp}").map_err(|e| e.to_string())?;
                continue;
            }
        };

        let mut move_err: Option<String> = None;
        for uci in &req.moves {
            match pos.parse_uci(uci) {
                Ok(mv) => pos = pos.make_move(mv),
                Err(e) => {
                    move_err = Some(e.0);
                    break;
                }
            }
        }
        if let Some(err) = move_err {
            let resp = serde_json::json!({ "ok": false, "error": err });
            writeln!(out, "{resp}").map_err(|e| e.to_string())?;
            continue;
        }

        let mut legal_ucis: Vec<String> = pos.legal_moves().iter().map(|m| m.uci()).collect();
        legal_ucis.sort();

        let status = match pos.status() {
            GameStatus::Ongoing => serde_json::json!({ "kind": "Ongoing" }),
            GameStatus::Checkmate { winner } => serde_json::json!({
                "kind": "Checkmate",
                "winner": if winner == Color::White { "w" } else { "b" }
            }),
            GameStatus::Draw(reason) => serde_json::json!({
                "kind": "Draw",
                "reason": format!("{reason:?}")
            }),
        };

        let claim = pos.claimable_draw();
        let mp_str = |m: MatePossibility| match m {
            MatePossibility::Possible => "Possible",
            MatePossibility::Impossible => "Impossible",
            MatePossibility::Unresolved => "Unresolved",
        };

        let resp = serde_json::json!({
            "ok": true,
            "fen": pos.to_fen(),
            "hash": format!("{:016x}", pos.hash),
            "legalUcis": legal_ucis,
            "status": status,
            "claimableDraw": {
                "threefoldRepetition": claim.threefold_repetition,
                "fiftyMoveRule": claim.fifty_move_rule,
                "canClaim": claim.can_claim(),
                "reason": claim.reason().map(|r| format!("{r:?}")),
            },
            "repetitionCount": pos.repetition_count(),
            "assessWhite": mp_str(pos.assess_possible_checkmate(Color::White)),
            "assessBlack": mp_str(pos.assess_possible_checkmate(Color::Black)),
        });
        writeln!(out, "{resp}").map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_classic_italian_pgn() {
        let pgn = r#"
[Event "Test"]
[White "A"]
[Black "B"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *
"#;
        let (plies, pos, result) = validate_pgn_text(pgn).expect("valid PGN");
        assert_eq!(plies, 6);
        assert_eq!(result.as_deref(), Some("*"));
        assert_eq!(pos.side_to_move, Color::White);
    }

    #[test]
    fn rejects_illegal_pgn_move() {
        let pgn = "1. e4 e5 2. Ke8 *";
        assert!(validate_pgn_text(pgn).is_err());
    }
}
