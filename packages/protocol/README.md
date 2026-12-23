# hestia-protocol

What Hestia and its clients agree on. Apache-2.0, so any app may use it.

It holds the **service classes** (`service-classes.json`). A class names the API a service speaks, not the product: Ollama offers `llm::ollama` and `llm::openai`. Anything not listed is `x::<name>`. New classes are added by pull request.

It also holds the **wire format** (`src/wire.ts`): Valibot schemas and types for the requests and answers, so far those of `/auth`, `/oauth` and `/api/v1/records`.
