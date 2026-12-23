# 0022. Show the day of a blob, and give parts of it

- **Date:** 2026-12-23
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** [design](../hestia-v1-design.md), section 4.3

## Context

A blob is uploaded before the record that refers to it. If the app stops in between, nobody ever refers to it. The server cannot see that, and the app cannot tell such a blob from one another device has just uploaded. Chatsundere and Kumbukumbu both keep a time for this. Kumbukumbu also keeps files of up to 1 GiB, which no phone should have to load whole.

## Decision

- The index keeps the day a blob was completed, in UTC, and `GET /blobs` lists it.
- `GET /blobs/{id}` answers a `Range` request for one range.
- Hestia deletes no completed blob by itself.

## Why

- A day is enough to leave young blobs alone, and says less than a time.
- Blobs are encrypted in chunks (appendix A), so a part can be decrypted and checked on its own.
- Counting references on the server was the alternative. The server would have to know which record refers to which blob, and it must not.

## Consequences

- The server keeps one more piece of metadata at rest. It could note the time of an upload anyway.
- An app that cleans up leaves blobs of the last two days alone.
