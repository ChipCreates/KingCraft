//! Dev-time Elo anchoring gauntlet (see docs/elo-anchoring.md).
//!
//! Plays KingCraft tiers against a user-installed local Stockfish binary
//! (UCI_LimitStrength / UCI_Elo) and against adjacent KingCraft tiers for
//! the sub-1320 chain. Stockfish (GPLv3) is never bundled or shipped; this
//! spawns a local binary solely for development calibration, consistent
//! with the existing `check --stockfish` boundary in PROVENANCE.md.

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};

use chess_core::{Color, GameStatus, Position};
use chess_engine::evaluate;
use chess_opponent::{choose_level_move, level_config, LevelId};

/// Varied opening positions (after 3-5 plies) to diversify games.
const OPENINGS: &[&str] = &[
    // Italian
    "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
    // Sicilian
    "rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2",
    // French
    "rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
    // Caro-Kann
    "rnbqkbnr/pp1ppppp/2p5/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
    // Queen's Gambit Declined
    "rnbqkb1r/ppp1pppp/5n2/3p4/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 2 3",
    // King's Indian structure
    "rnbqkb1r/pppppp1p/5np1/8/2PP4/2N5/PP2PPPP/R1BQKBNR w KQkq - 2 3",
    // London
    "rnbqkb1r/ppp1pppp/5n2/3p4/3P1B2/8/PPP1PPPP/RN1QKBNR w KQkq - 2 3",
    // Ruy Lopez
    "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
];

#[derive(Clone, Copy)]
enum Opponent {
    Stockfish(u16),
    KingCraft(LevelId),
}

struct Sf {
    child: Child,
    reader: BufReader<std::process::ChildStdout>,
}

impl Sf {
    fn start(path: &str, elo: u16) -> Result<Self, String> {
        let mut child = Command::new(path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("spawn stockfish: {e}"))?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let mut sf = Sf {
            child,
            reader: BufReader::new(stdout),
        };
        sf.send("uci")?;
        sf.wait_for("uciok")?;
        sf.send("setoption name Threads value 1")?;
        sf.send("setoption name Hash value 64")?;
        sf.send("setoption name UCI_LimitStrength value true")?;
        sf.send(&format!("setoption name UCI_Elo value {elo}"))?;
        sf.send("isready")?;
        sf.wait_for("readyok")?;
        Ok(sf)
    }
    fn send(&mut self, cmd: &str) -> Result<(), String> {
        let stdin = self.child.stdin.as_mut().ok_or("no stdin")?;
        writeln!(stdin, "{cmd}").map_err(|e| e.to_string())?;
        stdin.flush().map_err(|e| e.to_string())
    }
    fn wait_for(&mut self, token: &str) -> Result<(), String> {
        let mut line = String::new();
        loop {
            line.clear();
            if self
                .reader
                .read_line(&mut line)
                .map_err(|e| e.to_string())?
                == 0
            {
                return Err("stockfish closed stdout".into());
            }
            if line.trim() == token {
                return Ok(());
            }
        }
    }
    fn best_move(&mut self, fen: &str, movetime_ms: u64) -> Result<String, String> {
        self.send(&format!("position fen {fen}"))?;
        self.send(&format!("go movetime {movetime_ms}"))?;
        let mut line = String::new();
        loop {
            line.clear();
            if self
                .reader
                .read_line(&mut line)
                .map_err(|e| e.to_string())?
                == 0
            {
                return Err("stockfish closed stdout".into());
            }
            if let Some(rest) = line.trim().strip_prefix("bestmove ") {
                return Ok(rest.split_whitespace().next().unwrap_or("").to_string());
            }
        }
    }
}

impl Drop for Sf {
    fn drop(&mut self) {
        let _ = self.send("quit");
        let _ = self.child.wait();
    }
}

/// One game. Returns KC score: 1.0 win, 0.5 draw, 0.0 loss.
fn play_game(
    kc: LevelId,
    opp: Opponent,
    kc_white: bool,
    opening_fen: &str,
    seed: u64,
    sf_path: &str,
    movetime_ms: u64,
    max_plies: u16,
) -> Result<f64, String> {
    let mut pos = Position::from_fen(opening_fen).map_err(|e| format!("opening fen: {e:?}"))?;
    let kc_cfg = level_config(kc);
    let mut sf = match opp {
        Opponent::Stockfish(elo) => Some(Sf::start(sf_path, elo)?),
        Opponent::KingCraft(_) => None,
    };
    for ply in 0..max_plies {
        match pos.status() {
            GameStatus::Ongoing => {}
            GameStatus::Checkmate { winner } => {
                return Ok(if (winner == Color::White) == kc_white {
                    1.0
                } else {
                    0.0
                });
            }
            _ => return Ok(0.5),
        }
        let kc_turn = (pos.side_to_move == Color::White) == kc_white;
        // Adjudication to bound runtime: resign hopeless, draw dead-equal late.
        let stm_cp = evaluate(&pos).side_to_move_cp;
        if stm_cp < -1000 {
            return Ok(if kc_turn { 0.0 } else { 1.0 });
        }
        if ply >= 120 && stm_cp.abs() < 30 {
            return Ok(0.5);
        }
        // KC bot claim policy (mirrors app): claim when available and not winning.
        if kc_turn && pos.can_claim_draw() && evaluate(&pos).side_to_move_cp <= 50 {
            return Ok(0.5);
        }
        let mv = if kc_turn {
            choose_level_move(&pos, &kc_cfg, seed.wrapping_add(ply as u64))
                .ok_or("kc no move")?
                .mv
        } else {
            match opp {
                Opponent::Stockfish(_) => {
                    let uci = sf.as_mut().unwrap().best_move(&pos.to_fen(), movetime_ms)?;
                    if uci == "(none)" || uci.is_empty() {
                        return Ok(0.5);
                    }
                    pos.parse_uci(&uci)
                        .map_err(|e| format!("sf illegal {uci}: {e:?}"))?
                }
                Opponent::KingCraft(other) => {
                    let cfg = level_config(other);
                    choose_level_move(&pos, &cfg, seed.wrapping_add(10_000 + ply as u64))
                        .ok_or("opp no move")?
                        .mv
                }
            }
        };
        pos = pos.make_move(mv);
    }
    Ok(0.5) // max plies adjudicated draw
}

fn run_pairing(
    kc: LevelId,
    opp: Opponent,
    games: u32,
    threads: usize,
    seed: u64,
    sf_path: &str,
    movetime_ms: u64,
) -> Result<(u32, u32, u32), String> {
    let results: Vec<Result<f64, String>> = std::thread::scope(|scope| {
        let mut handles = Vec::new();
        let per = (games as usize).div_ceil(threads.max(1));
        for t in 0..threads.max(1) {
            let start = t * per;
            if start >= games as usize {
                break;
            }
            let end = ((t + 1) * per).min(games as usize);
            handles.push(scope.spawn(move || {
                (start..end)
                    .map(|g| {
                        let opening = OPENINGS[g % OPENINGS.len()];
                        let game_seed = seed.wrapping_add((g as u64).wrapping_mul(1_000_003));
                        play_game(
                            kc,
                            opp,
                            g % 2 == 0,
                            opening,
                            game_seed,
                            sf_path,
                            movetime_ms,
                            200,
                        )
                    })
                    .collect::<Vec<_>>()
            }));
        }
        handles
            .into_iter()
            .flat_map(|h| h.join().unwrap())
            .collect()
    });
    let (mut w, mut d, mut l) = (0u32, 0u32, 0u32);
    for r in results {
        match r? {
            x if x > 0.75 => w += 1,
            x if x < 0.25 => l += 1,
            _ => d += 1,
        }
    }
    Ok((w, d, l))
}

fn implied(score_frac: f64) -> f64 {
    let f = score_frac.clamp(0.01, 0.99);
    -400.0 * ((1.0 / f) - 1.0).log10()
}

/// Wilson 95% interval on score fraction, returned as Elo-diff interval.
fn elo_ci(w: u32, d: u32, l: u32) -> (f64, f64, f64) {
    let n = (w + d + l) as f64;
    let p = (w as f64 + 0.5 * d as f64) / n;
    let z = 1.96f64;
    let denom = 1.0 + z * z / n;
    let center = (p + z * z / (2.0 * n)) / denom;
    let half = z * ((p * (1.0 - p) + z * z / (4.0 * n)) / n).sqrt() / denom;
    (
        implied(p),
        implied((center - half).max(0.001)),
        implied((center + half).min(0.999)),
    )
}

pub fn cmd_elo_anchor(args: &[String]) -> Result<(), String> {
    let mut sf_path = String::new();
    let mut games_sf: u32 = 20;
    let mut games_chain: u32 = 40;
    let mut threads: usize = 4;
    let mut movetime_ms: u64 = 200;
    let mut seed: u64 = 20261227;
    let mut custom_pairs: Vec<(LevelId, u16)> = Vec::new();
    let mut i = 0;
    while i < args.len() {
        let val = |i: &mut usize| -> Result<String, String> {
            *i += 1;
            args.get(*i)
                .cloned()
                .ok_or_else(|| "missing value".to_string())
        };
        match args[i].as_str() {
            "--stockfish" => sf_path = val(&mut i)?,
            "--games" => games_sf = val(&mut i)?.parse().map_err(|_| "bad --games")?,
            "--chain-games" => {
                games_chain = val(&mut i)?.parse().map_err(|_| "bad --chain-games")?
            }
            "--threads" => threads = val(&mut i)?.parse().map_err(|_| "bad --threads")?,
            "--movetime-ms" => {
                movetime_ms = val(&mut i)?.parse().map_err(|_| "bad --movetime-ms")?
            }
            "--seed" => seed = val(&mut i)?.parse().map_err(|_| "bad --seed")?,
            "--pair" => {
                let v = val(&mut i)?;
                let (name, elo) = v.split_once(':').ok_or("--pair needs level:elo")?;
                let lvl = match name {
                    "novice" => LevelId::Novice,
                    "casual" => LevelId::Casual,
                    "club-beginner" => LevelId::ClubBeginner,
                    "club-intermediate" => LevelId::ClubIntermediate,
                    "steady" => LevelId::Steady,
                    "advanced" => LevelId::Advanced,
                    "master" => LevelId::Master,
                    _ => return Err(format!("unknown level {name}")),
                };
                custom_pairs.push((lvl, elo.parse().map_err(|_| "bad pair elo")?));
            }
            flag => return Err(format!("Unknown elo-anchor flag '{flag}'")),
        }
        i += 1;
    }
    if sf_path.is_empty() {
        return Err("--stockfish <PATH> required (local user-installed binary)".into());
    }

    let sf_pairings: Vec<(LevelId, u16)> = if !custom_pairs.is_empty() {
        custom_pairs
    } else {
        vec![
            (LevelId::Master, 2100),
            (LevelId::Advanced, 1850),
            (LevelId::Steady, 1600),
            (LevelId::ClubIntermediate, 1400),
            (LevelId::ClubBeginner, 1320),
        ]
    };
    println!("{{\"event\":\"start\",\"games_sf\":{games_sf},\"games_chain\":{games_chain},\"movetime_ms\":{movetime_ms},\"seed\":{seed}}}");
    for (idx, (kc, elo)) in sf_pairings.iter().enumerate() {
        let cfg = level_config(*kc);
        let (w, d, l) = run_pairing(
            *kc,
            Opponent::Stockfish(*elo),
            games_sf,
            threads,
            seed + idx as u64 * 77_777,
            &sf_path,
            movetime_ms,
        )?;
        let (diff, lo, hi) = elo_ci(w, d, l);
        println!(
            "{{\"kc\":\"{}\",\"label\":{},\"opp\":\"stockfish-{}\",\"w\":{},\"d\":{},\"l\":{},\"implied_elo\":{:.0},\"ci_lo\":{:.0},\"ci_hi\":{:.0}}}",
            cfg.name,
            cfg.estimated_elo,
            elo,
            w,
            d,
            l,
            *elo as f64 + diff,
            *elo as f64 + lo,
            *elo as f64 + hi
        );
    }
    if games_chain == 0 {
        println!("{{\"event\":\"done\"}}");
        return Ok(());
    }
    // Chain below Stockfish floor: adjacent tiers, stronger is "kc" side.
    let chain: [(LevelId, LevelId); 3] = [
        (LevelId::ClubIntermediate, LevelId::ClubBeginner),
        (LevelId::ClubBeginner, LevelId::Casual),
        (LevelId::Casual, LevelId::Novice),
    ];
    for (idx, (strong, weak)) in chain.iter().enumerate() {
        let (w, d, l) = run_pairing(
            *strong,
            Opponent::KingCraft(*weak),
            games_chain,
            threads,
            seed + 500_000 + idx as u64 * 77_777,
            &sf_path,
            movetime_ms,
        )?;
        let (diff, lo, hi) = elo_ci(w, d, l);
        println!(
            "{{\"kc\":\"{}\",\"opp\":\"kc-{}\",\"w\":{},\"d\":{},\"l\":{},\"diff\":{:.0},\"ci_lo\":{:.0},\"ci_hi\":{:.0}}}",
            level_config(*strong).name,
            level_config(*weak).name,
            w,
            d,
            l,
            diff,
            lo,
            hi
        );
    }
    println!("{{\"event\":\"done\"}}");
    Ok(())
}
