# Development workflow

- Create a dedicated feature branch before starting each new feature; do not
  implement new features directly on `main`.
- Commit incremental, coherent changes as work progresses, rather than leaving
  the entire feature uncommitted until the end.
- Respect the configured commit signing. If signing fails, ask the user to
  unlock their key rather than disabling signing.
- Do not push changes unless the user requests it.
- Leave unrelated user changes out of commits.
