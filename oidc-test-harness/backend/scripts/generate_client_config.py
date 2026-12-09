#!/usr/bin/env python3
"""Generate a high-entropy OIDC client secret and the central OIDC_CLIENTS_JSON entry."""

import argparse
import hashlib
import json
import secrets


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--client-id", default="oidc-test")
    parser.add_argument("--redirect-uri", default="http://localhost:8000/auth/callback")
    parser.add_argument("--backchannel-logout-uri", default="http://localhost:8000/auth/backchannel-logout")
    args = parser.parse_args()

    raw_secret = secrets.token_urlsafe(48)
    secret_hash = hashlib.sha256(raw_secret.encode("utf-8")).hexdigest()
    client_entry = {
        args.client_id: {
            "client_secret_sha256": secret_hash,
            "redirect_uris": [args.redirect_uri],
            "scopes": ["openid", "profile", "email"],
            "backchannel_logout_uri": args.backchannel_logout_uri,
        }
    }

    print("=== Copy this raw secret into backend/.env (OIDC_CLIENT_SECRET) ===")
    print(raw_secret)
    print("\n=== Merge this JSON entry into the CENTRAL project's OIDC_CLIENTS_JSON ===")
    print(json.dumps(client_entry, separators=(",", ":")))
    print("\nThe central project stores only the SHA-256 digest; the raw secret belongs in this test RP's backend environment.")


if __name__ == "__main__":
    main()
