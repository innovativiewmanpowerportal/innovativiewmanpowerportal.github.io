"""Turn a Google service-account key file (.json) into the two Netlify settings.

Usage (from the manpower-portal folder):
    python tools\\google_key.py "C:\\Users\\...\\Downloads\\key-file.json"

It prints:
    GOOGLE_CLIENT_EMAIL  -> also share the Google Sheet with this e-mail as Editor
    GOOGLE_PRIVATE_KEY   -> one long line; paste it into Netlify as it is

The key is secret: do not send it in chat, e-mail or WhatsApp, and delete
the .json file after the Netlify settings are saved.
"""
import json
import sys
from pathlib import Path


def main(args: list) -> int:
    if len(args) != 1:
        print(__doc__)
        return 1
    path = Path(args[0].strip('"'))
    if not path.exists():
        print(f'File nahi mili: {path}')
        return 1
    data = json.loads(path.read_text(encoding='utf-8'))
    if data.get('type') != 'service_account' or 'private_key' not in data:
        print('Ye service account ki key file nahi lagti (type "service_account" chahiye).')
        return 1

    print('\n1) Netlify setting  GOOGLE_CLIENT_EMAIL  ki value:\n')
    print(data['client_email'])
    print('\n   Google Sheet ko isi e-mail ke saath "Editor" bana ke share karein.')
    print('\n2) Netlify setting  GOOGLE_PRIVATE_KEY  ki value (poori ek line):\n')
    print(data['private_key'].replace('\n', '\\n'))
    print('\nYe key secret hai. Chat me mat bhejiye. Netlify me save karne ke baad')
    print(f'is file ko delete kar dein: {path}\n')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
