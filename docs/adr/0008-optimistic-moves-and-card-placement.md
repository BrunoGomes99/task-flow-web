---
status: accepted
---

# Optimistic status changes, and cards stay where placed

Status changes are applied to the board immediately and rolled back if the API fails. Until the next reload, cards are not re-sorted: a dragged card stays exactly where it was dropped, a created card appears at the top of Pending, and a card moved by icon or menu appears at the top of the target column. Re-sorting a card the user just placed would make it jump away, and with infinite scroll its sorted position may not even be loaded.

A drop in the same column reorders that column locally and does not call the API. A status change is the only move the API accepts, and it has no position field. The order filter, like any other filter change or reload, fetches the column again and replaces that local order.

## Consequences

A column can be temporarily out of due-date order; reloading or changing filters restores it. Counters are adjusted locally at once. Rollback restores both the original column and the original index. Moving to Completed asks for confirmation before the optimistic update.
