//! Stages the search words of every identity of a database file in `search_documents_rust`
//! (`scripts/verify-search-index.cjs` compares them with the TypeScript ones).
fn main() {
    let path = std::env::args().nth(1).expect("usage: search_documents <database>");
    let started = std::time::Instant::now();
    let count = nexus_core::search_documents_file(&path).expect("staged");
    println!("{count} identities in {} ms", started.elapsed().as_millis());
}
