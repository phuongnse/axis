# D110. Security alerts and a hardening checklist for the operator

Status: **Agreed**

## Context

An event that is logged and never read finds an attack only after the damage. Many ASVS rows are
delegated to the operator, such as disk encryption and malware scanning of uploads, and no page
turned them into work an operator can do and check.

## Decision

- **Alert rules ship with Axis, off by default.** The Helm chart renders them as a PrometheusRule when
  `alerts.enabled` is on, and an install without the chart loads the same rule file in Prometheus's
  `rule_files`.
- **The alert rules cover security events and health.** _(planned for M32)_ They fire on spikes of the
  [security events](../reference/log-inventory.md#security-events), on failing health checks and on
  failed startup checks. Each event they read is a metric.
- **A hardening checklist** _(planned for M32)_ in the installation guide lists every control
  delegated to the operator, with how to meet and check it.
- **The hosts check themselves at start.** _(planned for M32)_ Outside Development, a missing control
  that the server or the worker can see writes a warning and sets a metric, but does not stop the
  start, because the operator may meet it in a way Axis cannot see.

The detail is in the [hardening checklist](../reference/hardening-checklist.md).

## Consequences

- Every install can detect an attack from its first day.
- The rules must follow the events, and an operator may ignore a warning.
