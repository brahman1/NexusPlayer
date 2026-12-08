//! Normalizes batches written by `scripts/verify-core-xtream.cjs`: the first line of the input holds the
//! rules (`aggregationRules` as JSON), each following line a batch of records. Each output line is the
//! contents the core gives for that batch, or `ERROR <message>`.
//! Usage: cargo run --release --example normalize_batches -- <input.jsonl> <output.jsonl>

use std::io::{BufRead, BufReader, BufWriter, Write};
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 3 {
        eprintln!("usage: normalize_batches <input.jsonl> <output.jsonl>");
        std::process::exit(2);
    }
    let input = BufReader::new(std::fs::File::open(&args[1]).expect("input"));
    let mut lines = input.lines();
    let config = lines.next().expect("rules line").expect("rules");
    let mut out = BufWriter::new(std::fs::File::create(&args[2]).expect("output"));
    let started = Instant::now();
    let mut batches = 0;
    for line in lines {
        let records = line.expect("batch");
        match nexus_core::normalize_batch(records, config.clone()) {
            Ok(json) => writeln!(out, "{json}").expect("write"),
            Err(error) => writeln!(out, "ERROR {error}").expect("write"),
        }
        batches += 1;
    }
    out.flush().expect("flush");
    eprintln!("normalize: {batches} batches in {} ms", started.elapsed().as_millis());
}
