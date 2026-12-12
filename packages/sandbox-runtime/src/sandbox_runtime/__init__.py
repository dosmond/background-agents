"""Provider-agnostic sandbox runtime for Open-Inspect.

This package contains the code that runs inside sandboxes wherever they run
(Modal or a local host). It includes:
- Bridge: WebSocket/SSE communication with the control plane
- Entrypoint: Supervisor process managing sandbox lifecycle
- Auth: GitHub App and internal HMAC authentication
- Plugins: OpenCode plugins (runtime policy, provider auth)
- Tools: the ``oi`` tools (PR creation, child sessions), served to OpenCode as an MCP server
"""

from .types import (
    GitUser,
    McpServerConfig,
    SandboxStatus,
    SessionConfig,
)

__all__ = [
    "GitUser",
    "McpServerConfig",
    "SandboxStatus",
    "SessionConfig",
]
