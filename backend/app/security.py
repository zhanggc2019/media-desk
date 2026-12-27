from cryptography.fernet import Fernet

from .config import get_settings


def _fernet() -> Fernet | None:
    key = get_settings().fernet_key
    if not key:
        return None
    return Fernet(key.encode())


def encrypt_secret(value: str) -> str:
    box = _fernet()
    return box.encrypt(value.encode()).decode() if box else value


def decrypt_secret(value: str) -> str:
    box = _fernet()
    return box.decrypt(value.encode()).decode() if box else value
