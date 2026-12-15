"""How the package names itself to the service. Package name and version only. Internal."""

from __future__ import annotations

import sys
from typing import Dict


def _version() -> str:
    # Read when called: ``__version__`` is set in the package's ``__init__``, which imports this module.
    from . import __version__

    return __version__


def client_stamp() -> str:
    """For example ``py/0.1.2``: the ``sdk`` claim of every session token and the ``x-evelyn-client`` header."""
    return f"py/{_version()}"


def client_user_agent() -> str:
    """For example ``evelyn-tutor-python/0.1.2 python/3.12``. No operating system, host name or anything else."""
    return f"evelyn-tutor-python/{_version()} python/{sys.version_info[0]}.{sys.version_info[1]}"


def client_headers() -> Dict[str, str]:
    """The two headers every signed API call of the package carries besides the signature. Neither is signed."""
    return {"x-evelyn-client": client_stamp(), "user-agent": client_user_agent()}
