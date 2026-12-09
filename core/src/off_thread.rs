//! Work handed to a thread of the core and awaited by the app (Android, iOS, Apple TV): the reading of large
//! lists and guides no longer runs on the app's JavaScript thread, which draws the screens.

/// Runs `work` on a new thread named `name`; `None` when the thread could not start or stopped early.
pub(crate) async fn run<T: Send + 'static>(name: &str, work: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (reply, result) = futures_channel::oneshot::channel();
    std::thread::Builder::new()
        .name(name.into())
        .spawn(move || {
            let _ = reply.send(work());
        })
        .ok()?;
    result.await.ok()
}
