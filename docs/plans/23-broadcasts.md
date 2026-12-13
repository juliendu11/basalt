# Broadcasts (one-off send to a segment)

`draft -> scheduled -> sending -> sent`, or `cancelled`.

- Launch freezes the content (same rule as a published campaign version) and is refused without
  `{{ unsubscribe_url }}` or without an enabled default SMTP connector.
- Starting inserts one `queued` `email_deliveries` row per subscribed segment member. Sending claims
  the row atomically, so a duplicate job never sends twice.
- Queue `emails` (`broadcast.start`, `broadcast.send`), needs `queue:work`. Scheduled sends and
  orphaned rows need `scheduler:run` (`broadcasts.sweep`, every 60s).
- API: `POST /api/v1/emails` and `POST /api/v1/broadcasts` create drafts only.
- Every campaign and broadcast email carries `List-Unsubscribe` / `List-Unsubscribe-Post`
  (RFC 8058), answered by `POST /unsubscribe/:token/one-click` (CSRF exempt).

Not handled: the SMTP connector `dailyLimit` is not enforced (campaigns do not enforce it either).
