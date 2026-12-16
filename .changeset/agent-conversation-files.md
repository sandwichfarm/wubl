---
"@wubl/studio": minor
---

Agent conversations can be exported and imported. The AGENT conversation list has IMPORT (one or more `.json` conversation files go into this project, each checked field by field and given a new id and this profile's connection) and EXPORT (every listed conversation in one file), beside ⋯ › Export as JSON, which now carries the token meters too. FILE › Export › Song file with agent conversations saves a `.wubl.zip` with `conversations.json` next to the project. Opening that file brings the conversations into the new project. The plain song file (⌘⇧S) still leaves them out. The agent's `project save` takes `with_conversations`.
