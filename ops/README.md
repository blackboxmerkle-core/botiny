# Botiny ops

## wallet-monitor.py

Standalone cron job that reads Base Sepolia balances for the **relayer** and **sim** wallets over a public RPC (no paid APIs, no LLM) and POSTs a webhook when a wallet goes low, goes empty, recovers, or stays low/empty for 24 hours.

Thresholds:

- Relayer ETH: low below 0.002, empty at 0
- Sim ETH: low below 0.002, empty at 0
- Sim official test USDC: low below 2, empty below 1 (the simulator process stops below 1 USDC)

The box payer is not used by the server and is not monitored.

Install on the preview host:

1. Copy `ops/wallet-monitor.py` to `/home/botiny/botiny/ops/wallet-monitor.py`
2. Write `/home/botiny/botiny/monitor.env` (mode 0600) with `WEBHOOK_SECRET=...` (and optional `WEBHOOK_URL`, `RPC_URL`)
3. Install `ops/wallet-monitor.cron` as `/etc/cron.d/botiny-wallet-monitor`
4. Status is appended to `logs/wallet-monitor.log` and written to `logs/wallet-monitor.json` (balances only; no secrets)

`--test-alert` sends one recovered POST with the real balances and does not change state. `--dry-run` prints status only.
