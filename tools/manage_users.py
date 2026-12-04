"""Manage portal logins.

Passwords are never stored: only scrypt hashes, kept in users.local.json
(not uploaded to GitHub, see .gitignore). After any change this prints the
value to paste into Netlify as the PORTAL_USERS environment variable.

Usage (from the manpower-portal folder):
    python tools\\manage_users.py add rahul           # random password
    python tools\\manage_users.py add rahul MyPass123 # chosen password
    python tools\\manage_users.py remove rahul
    python tools\\manage_users.py list
    python tools\\manage_users.py env                 # print PORTAL_USERS again
    python tools\\manage_users.py secret              # new SESSION_SECRET
"""
import hashlib
import json
import re
import secrets
import string
import sys
from pathlib import Path

USERS_FILE = Path(__file__).resolve().parent.parent / 'users.local.json'

# Must match netlify/lib/auth.mjs
N, R, P, KEY_LEN = 16384, 8, 1, 64


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    key = hashlib.scrypt(password.encode(), salt=salt, n=N, r=R, p=P, dklen=KEY_LEN)
    return f'scrypt${salt.hex()}${key.hex()}'


def random_password(length: int = 10) -> str:
    # No look-alike characters (0/O, 1/l/I) so it is easy to type.
    alphabet = ''.join(c for c in string.ascii_letters + string.digits if c not in '0O1lI')
    return ''.join(secrets.choice(alphabet) for _ in range(length))


def load() -> dict:
    return json.loads(USERS_FILE.read_text(encoding='utf-8')) if USERS_FILE.exists() else {}


def save(users: dict) -> None:
    USERS_FILE.write_text(json.dumps(users, indent=2, sort_keys=True), encoding='utf-8')


def print_env(users: dict) -> None:
    print('\nNetlify me PORTAL_USERS ki value (poori line copy karein):\n')
    print(json.dumps(users, separators=(',', ':'), sort_keys=True))
    print()


def main(args: list) -> int:
    if not args:
        print(__doc__)
        return 1
    cmd, rest = args[0].lower(), args[1:]
    users = load()

    if cmd == 'add' and rest:
        name = rest[0].strip().lower()
        if not re.fullmatch(r'[a-z0-9._-]{3,32}', name):
            print('Username: 3-32 characters, sirf a-z, 0-9, . _ -')
            return 1
        password = rest[1] if len(rest) > 1 else random_password()
        if len(password) < 8:
            print('Password kam se kam 8 characters ka hona chahiye.')
            return 1
        existed = name in users
        users[name] = hash_password(password)
        save(users)
        print(f"{'Password badla' if existed else 'User bana'}: {name}")
        print(f'Password: {password}   <- ise abhi note kar lein, dobara nahi dikhega')
        print_env(users)
    elif cmd == 'remove' and rest:
        name = rest[0].strip().lower()
        if users.pop(name, None) is None:
            print(f'{name} naam ka user nahi mila.')
            return 1
        save(users)
        print(f'User hataya: {name}')
        print_env(users)
    elif cmd == 'list':
        print('\n'.join(sorted(users)) or '(koi user nahi)')
    elif cmd == 'env':
        print_env(users)
    elif cmd == 'secret':
        print('\nNetlify me SESSION_SECRET ki value:\n')
        print(secrets.token_urlsafe(48))
        print()
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
