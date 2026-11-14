# Agent rules

Rules for coding agents working in this repo.

- Only add or modify files under `apps/<slug>/` for the assigned demo (plus updating the Demos table in README.md and `tracking/seen-bookmarks.json` when told to). Never touch other apps.
- Never create a new repository.
- Plan first with `skills/project-planning/SKILL.md`; write `apps/<slug>/PLAN.md` before coding.
- Bun is the runtime and package manager. Every app has its own `bunfig.toml`, created before any install:

  ```toml
  [install]
  minimumReleaseAge = 259200
  ```

  Start from an official `bunx create-*` scaffold. UI defaults to the shadcn/ui minimalist preset.
- Each app must run with `bun install && bun run dev` from its folder and include a short README.md.
- Open exactly one PR per demo. The PR MUST attach at least one screenshot AND at least one video (screen recording) of the running app as validation artifacts. Not optional.
