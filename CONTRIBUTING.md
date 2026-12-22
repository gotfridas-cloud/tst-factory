# Contributing

This repository holds the Payments Sandbox API: a Node.js 20 service with in-memory storage only (no database, no authentication).

## Workflow

Work is tracked in tickets with IDs such as `PAY-2`.

1. **One branch per ticket.** Name it `feature/<ticket-id>-short-title`, for example `feature/PAY-2-create-payment`.
2. **Commit messages start with the ticket ID**, for example `PAY-2: validate currency`.
3. **One pull request per ticket.** Use the pull request template and link the ticket in the description.
4. **No direct pushes to `main`.** `main` is protected: changes land only through pull requests, and the CI checks must pass.
5. **Review before merge.** Every pull request is reviewed and explicitly approved before it is merged.
6. **Bugs and follow-ups go into GitHub issues.** Link every issue you open from the pull request that found it.
7. **Don't invent requirements.** If a ticket is ambiguous, ask clarifying questions before you implement it, and record the answers in the pull request.

## Definition of Done

A ticket is Done only when all of the following are true:

- [ ] The pull request is merged into `main` after review and approval.
- [ ] CI (lint and tests) is green on the pull request.
- [ ] Tests cover the ticket's acceptance criteria.
- [ ] `README.md` and/or `openapi.yaml` describe any changed behavior.
- [ ] `CHANGELOG.md` has an entry under `[Unreleased]` that starts with the ticket ID.
- [ ] `docs/agent-log.md` has a row for the ticket: ticket ID, agent, date, result, and issues found.
- [ ] Any bugs or follow-ups found are opened as GitHub issues and linked from the pull request.

## Changelog

`CHANGELOG.md` follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Add entries under `[Unreleased]` in the right section (`Added`, `Changed`, `Fixed`, and so on).

## Agent log

`docs/agent-log.md` records who worked on each ticket (a person or an AI agent), when, the result, and the issues found. Add one row per ticket in the same pull request as the work.
