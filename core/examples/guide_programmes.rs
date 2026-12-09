//! Reads an XMLTV guide file (plain or gzip) in pieces of `piece` bytes and writes the programmes kept as
//! JSON lines `[channel, title, description, startsAt, endsAt]` (`scripts/verify-guide.cjs` compares
//! them with the TypeScript reader's). Usage: guide_programmes <guide> <channels.json> <from> <to> <piece> <out>
use std::io::{Read, Write};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let [_, guide, channels, from, to, piece, out] = args.as_slice() else { panic!("usage: guide_programmes <guide> <channels.json> <from> <to> <piece> <out>") };
    let channels: Vec<String> = serde_json::from_str(&std::fs::read_to_string(channels).expect("channels")).expect("a JSON list");
    let reader = nexus_core::XmltvReader::new(channels, from.clone(), to.clone());
    let mut file = std::fs::File::open(guide).expect("guide");
    let mut buffer = vec![0u8; piece.parse().expect("piece size")];
    let started = std::time::Instant::now();
    loop {
        let read = file.read(&mut buffer).expect("read");
        if read == 0 {
            break;
        }
        reader.push(buffer[..read].to_vec()).expect("guide bytes");
    }
    reader.finish().expect("finished");
    let elapsed = started.elapsed().as_millis();
    let mut out = std::io::BufWriter::new(std::fs::File::create(out).expect("output"));
    let rows = reader.take_rows();
    for row in &rows {
        writeln!(out, "{}", serde_json::to_string(&row).expect("json")).expect("write");
    }
    println!("{} programmes, {} titles in {elapsed} ms", rows.len(), reader.title_count().expect("titles"));
}
