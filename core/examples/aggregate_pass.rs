//! Runs the core's classification pass on a database file, as `rebuildBatches` would: used by
//! `scripts/verify-core-xtream.cjs` to compare its rows with those of the TypeScript pass.
//! Usage: cargo run --release --example aggregate_pass -- <database> <options.json>

use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 3 {
        eprintln!("usage: aggregate_pass <database> <options.json>");
        std::process::exit(2);
    }
    let options = std::fs::read_to_string(&args[2]).expect("options");
    let started = Instant::now();
    match nexus_core::aggregate_database_file(&args[1], &options) {
        Ok(totals) => println!("{totals} in {} ms", started.elapsed().as_millis()),
        Err(error) => {
            eprintln!("ERROR {error}");
            std::process::exit(1);
        }
    }
}
