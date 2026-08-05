# Hermes

Per-session kanban board. Tasks are first-class objects shared by the user and the agent: the agent can break a request into tasks, work them in order, and mark them done.

- Columns: `todo`, `doing`, `review`, `done`, `dropped`.
- Dependencies between tasks; `nextReady` picks the next task whose dependencies are met.
- The `manage_board` built-in tool is the agent's interface.
- CLI surface: `helion kanban`, `helion task {add,move,close,list}`.

Implementation lives in `packages/hermes/`; the Telegram gateway also drives the same board for chat-driven task management.
