#!/usr/bin/env python3
"""Monitor Botiny testnet wallets on Base Sepolia and alert on balance changes.

Public RPC only (no paid APIs, no LLM). Reads a 0600 env file for the webhook
secret and never prints it. Intended to run every 15 minutes via cron.

Wallets:
  relayer — ETH low below 0.002; empty at 0
  sim     — ETH low below 0.002, empty at 0;
            official test USDC low below 2, empty below 1 (sim agents GLOBAL_STOP)
The box payer is not used by the server and is not monitored.

Alerts fire on a state change (ok→low, low→empty, empty/low→recovered, etc.)
and as a reminder every 24h while a wallet stays low or empty.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
DEFAULT_RPCS = (
    "https://base-sepolia-rpc.publicnode.com",
    "https://1rpc.io/base-sepolia",
    "https://base-sepolia.gateway.tenderly.co",
    "https://sepolia.base.org",
)
DEFAULT_ENV_FILES = (
    os.environ.get("MONITOR_ENV", ""),
    "/home/botiny/botiny/monitor.env",
)
DEFAULT_STATE = Path("/home/botiny/botiny/logs/wallet-monitor-state.json")
DEFAULT_LOG = Path("/home/botiny/botiny/logs/wallet-monitor.log")
DEFAULT_STATUS = Path("/home/botiny/botiny/logs/wallet-monitor.json")
DEFAULT_WEBHOOK = "https://api2.cursor.sh/automations/webhook/7f417434-d534-5785-a54b-e17ea46f875f"
CHAIN_ID = 84532
ETH_LOW = Decimal("0.002")
USDC_LOW = Decimal("2")
USDC_EMPTY = Decimal("1")  # sim agents stop below 1 USDC
REMIND_AFTER_SEC = 24 * 60 * 60
SOURCE = "botiny-wallet-monitor"

WALLETS = (
    {
        "name": "relayer",
        "address": "0x7A21956f3bD1821229ba3EA40e82056f1CA16e24",
        "watch_eth": True,
        "watch_usdc": False,
        "threshold": "ETH low below 0.002, empty at 0",
    },
    {
        "name": "sim",
        "address": "0xda973DA58088d7732584baE8241cd77C1Bb28b87",
        "watch_eth": True,
        "watch_usdc": True,
        "threshold": "ETH low below 0.002, empty at 0; USDC low below 2, empty below 1 (agents stop)",
    },
    {
        # /demo chat app: the dummy provider's wallet pays the agent's x402 queries (EIP-3009, so it needs no ETH) and earns click incentives
        "name": "demo-provider",
        "address": "0x2Af5582FD2232241B4C7f3BB0d8Cc5a50055942E",
        "watch_eth": False,
        "watch_usdc": True,
        "usdc_low": "0.5",
        "usdc_empty": "0.02",
        "threshold": "USDC low below 0.5, empty below 0.02 (demo searches stop)",
    },
)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_env(path: str | None = None) -> dict[str, str]:
    env: dict[str, str] = {}
    candidates = [path] if path else list(DEFAULT_ENV_FILES)
    for raw in candidates:
        if not raw:
            continue
        p = Path(raw)
        if not p.is_file():
            continue
        for line in p.read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
        break
    return env


def rpc_call(urls: list[str], method: str, params):
    last = None
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    for url in urls:
        try:
            req = urllib.request.Request(
                url,
                data=body,
                headers={
                    "content-type": "application/json",
                    "user-agent": "botiny-wallet-monitor/1",
                    "accept": "application/json",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                payload = json.loads(resp.read())
            if "error" in payload:
                last = RuntimeError(f"{url}: {payload['error']}")
                continue
            return payload["result"], url
        except Exception as e:  # noqa: BLE001 — try the next public RPC
            last = e
            continue
    raise RuntimeError(f"all RPCs failed for {method}: {last}")


def wei_to_eth(wei: int) -> Decimal:
    return (Decimal(wei) / Decimal(10**18)).quantize(Decimal("0.00000001"))


def atomic_to_usdc(atomic: int) -> Decimal:
    return (Decimal(atomic) / Decimal(10**6)).quantize(Decimal("0.000001"))


def classify(eth: Decimal, usdc: Decimal, watch_eth: bool, watch_usdc: bool, usdc_low: Decimal = USDC_LOW, usdc_empty: Decimal = USDC_EMPTY) -> str:
    parts = []
    if watch_eth:
        if eth <= 0:
            parts.append("empty")
        elif eth < ETH_LOW:
            parts.append("low")
        else:
            parts.append("ok")
    if watch_usdc:
        if usdc < usdc_empty:
            parts.append("empty")
        elif usdc < usdc_low:
            parts.append("low")
        else:
            parts.append("ok")
    if "empty" in parts:
        return "empty"
    if "low" in parts:
        return "low"
    return "ok"


def fetch_balances(urls: list[str]) -> tuple[list[dict], str]:
    chain, used = rpc_call(urls, "eth_chainId", [])
    if int(chain, 16) != CHAIN_ID:
        raise RuntimeError(f"refusing: chain id {int(chain, 16)} is not Base Sepolia ({CHAIN_ID})")
    rows = []
    for w in WALLETS:
        addr = w["address"]
        wei_hex, used = rpc_call(urls, "eth_getBalance", [addr, "latest"])
        wei = int(wei_hex, 16)
        usdc_atomic = 0
        if w["watch_usdc"] or True:
            data = "0x70a08231" + addr[2:].lower().rjust(64, "0")
            raw, used = rpc_call(urls, "eth_call", [{"to": USDC, "data": data}, "latest"])
            usdc_atomic = int(raw, 16)
        eth = wei_to_eth(wei)
        usdc = atomic_to_usdc(usdc_atomic)
        status = classify(eth, usdc, w["watch_eth"], w["watch_usdc"],
                          Decimal(w.get("usdc_low", USDC_LOW)), Decimal(w.get("usdc_empty", USDC_EMPTY)))
        rows.append(
            {
                "name": w["name"],
                "address": addr,
                "eth": f"{eth:.8f}",
                "usdc": f"{usdc:.6f}",
                "threshold": w["threshold"],
                "status": status,
            }
        )
    return rows, used


def load_state(path: Path) -> dict:
    try:
        return json.loads(path.read_text())
    except Exception:
        return {"wallets": {}}


def save_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, indent=2) + "\n")
    tmp.replace(path)


def append_log(path: Path, line: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as f:
        f.write(line + "\n")


def should_alert(prev: dict | None, status: str, now: datetime) -> tuple[bool, str]:
    if not prev or not prev.get("status"):
        # First sighting: only alert if already low/empty (operator should know).
        if status in ("low", "empty"):
            return True, "initial"
        return False, "ok"
    old = prev["status"]
    if old != status:
        if status == "ok":
            return True, "recovered"
        if status == "low":
            return True, "ok_to_low" if old == "ok" else "empty_to_low"
        return True, "to_empty"
    if status in ("low", "empty"):
        last = prev.get("last_alert_at")
        if last:
            try:
                last_dt = datetime.strptime(last, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
            except ValueError:
                last_dt = now - __import__("datetime").timedelta(seconds=REMIND_AFTER_SEC + 1)
            if (now - last_dt).total_seconds() >= REMIND_AFTER_SEC:
                return True, "reminder"
        else:
            return True, "reminder"
    return False, "unchanged"


def post_webhook(url: str, secret: str, payload: dict) -> int:
    data = json.dumps(payload).encode()
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            "content-type": "application/json",
            "authorization": "Bearer " + secret,
            "user-agent": "botiny-wallet-monitor/1",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            return resp.getcode()
    except urllib.error.HTTPError as e:
        return e.code


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--env-file", help="0600 file with WEBHOOK_SECRET (never printed)")
    ap.add_argument("--test-alert", action="store_true", help="send one test POST with status recovered; do not update state")
    ap.add_argument("--dry-run", action="store_true", help="print status and skip webhook/state writes")
    args = ap.parse_args()

    file_env = load_env(args.env_file)
    webhook_url = (
        os.environ.get("WEBHOOK_URL")
        or file_env.get("WEBHOOK_URL")
        or DEFAULT_WEBHOOK
    )
    secret = os.environ.get("WEBHOOK_SECRET") or file_env.get("WEBHOOK_SECRET") or ""
    rpc_urls = []
    for src in (os.environ.get("RPC_URL"), file_env.get("RPC_URL"), *DEFAULT_RPCS):
        if src and src not in rpc_urls:
            rpc_urls.append(src)
    state_path = Path(os.environ.get("MONITOR_STATE") or file_env.get("MONITOR_STATE") or DEFAULT_STATE)
    log_path = Path(os.environ.get("MONITOR_LOG") or file_env.get("MONITOR_LOG") or DEFAULT_LOG)
    status_path = Path(os.environ.get("MONITOR_STATUS") or file_env.get("MONITOR_STATUS") or DEFAULT_STATUS)

    now = utcnow()
    checked = iso(now)
    rows, rpc_used = fetch_balances(rpc_urls)

    if args.test_alert:
        if not secret:
            print("error: WEBHOOK_SECRET missing", file=sys.stderr)
            return 2
        test_rows = [{**r, "status": "recovered"} for r in rows]
        payload = {"source": SOURCE, "wallets": test_rows, "checked_at": checked}
        code = post_webhook(webhook_url, secret, payload)
        append_log(
            log_path,
            f"{checked} test-alert http={code} rpc={rpc_used} "
            + " ".join(f"{r['name']}={r['status']} eth={r['eth']} usdc={r['usdc']}" for r in rows),
        )
        print(f"test-alert http={code}")
        return 0 if 200 <= code < 300 else 1

    state = load_state(state_path)
    wallets_state = state.setdefault("wallets", {})
    alert_rows = []
    reasons = []
    for row in rows:
        prev = wallets_state.get(row["name"])
        fire, reason = should_alert(prev, row["status"], now)
        if fire:
            out = dict(row)
            if reason == "recovered":
                out["status"] = "recovered"
            alert_rows.append(out)
            reasons.append(f"{row['name']}:{reason}")
            wallets_state[row["name"]] = {
                "status": row["status"],
                "last_alert_at": checked,
                "last_alert_reason": reason,
            }
        else:
            wallets_state[row["name"]] = {
                "status": row["status"],
                "last_alert_at": (prev or {}).get("last_alert_at"),
                "last_alert_reason": (prev or {}).get("last_alert_reason"),
            }

    status_doc = {
        "source": SOURCE,
        "checked_at": checked,
        "rpc": rpc_used,
        "wallets": rows,
    }

    log_line = (
        f"{checked} ok rpc={rpc_used} "
        + " ".join(f"{r['name']}={r['status']} eth={r['eth']} usdc={r['usdc']}" for r in rows)
        + (f" alert={','.join(reasons)}" if reasons else " alert=none")
    )

    if args.dry_run:
        print(json.dumps(status_doc, indent=2))
        print(log_line)
        return 0

    save_json(status_path, status_doc)
    save_json(state_path, {"updated_at": checked, "wallets": wallets_state})
    http_code = None
    if alert_rows:
        if not secret:
            append_log(log_path, log_line + " webhook=skipped_missing_secret")
            print("error: WEBHOOK_SECRET missing", file=sys.stderr)
            return 2
        payload = {"source": SOURCE, "wallets": alert_rows, "checked_at": checked}
        http_code = post_webhook(webhook_url, secret, payload)
        log_line += f" webhook={http_code}"
    append_log(log_path, log_line)
    print(log_line)
    if http_code is not None and not (200 <= http_code < 300):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
