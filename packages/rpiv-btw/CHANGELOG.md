# Changelog

All notable changes to `@juicesharp/rpiv-btw` are documented here.

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning: [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- `/btw` now sends a session id (`btw-<pi session id>`). OpenCode / OpenCode Go no longer reject every call with `MissingSessionID`, and OpenAI-family providers can route the side call to its own prompt cache. The id is separate from the main agent's, so `/btw` never shares its cache key or Codex websocket, and its provider resources are released on session shutdown.

## [2.16.0] - 2026-11-26

## [2.15.0] - 2026-10-24

## [2.14.2] - 2026-10-23

## [2.14.1] - 2026-10-23

## [2.14.0] - 2026-10-23

## [2.13.10] - 2026-10-23

## [2.13.9] - 2026-10-17

### Changed

- Faster extension startup: relative imports now name the published `.ts` files instead of nonexistent `.js` targets, so Pi's loader (jiti) no longer runs fallback resolution for each of them on every launch. Runtime behavior is unchanged. Thanks @ry4nyu for #306, and @szastupov for #304.

## [2.13.8] - 2026-10-12

## [2.13.7] - 2026-10-12

### Fixed
- `/btw` no longer inherits the main agent's tools. On Pi 1.x the cloned context declares them in its system messages, and providers sent them even with `tools: []`, so a side question could end on a tool call with no answer. The declarations are now stripped; the system prompt text is kept (#295).

## [2.13.6] - 2026-10-12

## [2.13.5] - 2026-10-12

### Fixed

- **`/btw` no longer sends the whole uncompacted conversation after a compaction.** It turned every message on the session branch into context, including the ones a compaction had summarized, but budgeted against the provider's token count for the main agent's compacted context. The budget check passed and then the full history went out, so long or compacted sessions could exceed the model's window and the provider rejected the call. `/btw` still reads only the branch, but now converts it with Pi's own context builder, so it sends the same context as the main model: the compaction summary plus kept and newer messages, with context edits applied on Pi 1.0+. ([#274](https://github.com/juicesharp/rpiv-mono/issues/274))
- **Context truncation handles system messages on Pi 1.1.** Pi 1.1 added a `system` message role, and `convertToLlm` passes it through to `/btw`'s context. When the largest text block was a system message with string content, truncation split the string into characters, removed nothing and stopped while the request was still over budget. System messages now get their own truncation branch, for both string and text-part content.

## [2.13.4] - 2026-10-11

## [2.13.3] - 2026-10-11

## [2.13.2] - 2026-10-11

## [2.13.1] - 2026-10-11

## [2.13.0] - 2026-10-11

## [2.12.0] - 2026-09-30

## [2.11.0] - 2026-09-21

## [2.10.1] - 2026-09-13

## [2.10.0] - 2026-09-12

## [2.9.0] - 2026-09-01

## [2.8.0] - 2026-08-29

## [2.7.1] - 2026-08-24

## [2.7.0] - 2026-08-21

## [2.6.4] - 2026-08-20

## [2.6.3] - 2026-08-20

## [2.6.2] - 2026-08-18

## [2.6.1] - 2026-08-17

### Added

- Package card cover on pi.dev: `package.json` now declares `pi.image` pointing at the package's `docs/cover.png`.

### Fixed

- `/btw` now prefers Pi's auth-aware runtime completion facade when the host exposes one, so OAuth-backed models (e.g. `kimi-coding`) no longer fail with "has no API key available" and credential-derived endpoints (e.g. GitHub Copilot's OAuth `baseUrl`) are preserved. Legacy hosts without the facade keep the explicit key/headers path. ([#166](https://github.com/juicesharp/rpiv-mono/issues/166))

## [2.6.0] - 2026-08-15

## [2.5.2] - 2026-08-14

## [2.5.1] - 2026-08-14

## [2.5.0] - 2026-08-13

## [2.4.0] - 2026-08-03

## [2.3.1] - 2026-07-31

## [2.3.0] - 2026-07-31

## [2.2.0] - 2026-07-29

### Added
- Context budgeting for `/btw` side calls: when the full request exceeds `contextWindow − maxTokens − BTW_CONTEXT_RESERVE`, the `/btw` history is capped to a token budget (`BTW_HISTORY_TOKEN_BUDGET`) and the conversation branch is trimmed/stubbed to fit; a fitting request is sent byte-identical to the previous behavior (full history, reference-identical branch). Branch accounting anchors on the last provider-reported usage plus estimates for unmetered turns after it. A single overflow retry halves the branch budget, and a trim notice is shown in the overlay when the context was trimmed.

## [2.1.0] - 2026-07-23

### Changed
- README rewritten to follow the documentation standard shared across all packages.
- npm tarball now includes the versioned `docs/` reference and no longer ships cover or screenshot art.

## [2.0.0] - 2026-07-21

### Fixed
- Side-call completions now work on both older and newer Pi hosts (0.80+), and genuine initialization failures surface clearly instead of being masked by the compatibility fallback.

## [1.20.0] - 2026-06-15

## [1.19.1] - 2026-06-10

## [1.19.0] - 2026-06-09

## [1.18.2] - 2026-06-04

## [1.18.1] - 2026-06-04

## [1.18.0] - 2026-06-04

### Fixed
- Stale extension context after auto-compaction no longer causes spurious warnings during snapshot replay.

## [1.17.1] - 2026-06-01

## [1.17.0] - 2026-06-01

## [1.16.1] - 2026-05-30

## [1.16.0] - 2026-05-30

## [1.15.0] - 2026-05-28

## [1.14.7] - 2026-05-28

## [1.14.6] - 2026-05-28

## [1.14.5] - 2026-05-28

## [1.14.4] - 2026-05-28

## [1.14.3] - 2026-05-28

## [1.14.2] - 2026-05-28

## [1.14.1] - 2026-05-28

## [1.14.0] - 2026-05-28

## [1.13.0] - 2026-05-25

## [1.12.0] - 2026-05-21

## [1.11.0] - 2026-05-20

### Changed
- Relocate npm + MIT badges from the cover area to the License section in README.

## [1.10.2] - 2026-05-20

### Changed
- Refresh npm cover (`docs/cover.{svg,png}`) to share the unified card layout used across the `@juicesharp/rpiv-*` family.

## [1.10.1] - 2026-05-19

## [1.10.0] - 2026-05-19

## [1.9.2] - 2026-05-19

## [1.9.1] - 2026-05-19

## [1.9.0] - 2026-05-18

## [1.8.3] - 2026-05-18

## [1.8.2] - 2026-05-17

## [1.8.1] - 2026-05-17

## [1.8.0] - 2026-05-16

## [1.7.0] - 2026-05-15

## [1.6.1] - 2026-05-14

## [1.6.0] - 2026-05-14

## [1.5.2] - 2026-05-13

## [1.5.1] - 2026-05-13

## [1.5.0] - 2026-05-12

## [1.4.2] - 2026-05-11

## [1.4.1] - 2026-05-11

## [1.4.0] - 2026-05-10

## [1.3.1] - 2026-05-10

## [1.3.0] - 2026-05-08

## [1.2.1] - 2026-05-07

## [1.2.0] - 2026-05-07

## [1.1.5] - 2026-05-05

## [1.1.4] - 2026-05-03

## [1.1.3] - 2026-05-03

## [1.1.2] - 2026-05-03

## [1.1.1] - 2026-05-03

## [1.1.0] - 2026-05-03

## [1.0.19] - 2026-05-03

## [1.0.18] - 2026-05-02

## [1.0.17] - 2026-05-02

## [1.0.16] - 2026-05-02

## [1.0.15] - 2026-05-02

## [1.0.14] - 2026-05-01

### Changed
- Cover redesigned as a macOS-style terminal-window screenshot demonstrating the extension's hero feature.

## [1.0.13] - 2026-05-01

### Added
- `docs/vertical-cover.{svg,png}` — portrait-orientation hero artwork (1280×800 canvas; PNG downscaled to 320×711).

### Changed
- Cover canvas extended from 1280×640 to 1280×800 with refreshed crop marks/footer.
- README hero swapped from `docs/cover.png` to `docs/vertical-cover.png`, rendered at `width="160"`. The `<a>` wrapper around the `<picture>` was removed so the image is no longer a clickable link to the package directory.

## [1.0.12] - 2026-05-01

### Added
- `docs/cover.png` — package hero (rasterized from `docs/cover.svg` via `rsvg-convert`, 1280×640).

### Changed
- README hero: open with a `<picture>`-wrapped `cover.png` above the shield badges so pi.dev's package-card image extractor picks the friendly artwork instead of the npm version shield. Existing `docs/overlay.jpg` screenshot retained below the description.

## [1.0.11] - 2026-04-30

## [1.0.10] - 2026-04-30

## [1.0.9] - 2026-04-30

## [1.0.8] - 2026-04-29

## [1.0.7] - 2026-04-29

## [1.0.6] - 2026-04-29

## [1.0.5] - 2026-04-29

## [1.0.4] - 2026-04-28

## [1.0.3] - 2026-04-28

## [1.0.2] - 2026-04-28

## [1.0.1] - 2026-04-28

## [1.0.0] - 2026-04-28

## [0.13.0] - 2026-04-28

## [0.12.7] - 2026-04-26

## [0.12.6] - 2026-04-26

## [0.12.5] - 2026-04-24

## [0.12.4] - 2026-04-24

## [0.12.3] - 2026-04-24

## [0.12.2] - 2026-04-24

## [0.12.1] - 2026-04-24

## [0.12.0] - 2026-04-24

## [0.11.7] - 2026-04-23

## [0.11.6] - 2026-04-22

## [0.11.5] - 2026-04-22

## [0.11.4] - 2026-04-21

## [0.11.3] - 2026-04-21

## [0.11.2] - 2026-04-21

## [0.11.1] - 2026-04-20

## [0.11.0] - 2026-04-20

## [0.10.0] - 2026-04-20

## [0.9.1] - 2026-04-20

## [0.9.0] - 2026-04-19

## [0.8.3] - 2026-04-19

## [0.8.2] - 2026-04-19

## [0.8.1] - 2026-04-19

## [0.8.0] - 2026-04-19

## [0.7.0] - 2026-04-18

## [0.6.1] - 2026-04-18

## [0.6.0] — 2026-04-18

### Changed
- Consolidated into the `juicesharp/rpiv-mono` monorepo. Version aligned to the rpiv-pi family lockstep starting point. No runtime behavior change from `0.1.1`.
