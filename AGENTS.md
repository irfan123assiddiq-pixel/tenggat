# AGENTS.md

## Project Overview

Tenggat is a lightweight, offline-first desktop deadline
tracker and personal productivity application.

## Technology Stack

- Tauri v2
- React
- TypeScript
- Rust
- Vite
- SQLite
- Tailwind CSS
- npm

## General Rules

- Follow the existing project architecture.
- Keep changes focused on the requested task.
- Avoid unrelated refactoring.
- Do not introduce unnecessary dependencies.
- Do not modify unrelated files.
- Never commit secrets or credentials.
- Do not use paid external services.
- Do not create commits or push unless explicitly requested.

## Frontend

- Use functional React components.
- Use TypeScript strict mode.
- Avoid the use of any.
- Prefer reusable and modular components.
- Keep business logic separate from presentation.
- Use accessible HTML and keyboard navigation.
- Support responsive desktop layouts.

## Backend

- Use idiomatic Rust.
- Handle errors explicitly.
- Avoid unwrap and expect in production logic.
- Use SQLite for persistent storage.
- Use parameterized database queries.
- Keep reminder scheduling independent of the frontend.
- Never block the main UI thread.

## Performance

- Minimize idle CPU and memory usage.
- Avoid unnecessary polling.
- Avoid unnecessary React re-renders.
- Clean up event listeners and timers.
- Prefer event-driven architecture.
- Use transform and opacity for animations.
- Avoid expensive visual effects.
- Prevent memory leaks.

## Security

- Preserve Tauri security boundaries.
- Follow least-privilege permissions.
- Validate all IPC inputs.
- Never expose sensitive credentials.
- Avoid unnecessary filesystem permissions.

## Testing

Run relevant checks after implementing changes.

- npm run build
- cargo check --manifest-path src-tauri/Cargo.toml
- cargo test --manifest-path src-tauri/Cargo.toml

Report any failed checks honestly.

## Communication

- Keep responses concise.
- Summarize modified files.
- Explain important decisions briefly.
- Do not reproduce entire unchanged files.
- Report remaining issues and manual testing steps.