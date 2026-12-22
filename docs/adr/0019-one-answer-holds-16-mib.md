# 0019. An answer carries at most 16 MiB of record bodies

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** settled while building the walking skeleton
- **Spec:** [design](../hestia-v1-design.md), section 5.1

## Context

Section 5.1 limits what a request may bring: 100 items, 2 MiB per record, 4 MiB per batch. It does not limit what an answer may hold, and a request with a small body can ask for a large answer. Reading 100 records of 2 MiB returns 200 MiB. So does writing: a conflict returns the current record, so 100 tiny writes to 100 large records bring all of them back.

## Decision

- One answer carries at most 16 MiB of record bodies, counted as stored, before base64url. This holds for `POST /records/get` and for the conflicts of `POST /records/batch`.
- Beyond that the server answers 413 with the code `answer_too_large`, and no records. A batch refused this way has written nothing.
- **Section 5.1's "a conflict returns the current record" gives way in this case.**
- The limit is a constant, `answerBytes` in `hestia-protocol`. Discovery does not list it.

## Why

- The server is one process and builds an answer in memory. A few such requests at once could use up the memory of a small machine.
- 16 MiB is four times the largest batch, so ordinary use does not come near it.
- Leaving out only the records that do not fit was the alternative. Then every app would need code for half an answer, and one that forgets it would take a record that was left out for one that does not exist.

## Consequences

- The client sends fewer records at a time. The SDK reports `too_large` and does not split by itself: a batch is written whole or not at all, and only the app knows which records belong together.
- Eight records always fit, whatever their size.
- A batch that must stay whole and conflicts with more than 16 MiB cannot get its conflicts back at once. The app then fetches the current records in smaller groups with `get`.
