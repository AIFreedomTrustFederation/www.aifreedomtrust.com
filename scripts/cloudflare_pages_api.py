#!/usr/bin/env python3
"""Small Cloudflare Pages API helpers for the Federation promotion pipeline.

The pipeline needs three exact deployment operations that Wrangler does not expose
as machine-readable outputs:

  * resolve the preview deployment for the exact commit, so the receipt is bound
    to the Pages deployment ID rather than the URL shown in a log;
  * resolve the current production deployment before a promotion, so rollback has
    a concrete target;
  * resolve the production deployment after promotion and roll it back if the
    post-publication verification fails.

The Cloudflare Pages API does not sign these operations.  The GitHub Actions
run, the Cloudflare deployment evidence and the receipt hashes provide the
tamper-evident binding; the API calls are narrowly scoped to the configured
project and token.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


class CloudflareError(RuntimeError):
    pass


def _request(
    method: str,
    path: str,
    *,
    token: str | None = None,
    account: str | None = None,
    body: dict[str, Any] | None = None,
) -> Any:
    token = token or os.environ.get("CLOUDFLARE_API_TOKEN")
    account = account or os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    if not token or not account:
        raise CloudflareError("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required")
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    request = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": "aift-federation-pages-api/1",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")[:1000]
        raise CloudflareError(f"Cloudflare API {method} {path} failed: {error.code} {detail}") from error
    except urllib.error.URLError as error:
        raise CloudflareError(f"Cloudflare API {method} {path} failed: {error}") from error
    if not payload.get("success"):
        raise CloudflareError(f"Cloudflare API {method} {path} failed: {payload}")
    return payload.get("result")


def _commit_hash(deployment: dict[str, Any]) -> str | None:
    trigger = deployment.get("deployment_trigger") or {}
    metadata = trigger.get("metadata") or {}
    return metadata.get("commit_hash")


def latest_deployment(
    project: str,
    environment: str,
    commit: str | None = None,
    *,
    token: str | None = None,
    account: str | None = None,
    attempts: int = 30,
    delay: float = 2.0,
) -> dict[str, Any]:
    """Return the latest deployment for an environment, optionally at a commit.

    Cloudflare's API can lag a Wrangler deployment by a few seconds.  Retry the
    lookup for a short window so a successful deploy does not fail the receipt
    because the deployment has not appeared yet.  API/auth errors are not retried.
    """
    if environment not in ("preview", "production"):
        raise CloudflareError("environment must be preview or production")
    last_error: CloudflareError | None = None
    for attempt in range(attempts):
        result = _request(
            "GET",
            f"/pages/projects/{project}/deployments?env={environment}&per_page=20",
            token=token,
            account=account,
        )
        deployments = result if isinstance(result, list) else [result]
        if commit:
            for deployment in deployments:
                if _commit_hash(deployment) == commit:
                    return deployment
            last_error = CloudflareError(f"no {environment} Pages deployment found for commit {commit}")
        else:
            if deployments:
                return deployments[0]
            last_error = CloudflareError(f"no {environment} Pages deployments found")
        if attempt + 1 < attempts:
            time.sleep(delay)
    assert last_error is not None
    raise last_error


def rollback(
    project: str,
    deployment_id: str,
    *,
    token: str | None = None,
    account: str | None = None,
) -> dict[str, Any]:
    return _request(
        "POST",
        f"/pages/projects/{project}/deployments/{deployment_id}/rollback",
        token=token,
        account=account,
    )


def _write_github_output(path: str | None, values: dict[str, str]) -> None:
    if not path:
        return
    with open(path, "a", encoding="utf-8") as handle:
        for key, value in values.items():
            handle.write(f"{key}={value}\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    latest = sub.add_parser("latest", help="resolve the latest deployment for an environment")
    latest.add_argument("--project", required=True)
    latest.add_argument("--env", required=True, choices=("preview", "production"))
    latest.add_argument("--commit")
    latest.add_argument("--out")
    latest.add_argument("--github-output")
    latest.set_defaults(function="latest")

    rollback_parser = sub.add_parser("rollback", help="roll a deployment back to a previous deployment")
    rollback_parser.add_argument("--project", required=True)
    rollback_parser.add_argument("--deployment-id", required=True)
    rollback_parser.add_argument("--out")
    rollback_parser.set_defaults(function="rollback")

    args = parser.parse_args(argv)
    try:
        if args.function == "latest":
            deployment = latest_deployment(args.project, args.env, args.commit)
            if args.out:
                Path(args.out).write_text(json.dumps(deployment, indent=2) + "\n", encoding="utf-8")
            if args.github_output:
                _write_github_output(args.github_output, {"url": deployment["url"], "deployment_id": deployment["id"]})
            print(json.dumps(deployment, indent=2, sort_keys=True))
            return 0
        if args.function == "rollback":
            deployment = rollback(args.project, args.deployment_id)
            if args.out:
                Path(args.out).write_text(json.dumps(deployment, indent=2) + "\n", encoding="utf-8")
            print(json.dumps(deployment, indent=2, sort_keys=True))
            return 0
    except (CloudflareError, KeyError) as error:
        print(f"ERROR {error}", file=sys.stderr)
        return 1
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
