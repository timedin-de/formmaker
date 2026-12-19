# Contributing to FormMaker

Thank you for helping to improve FormMaker. This guide explains how to get a change merged.

## Before you start

- For a bug, check the [issues](https://github.com/timedin-de/formmaker/issues) first and
  open one if it is not reported yet, with steps to reproduce it.
- For a new feature or a larger change, open an issue to discuss it before you write code,
  so your work fits the direction of the project.
- FormMaker is in beta. The form schema and the API can still change between versions.

## Contributor License Agreement

Before your first pull request can be merged, you need to agree to the
[Contributor License Agreement](CLA.md). You keep the copyright in your code. The CLA lets
the maintainer distribute your contributions as part of FormMaker under its license and
under other license terms in the future.

To sign, post this comment on your pull request:

> I have read the FormMaker CLA (version 1.0) and I agree to its terms.

You only need to sign once.

## Development setup

You need Node 24 (≥ 24.22.1) or Node ≥ 26.12.1; Node 25 is not supported. See
[Getting started](README.md#getting-started) for the commands to install and run FormMaker
locally. Before your first E2E run, install the Playwright browsers with
`npm run e2e:install`.

The code layout, the architecture and the coding rules are described in
[AGENTS.md](AGENTS.md). Please read it before you change code. The most important rules:

- Shared form logic (conditions, expressions, validation) belongs in `src/shared`, with
  specs next to it.
- Every UI text goes through `i18n.t(...)` with keys in both `en.ts` and `de.ts`.
- API input is validated with the zod schemas in `src/shared/schemas`.
- Database schema changes go through TypeORM migrations only.
- Strict TypeScript: no `any`, no leftover `console.log`.

## Making a change

1. Create a branch from `main`, for example `fix/issue-123-short-description`.
2. Keep each commit focused: the code, tests and docs of one fix or feature belong in
   one commit.
3. Write commit messages in the [Conventional Commits](https://www.conventionalcommits.org/)
   style, for example `fix(runner): keep answers when going back a page`. Mark breaking
   changes with `!`, for example `refactor(model)!: …`.
4. Add or update tests for what you change: unit specs for logic, and a Playwright test in
   `e2e/` for new UI flows. A new page, dialog or UI state also needs a case in
   `e2e/a11y.spec.ts`.
5. Run `npm run format`, then `npm run check` (lint, formatting, translations, type checks,
   unit tests and build). For UI changes, run the relevant E2E specs too.

## AI-assisted contributions

You are welcome to use AI coding assistants; FormMaker itself is built with them. The same
standards apply as for code you type yourself:

- **You are responsible for it.** Review everything the tool produces, understand it and be
  able to explain it in review. Code that was never run will not be accepted.
- **Test it.** AI-written code needs the same tests and `npm run check` as any other change.
- **Mark it.** Add an `Assisted-by` trailer to every commit with AI-assisted content, naming
  the tool and the model, for example:

  ```
  Assisted-by: Claude Code:claude-opus-5-5
  ```

  Don't list an AI tool as `Co-authored-by`.

- **Mention it** in the pull request description.
- **No incompatible code.** Make sure the output does not copy code from sources whose
  license is incompatible with the AGPL.

## Pull requests

- Describe what the change does and why, and link the issue (for example `Closes #123`).
- Include screenshots for visible UI changes.
- To address review feedback, push fixup commits (`git commit --fixup=<sha>`) so the
  changes are easy to review.

## License

FormMaker is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE).
By contributing, you agree that your contributions are licensed under that license and
under the terms of the [CLA](CLA.md).
