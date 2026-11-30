# Durable payload ledger and channel probe

The payload ledger records metadata from the final tool response, after gateway, context header and client formatting. Each external tool invocation produces a JSON Lines record; nested code_run calls are excluded. Records contain only measurements and tool/client identifiers, never the arguments, response body, addresses or diagnostic codes. Telemetry errors do not break tool execution.

The settings are `NHD_PAYLOAD_LEDGER` (set to 0 to disable), `NHD_PAYLOAD_LEDGER_DIR` (default: telemetry/payload-ledger under the data directory), `NHD_PAYLOAD_LEDGER_MAX_BYTES` (default 20000000, minimum 1000), `NHD_PAYLOAD_LEDGER_RETENTION_DAYS` (default 30), and `NHD_CHANNEL_PROBE_LOG` (default: telemetry/channel-probe.jsonl). Files rotate by UTC day and then by byte size; old matching files are removed only at the first write or a UTC day change.

Fields: `v` schema version, `ts` UTC start, `tool` name, `ok` success, `ms` elapsed milliseconds, `client` name, `client_version` version, `task_run_id` normalized task identifier, `text_chars` UTF-16 character count, `structured_chars` serialized structured length, `text_blocks` text count, `image_blocks` image count, `header_chars` context header length, `dup_chars` exact duplicate text length, `structured_only` summary indication, `gateway_spilled` compaction indication, and `est_tokens` estimated tokens (characters divided by four, rounded up). The estimate is not billing usage.

Call `channel_probe` and copy the two codes exactly as visible in the client. The structured and text channels are intentionally distinct, with no header or gateway rewriting. The separate probe log stores hashes rather than the original codes.

Run `node scripts/payload-report.mjs --dir <directory> --since 2026-01-01 --until 2026-12-31 --task-run <id> --json` for grouped totals and nearest-rank latency percentiles. Without --json, the report prints tables. Filters are optional and dates inclusive.

Use `node scripts/structured-only-clients.mjs --config <file> --list`, `--add <name>`, or `--remove <name>`. Only changed configurations are written, via an atomic replacement and a byte-exact backup. The default list remains empty. Always validate using a temporary config and data directory first.
