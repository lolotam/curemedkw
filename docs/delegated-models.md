# Model selection for delegated work

Waleed set this preference on 2026-12-20. It applies across projects until he changes it. For CureMed, it supersedes the older default implementer and fallback order in [AGENTS.md](../AGENTS.md) and [CLAUDE.md](../CLAUDE.md). All other tier, review, CI, approval and deployment requirements remain in force.

## OpenCode

Use **GLM-5.3-Flash** with **high** effort by default. In T3 Code, set these fields on the delegated task.

| Field | Value |
| --- | --- |
| `target.providerInstanceId` | `opencode` |
| `target.model` | `zai-coding-plan/glm-5.3-flash` |
| `target.options.variant` | `high` |

The same model is available as `opencode-go/glm-5.3-flash`. Keep `target.options.variant` set to `high` on that route too.

## MiniMax

If using a MiniMax provider, explicitly select **DeepSeek-Flash** (`minimax/DeepSeek-Flash`). **Never launch MiniMax M4**, including through a provider default or an automatic fallback.
