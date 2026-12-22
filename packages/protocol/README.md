# hestia-protocol

What Hestia and its clients agree on. Apache-2.0, so any app may use it.

Today it holds the **service classes** (`service-classes.json`). A class names the API a service speaks, not the product: Ollama offers `llm::ollama` and `llm::openai`. Anything not listed is `x::<name>`. New classes are added by pull request.
