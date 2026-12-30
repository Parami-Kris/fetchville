"""Certificate checking that also trusts the operating system's certificates.

Antivirus tools such as Kaspersky re-sign some HTTPS connections with their own
certificate. Windows trusts it, but Python's bundled list does not, so calls
fail at random. Verification stays fully on.
"""

import ssl
from functools import lru_cache

import certifi


@lru_cache
def tls_context() -> ssl.SSLContext:
    context = ssl.create_default_context()  # system certificates
    context.load_verify_locations(certifi.where())
    return context
