"""Account help run by the server owner, not through the API (ADR-0019).

    python -m apps.api.agriscope_api.jobs.accounts reset-password someone@example.com
    python -m apps.api.agriscope_api.jobs.accounts delete someone@example.com --yes
"""

from __future__ import annotations

import argparse
import asyncio
import secrets
import sys

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from apps.api.agriscope_api.core.config import load_settings
from apps.api.agriscope_api.core.security import PasswordHasher, normalize_email

# Without characters that look alike, because someone will read this out or copy it by hand.
_UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ"
_LOWER = "abcdefghijkmnpqrstuvwxyz"
_DIGITS = "23456789"

# Children first: most of these foreign keys refuse to lose their parent.
ORGANIZATION_TABLES = (
    "field_visits",
    "field_refresh_state",
    "field_observation_analyses",
    "field_ndvi_snapshots",
    "field_backfill_receipts",
    "field_acquisitions",
    "fields",
    "farms",
    "memberships",
)


class AccountJobError(Exception):
    """A plain reason to show the server owner. Nothing was changed."""


def temporary_password(length: int = 16) -> str:
    required = [secrets.choice(group) for group in (_UPPER, _LOWER, _DIGITS)]
    rest = [secrets.choice(_UPPER + _LOWER + _DIGITS) for _ in range(length - len(required))]
    characters = required + rest
    secrets.SystemRandom().shuffle(characters)
    return "".join(characters)


async def _lock_user(session, email: str):
    user_id = (
        await session.execute(
            text("SELECT id FROM users WHERE email = :email FOR UPDATE"),
            {"email": normalize_email(email)},
        )
    ).scalar_one_or_none()
    if user_id is None:
        raise AccountJobError("No account uses this email.")
    return user_id


async def reset_password(session, email: str) -> str:
    """Set a new random password. Signed-in devices are out once their 15-minute access ends."""
    user_id = await _lock_user(session, email)
    password = temporary_password()
    await session.execute(
        text("UPDATE users SET password_hash = :hash, updated_at = now() WHERE id = :id"),
        {"hash": PasswordHasher().hash(password), "id": user_id},
    )
    await session.execute(
        text("UPDATE refresh_sessions SET status = 'revoked' WHERE user_id = :id AND status = 'active'"),
        {"id": user_id},
    )
    return password


async def delete_account(session, email: str) -> None:
    """Remove the person and every row of the organizations only they belong to."""
    user_id = await _lock_user(session, email)
    organization_ids = (
        await session.execute(
            text("SELECT DISTINCT organization_id FROM memberships WHERE user_id = :id"), {"id": user_id}
        )
    ).scalars().all()
    for organization_id in organization_ids:
        await session.execute(
            text("SELECT id FROM organizations WHERE id = :org FOR UPDATE"), {"org": organization_id}
        )
        others = (
            await session.execute(
                text("SELECT count(*) FROM memberships WHERE organization_id = :org AND user_id <> :id"),
                {"org": organization_id, "id": user_id},
            )
        ).scalar_one()
        if others:
            raise AccountJobError("This person shares an organization with other people.")
    for organization_id in organization_ids:
        for table in ORGANIZATION_TABLES:
            await session.execute(
                text(f"DELETE FROM {table} WHERE organization_id = :org"), {"org": organization_id}
            )
        await session.execute(text("DELETE FROM organizations WHERE id = :org"), {"org": organization_id})
    await session.execute(text("DELETE FROM refresh_sessions WHERE user_id = :id"), {"id": user_id})
    await session.execute(text("DELETE FROM users WHERE id = :id"), {"id": user_id})


def _parse(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="accounts")
    commands = parser.add_subparsers(dest="command", required=True)
    reset = commands.add_parser("reset-password", help="set a new random password")
    reset.add_argument("email")
    delete = commands.add_parser("delete", help="permanently delete an account and its fields")
    delete.add_argument("email")
    delete.add_argument("--yes", action="store_true", help="really delete; this cannot be undone")
    return parser.parse_args(argv)


async def main(argv: list[str]) -> int:
    from apps.api.agriscope_api.db.session import create_engine, create_session_factory

    arguments = _parse(argv)
    if arguments.command == "delete" and not arguments.yes:
        print("Nothing was deleted. Add --yes to delete this account and its fields for good.")
        return 1
    engine = create_engine(load_settings())
    try:
        async with create_session_factory(engine)() as session, session.begin():
            if arguments.command == "reset-password":
                message = f"New password: {await reset_password(session, arguments.email)}"
            else:
                await delete_account(session, arguments.email)
                message = "Account deleted. Backups made earlier still hold it until they expire."
    except DBAPIError:
        # For example the daily refresh wrote a row while this was deleting.
        print("The database refused. Nothing was changed; try again.", file=sys.stderr)
        return 1
    except (AccountJobError, ValueError) as exc:
        print(exc, file=sys.stderr)
        return 1
    finally:
        await engine.dispose()
    # Only after the transaction is committed.
    print(message)
    return 0


if __name__ == "__main__":  # pragma: no cover - run by the server owner
    raise SystemExit(asyncio.run(main(sys.argv[1:])))
