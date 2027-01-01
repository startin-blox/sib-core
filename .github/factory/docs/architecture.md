# Factory architecture

How an issue becomes a pull request, and why it is built this way. For setup and daily use, see the [README](../README.md).

```mermaid
flowchart TD
    you([You]) -- "label agent:go" --> queue[(Issues)]
    queue --> budget{"budget.mjs<br/>may we spend?"}
    budget -- "no: paused or used up" --> stop([Nothing starts])
    budget -- yes --> pick["pick.mjs<br/>next ready issue + model"]
    pick --> agent["run-agent.sh<br/>OpenCode, stopped by guard.mjs"]
    agent <-- "prompts and code" --> llm[OpenRouter]
    agent -- "git bundle + summary" --> check{"check-work.sh<br/>safe changes?"}
    check -- no --> failed([Issue: agent:failed])
    check -- yes --> pr["publish.sh<br/>draft PR"]
    pr --> ci["ci.yml<br/>lint, types, build, Cypress"]
    ci --> review([You review and merge])
```

## Who may do what

| Job | GitHub rights | OpenRouter key | Runs code written by the agent |
|---|---|---|---|
| pick | edit issues | yes, to read the spending | no |
| agent | read only | yes | yes |
| publish | push, open PRs, start workflows | no | no |
| CI | read only | no | yes |

No job both runs the agent's code and can write to GitHub. The agent hands over a git bundle, which the publish job checks before pushing.

## The local worker

`local/worker.sh` replaces `factory.yml` for `tier:local` issues, on a computer with a GPU. It calls the same `pick.mjs`, `run-agent.sh`, `check-work.sh` and `publish.sh`, so the rules and the resulting PRs are the same.

| Step | Where | Internet | GitHub login |
|---|---|---|---|
| Choose the issue, publish | your computer | yes | yes |
| Install dependencies | container | yes | no |
| Agent | container | only the model, and the CDNs in `allowed-hosts.json` | no |

It asks GitHub for work, so GitHub never connects to the computer.

## State

There is no database and no server. The state is in GitHub:

- **Queue and progress**: the labels `agent:go`, `agent:working`, `agent:review` and `agent:failed`.
- **Order**: the `Depends on:` line of each issue, then the issue number.
- **Spending**: OpenRouter's own count for the key.
- **Settings**: `config.json`, replaced by repository variables where they exist.

A pending run that GitHub drops loses nothing: the label is still there, and the next run picks it up.

## Files

| File | Role |
|---|---|
| `workflows/factory.yml` | The three jobs |
| `workflows/ci.yml` | Checks for every PR, with Cypress split in four |
| `workflows/security.yml` | Dependencies, code and workflows: refuses the problems a change adds |
| `budget.mjs` | Monthly budget, pause switch, limit for this run |
| `pick.mjs` | Chooses the issue and the model |
| `AGENT.md` | The agent's instructions |
| `opencode.json` | The agent's permissions |
| `run-agent.sh`, `guard.mjs` | Run the agent, and stop it at the limits |
| `check-work.sh`, `publish.sh` | Check the work, open the PR |
| `test.mjs` | Runs the specs, for the agent and for CI |

## Decisions

- **OpenCode with OpenRouter**, instead of one vendor's action: any model can be used, and one key carries the spending limit.
- **Draft PRs, never merges.** The review is the main quality check, so at most 3 PRs may wait for one.
- **A git bundle, not a patch**, so that merge commits survive.
- **Protected paths.** An agent cannot change its own rules, limits or CI.
- **A hard guard.** OpenCode's `steps` setting only asks the model to stop. In a test, a model that ignored it ran 341 steps.

## Known limits

- A malicious instruction could leak the OpenRouter key, because the agent has internet access through its shell. The key's credit limit bounds the damage.
- `git push` and similar commands are blocked by pattern, which can be avoided. The real protection is that the agent job has no write access.
- GitHub Actions is free for public repositories on standard runners. A private repository uses up included minutes.
- If the base branch moves during a run, the work is refused and the issue must be labelled again.
