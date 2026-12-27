// Exact tablebase verification now lives in Rust: longest mates
// (KBNvK 33 moves / DTM 66, KBBvK 19 / DTM 38), mate-in-1, mated,
// same-colour bishops draw, black-strong normalization, plus KQ/KR/KP.
// Run: npx tsx scripts/check-tablebase.ts
import { execSync } from 'node:child_process';

execSync('cargo test -j4 -p chess-engine tablebase', { stdio: 'inherit' });
console.log('All tablebase checks passed (Rust)');
