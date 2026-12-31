# Agent factory

See also: [architecture](docs/architecture.md), [generating applications](docs/generating-apps.md).

Label an issue `agent:go`. An agent works on it and opens a draft pull request. You review and merge.

## How a run works

`.github/workflows/factory.yml` has three jobs:

1. **pick**: takes the oldest `agent:go` issue that is ready. It skips issues whose `Depends on: #1, #2` line names an open issue, issues labelled `human`, and issues not written and labelled by someone with write access. It takes nothing while 3 agent PRs are open.
2. **agent**: runs [OpenCode](https://opencode.ai) on the issue, starting from the base branch. This job can only read the repository.
3. **publish**: checks the result, refuses changes to protected paths, pushes a branch, opens the draft PR and starts CI. It never runs the agent's code.

One run happens at a time. When it ends, it starts the next issue in the queue.

## Setup

1. Create an [OpenRouter](https://openrouter.ai) account with **prepaid credits and automatic top-up turned off**. Create a key with a **credit limit that resets monthly**, and save it as the repository secret `OPENROUTER_API_KEY`.
2. In Settings > Actions > General, tick "Allow GitHub Actions to create and approve pull requests".
3. These files must be on the default branch, because GitHub reads issue workflows from there, and on the base branch, so that CI runs on agent PRs.

## Spending limits

From the outside in. Each one works even if the next one fails:

1. **Prepaid credits, no automatic top-up.** You cannot lose more than you loaded.
2. **The key's monthly limit**, enforced by OpenRouter.
3. **The monthly budget**, 80 dollars by default. Before each run, `budget.mjs` asks OpenRouter what the key has spent this month. It refuses to start if the budget is used up, if the key has no limit, or if OpenRouter does not answer.
4. **The limits per run**: 3 dollars, 120 steps or 40 minutes, whichever comes first. The last run of the month only gets what is left. A run can pass its limit by the cost of one step, because the cost is known after each step. A model whose cost is unknown is stopped after 5 steps.
5. **You**: nothing starts without your label, one run at a time, no automatic retry, and no new run while 3 agent PRs wait for you.

Change these under Settings > Secrets and variables > Actions > Variables, without a commit:

- `FACTORY_PAUSED`: `true` stops new runs. To stop the current one, cancel it in the Actions tab.
- `FACTORY_MONTHLY_BUDGET_USD`: the monthly budget.
- `FACTORY_MAX_COST_USD`: the limit per run.

After a refusal the issues stay queued. Start the "Factory" workflow by hand to resume.

## Choosing models

- **By default**: the label `tier:cheap`, `tier:standard` or `tier:strong` selects the model from `config.json`.
- **For a whole tier**: set the variable `FACTORY_MODEL_CHEAP`, `FACTORY_MODEL_STANDARD` or `FACTORY_MODEL_STRONG`.
- **For one run**: Actions > Factory > Run workflow, and enter an issue and a model such as `openrouter/z-ai/glm-5.4`. Use this to compare models on the same issue.

Only OpenRouter models are accepted, because the limits above depend on it. `FACTORY_BASE_BRANCH` replaces the base branch, `beta`.

A run that stops before it finishes, at any limit, opens no PR: the issue gets `agent:failed` and a comment with what the agent found. Add what is useful to the issue, choose a stronger tier if needed, and label it `agent:go` again.

Each PR and issue comment gives the model, the steps and the cost OpenCode reports. Compare models on cost per merged PR, not on price per token.

## Risks to know

- The agent can run commands and has internet access through them, and the OpenRouter key is in its environment. A malicious instruction could leak the key, so keep its credit limit low and read an issue before you label it.
- The code is sent to OpenRouter and to the provider that runs the model.

## Tests

`node --test ".github/factory/test/*.test.mjs"`. The tests of the full chain use a fake model and need `opencode` installed; they are skipped without it.
