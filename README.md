# Time Billing

Time tracking and invoicing for hourly consulting work. Register shifts in a calendar, get pay with inconvenient-hours (OB) supplements and bonuses, then produce a monthly invoice basis, a printable invoice, history and statistics.

The user interface is in Swedish.

## Why it was built

The original project description calls it a "standalone Windows desktop app for consultant time tracking and invoicing", with all data stored locally in SQLite: "no server, no cloud, no account required". The code records no further motivation.

## Architecture

```mermaid
flowchart LR
    UI[src/app.js] -->|Tauri commands| R[Rust backend]
    R --> L[(Local SQLite)]
    S[src/shared.js: templating and import validation] --> UI
```

The frontend is in `src/` and the Rust backend in `src-tauri/`.

## Three design choices

1. **Plain JavaScript, no framework.** There is no frontend build step. Safe HTML templating and import validation live in one file, `src/shared.js`.
2. **JSON documents keyed by day and month.** SQLite stores a key plus a JSON blob, so new shift fields need no database migration (the import schema must list them).
3. **Local first.** Data stays in a local database with JSON export and import. No account or server is needed.

## Notable logic

- A shift crossing midnight is matched against the supplement windows of the previous, same and next day. Every minute is counted once, even where windows overlap.
- Breaks are deducted from time without supplement first.

## How to run it

Requires Node.js, Rust, and on Windows the C++ build tools and WebView2.

```bash
npm install
npm run tauri dev      # or: npm run tauri build
```

`npm run tauri build` puts the installers in `src-tauri/target/release/bundle/` (`nsis` and `msi`). The first build may download NSIS and WiX.

`npm test` runs the pay calculation tests (`test/calc.test.js`, Node.js only).

All rates, supplements and bonus amounts start at zero (the employer fee factor starts at 1). Set them under *Inställningar*; invoice details are entered on the invoice page.

## Security

Inserted values are never parsed as HTML, and imports are validated against a schema (unknown fields are rejected, 5 MB limit) before anything is written. The app runs under a strict Content Security Policy.

Built with Claude Code under my direction.
