//! Native memory of the core, for the app's `perf` marks: what Rust holds, what SQLite holds, and the open
//! connections. A leak or an unbounded cache shows there, apart from the JavaScript heap.

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

static RUST_BYTES: AtomicUsize = AtomicUsize::new(0);

/// The system allocator, counting the bytes the core holds.
struct Counting;

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let pointer = System.alloc(layout);
        if !pointer.is_null() {
            RUST_BYTES.fetch_add(layout.size(), Ordering::Relaxed);
        }
        pointer
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        let pointer = System.alloc_zeroed(layout);
        if !pointer.is_null() {
            RUST_BYTES.fetch_add(layout.size(), Ordering::Relaxed);
        }
        pointer
    }

    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        System.dealloc(pointer, layout);
        RUST_BYTES.fetch_sub(layout.size(), Ordering::Relaxed);
    }

    unsafe fn realloc(&self, pointer: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        let moved = System.realloc(pointer, layout, size);
        if !moved.is_null() {
            RUST_BYTES.fetch_add(size, Ordering::Relaxed);
            RUST_BYTES.fetch_sub(layout.size(), Ordering::Relaxed);
        }
        moved
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

#[derive(Debug, uniffi::Record)]
pub struct NativeMemory {
    /// Held by the core's Rust code (buffers, query results being built), in KB.
    pub rust_kb: u32,
    /// Held by SQLite (page caches, prepared statements), in KB, and its highest value since the start.
    pub sqlite_kb: u32,
    pub sqlite_peak_kb: u32,
    /// Database connections open, each with its thread.
    pub connections: u32,
}

fn kb(bytes: i64) -> u32 {
    u32::try_from(bytes.max(0) / 1024).unwrap_or(u32::MAX)
}

#[uniffi::export]
pub fn native_memory() -> NativeMemory {
    #[cfg(feature = "database")]
    let (sqlite, peak, connections) = crate::database::memory();
    #[cfg(not(feature = "database"))]
    let (sqlite, peak, connections) = (0, 0, 0);
    NativeMemory { rust_kb: kb(RUST_BYTES.load(Ordering::Relaxed) as i64), sqlite_kb: kb(sqlite), sqlite_peak_kb: kb(peak), connections }
}

#[cfg(test)]
mod tests {
    #[test]
    fn counts_what_rust_holds() {
        let before = super::native_memory().rust_kb;
        let held = vec![0u8; 8 * 1024 * 1024];
        let during = super::native_memory().rust_kb;
        drop(held);
        // Other tests run at the same time: allow for their allocations.
        assert!(during >= before + 8 * 1024 - 512, "{before} -> {during}");
    }
}
