# API Contract Reviewer skills

The four skills of the **API Contract Reviewer** agent (M2,
[spec](../../../specs/M2-conventions.md)); its prompt is
[`docs/agent-prompts/api-contract-reviewer.md`](../../../docs/agent-prompts/api-contract-reviewer.md).
The agent and its skills are created through the UI, not seeded.

| Skill | Type | How it gets in |
|---|---|---|
| [`breaking-change`](breaking-change.md) | rubric | Skills → Add Skill ▾ → Create (paste) |
| [`response-schema`](response-schema.md) | rubric | Create (paste) |
| [`semver-discipline`](semver-discipline.md) | rubric | Create (paste) |
| [`deprecation-policy`](deprecation-policy/SKILL.md) | convention | **Import from file** → `deprecation-policy.zip` |

Each file starts with YAML frontmatter (`name`, `description`, `type`); for the
create path paste the frontmatter values into the form and the rest into the body.

`deprecation-policy/` is the unpacked source of the archive. If you edit it, rebuild:

```sh
cd examples/skills/api-contract && rm -f deprecation-policy.zip && zip -r -X deprecation-policy.zip deprecation-policy
```

An imported skill is saved **disabled** (needs vetting): enable it on its card and
confirm. Then link all four in **Agents → API Contract Reviewer → Skills**.
The experiment that uses them is in [`docs/m2-experiment.md`](../../../docs/m2-experiment.md).
