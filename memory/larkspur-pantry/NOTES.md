# larkspur-pantry: lessons from live run 01a28efe (2026-12-19)

Read from the real world with the app token. The gate's fake world accepts anything, so it never caught these.
- Tickets (`helpdesk_get_ticket`): the customer's words are in the top-level `text`, and `ticket.text` is often "". Read the whole response (`ctx.text(response)`), not only `.ticket`, or a merged copy where the empty `ticket.text` overwrites the real one. The category is in `ticket.kind` (address, skip, swap, missing-item, message, ...).
- Orders (`orders_get`): line prices are euro strings ("12.50"), while `total` is integer cents. Convert line prices to cents (x100). The meal name is in `line.item`. There is a generic line `item: "meal"` that also matches "One meal ...". The most specific (longest) name match wins, and a tie hands off (rule D2).
- Many orders carry no lines, no address and no subscription id. A subscription is found by order id: `LRO-12` -> `orders_get_subscription({subscription_id: "LRS-12"})`. Use it only after that lookup succeeds. The LK series has no subscriptions.
- Exact tool arguments (all required):
  - payments_refund(order_id, amount, reason, idempotency_key)
  - payments_issue_credit(order_id, amount, reason, idempotency_key)
  - subscription_skip(subscription_id, week, idempotency_key), where week is ISO "2026-W12"
  - subscription_pause(subscription_id, until_week, idempotency_key)
  - subscription_swap(subscription_id, meal, idempotency_key)
  - orders_update_address(order_id, address, idempotency_key). No other fields: the schemas reject extra properties.
  - teamchat_post(channel, text, idempotency_key)
  - teamchat_request_approval(channel, subject, amount, reason, idempotency_key)
- Channels: only the named ones. #office-orders (Tomás, office- customers) and, after the change order, #accounts (Aoife, missing-item refunds over EUR 20). Never invent #care or #kitchen (`channel_unknown`). A failed post must not block the decision.
- Genuine handoffs, not bugs: a swap with no menu data to confirm the target meal, a missing meal that is not named on an order with no lines, an address change with no new address.
- Change order seen in this run: "refunds for missing items over EUR 20 need Aoife's approval in #accounts; spoiled items with a photo are refunded to the card instead of credited; Thursday's packing cutoff moves to Tuesday 12:00." A new run starts from the original rules, so follow the new mold, not this memory, on numbers.
- Sim Hours brownouts: world calls of 11-45 s, 503, and empty `rpc 0`. Answer deferred before the 60 s deadline. Never leave a half-done side effect.
- The checks from run 01a28efe were dropped from this memory: they were written from a truncated tool list and expect wrong argument names (keeping them made the 1.1.0 fixer undo correct code).
