# openGym v1.4.6 homelab update — Draft runbook (requires Avner validation)

Status: draft only. Not validated for production execution.

## 0) Scope and gates
- Deploy target must be an exact merged commit SHA on `homelab` (no branch names, no floating tags).
- This runbook is for API + MCP + Web stack continuity checks with nutrition and OAuth parity emphasis.
- No credentials rotation as part of this update unless separately approved.

## 1) Preconditions (must pass)
1. Candidate PR merged to `homelab` and merge commit SHA recorded.
2. CI checks for merged SHA are green (API tests, MCP tests, container build/test workflow as configured).
3. Backup destination has free space and write permissions.
4. Maintenance window and rollback owner assigned.

## 2) Consistent backup sequence (API/MCP)
Goal: snapshot data and config coherently before rollout.

Recommended order (single host):
1. Quiesce writes (temporary maintenance mode or stop ingress to mutable endpoints).
2. Backup API data directory (db/state/secret/media metadata as applicable).
3. Backup MCP state/config directory.
4. Backup compose manifests + environment files used by deployment.
5. Save checksums for every backup artifact.

Record required metadata:
- UTC timestamp
- Hostname
- Source paths
- File count + bytes
- SHA-256 manifest

## 3) Isolated restore rehearsal (mandatory before production deploy)
1. Restore backups into isolated path/namespace (not live paths).
2. Start stack against isolated restore only.
3. Run post-restore smoke checks:
   - API health endpoint
   - MCP health/capability endpoint
   - Authentication/OAuth metadata endpoint reachability
   - Nutrition read paths (`/api/food`, `/api/food/goals`, `/api/food/summary`) with synthetic or anonymized checks
4. Confirm no writes leaked to production data paths.

## 4) Deploy procedure (conditional)
1. Checkout/pull exact merged SHA only.
2. Render/verify compose manifests for that SHA.
3. Start rollout with controlled restart order (API/MCP/Web) and readiness checks between stages.
4. Record deployed SHA and effective container image digests.

Draft command template (MUST be validated/adapted by Avner before use):

  MERGED_SHA=<exact-merged-sha>
  test -n "$MERGED_SHA" && git fetch --all --tags
  git checkout --detach "$MERGED_SHA"
  test "$(git rev-parse HEAD)" = "$MERGED_SHA"
  docker compose -f docker-compose.yml config >/dev/null
  docker compose -f docker-compose.yml up -d --remove-orphans

Notes:
- Use environment-specific compose files/paths that Avner approves.
- Never deploy by branch name; deploy only by exact merged SHA.

## 5) Post-deploy verification
Minimum verification set:
- API
  - nutrition history/goals/summary read parity
  - one controlled write + readback for nutrition entry/goals (if policy allows)
  - routine IDs/revision invariants for existing profiles
- OAuth/MCP
  - issuer metadata endpoint parity
  - MCP auth flow readiness (without exposing secrets)
- Web
  - key pages render
  - version/build marker reflects deployed SHA

## 6) Rollback plan
Trigger rollback if any of:
- health checks fail persistently
- nutrition regression detected
- OAuth/MCP login/metadata regression detected
- data integrity mismatch during post-deploy checks

Rollback steps:
1. Stop/scale down new stack.
2. Restore last known-good artifacts from verified backup set.
3. Re-deploy previous known-good merged SHA.
4. Re-run smoke tests and targeted nutrition/OAuth checks.
5. Capture incident notes + diff from failed SHA.

## 7) Evidence package template
Keep these artifacts per attempt:
- deployed SHA + previous SHA
- backup manifest + checksums
- restore rehearsal logs
- rollout logs
- post-deploy check outputs
- rollback logs (if executed)

## 8) Explicit caveat
This is a draft handoff for Avner review. Do not mark as safe/approved until Avner validates commands, paths, and host-specific constraints.
